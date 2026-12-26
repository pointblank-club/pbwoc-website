import { randomBytes } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { STAGES } from "@/content/timeline";
import { SITE_URL } from "@/content/site";
import { currentUser, profileDone } from "@/lib/account/users";
import { db } from "@/lib/mongo";
import { PREVIEW } from "@/lib/program";
import {
  cardProblems,
  isCardId,
  MAINTAINERS_MAX,
  readCard,
  repoAddress,
  repoKey,
  type CardValues,
  type Problem,
} from "@/lib/project-rules";
import { COLLECTIONS } from "@/lib/statuses";

/**
 * Pre-approved links. One opens the project registration form after registration has
 * closed, and every project submitted through it goes straight on the list as accepted.
 * The link is a signed key, and each link is also stored, so it can be revoked at once.
 * What is typed is saved as a draft on the server as it is typed, one section at a time.
 */

const PURPOSE = "preapproved";

type LinkRow = {
  _id: string;
  note: string;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

type CardRow = {
  values: CardValues;
  rev: number;
  order: number;
  removed?: boolean;
  done?: { id: string; at: Date };
  skipped?: string;
};

type DraftRow = {
  _id: string;
  agreed: boolean;
  cards: Record<string, CardRow>;
  updatedAt: Date;
};

function secret(): Uint8Array | null {
  const value = process.env.SESSION_SECRET;
  return value && value.length >= 32 ? new TextEncoder().encode(value) : null;
}

const links = async () => (await db()).collection<LinkRow>("preapproved_links");
const drafts = async () => (await db()).collection<DraftRow>("preapproved_drafts");
const registrations = async () => (await db()).collection(COLLECTIONS.mentor);

let indexed: Promise<unknown> | null = null;
/** One project per card, however many times Submit is pressed. */
async function ensureIndexes() {
  indexed ??= (await registrations()).createIndex(
    { "preapproved.link": 1, "preapproved.card": 1 },
    { unique: true, partialFilterExpression: { "preapproved.card": { $exists: true } } },
  );
  await indexed;
}

/** Projects are added up to the end of the contribution window, never after. */
export function preapprovedOpen(): boolean {
  if (PREVIEW) return true;
  const stage = STAGES.find((item) => item.id === "contributions");
  return Boolean(stage) && Date.now() <= new Date(stage!.end).getTime();
}

export type LinkView = {
  id: string;
  note: string;
  url: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  projects: number;
};

export async function createLink(note: string, expiresAt: Date): Promise<LinkView | null> {
  const key = secret();
  if (!key) return null;
  const id = randomBytes(9).toString("hex");
  const token = await new SignJWT({ purpose: PURPOSE, lid: id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(key);
  const row: LinkRow = {
    _id: id,
    note: note.trim().slice(0, 80) || "Pre-approved link",
    token,
    createdAt: new Date(),
    expiresAt,
    revokedAt: null,
  };
  await (await links()).insertOne(row);
  return view(row, 0);
}

const view = (row: LinkRow, projects: number): LinkView => ({
  id: row._id,
  note: row.note,
  url: `${SITE_URL}/apply?key=${row.token}`,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  revoked: Boolean(row.revokedAt),
  projects,
});

export async function listLinks(): Promise<LinkView[]> {
  const rows = await (await links()).find({}).sort({ createdAt: -1 }).toArray();
  const counts = await (
    await registrations()
  )
    .aggregate<{ _id: string; n: number }>([
      { $match: { "preapproved.link": { $in: rows.map((row) => row._id) } } },
      { $group: { _id: "$preapproved.link", n: { $sum: 1 } } },
    ])
    .toArray();
  const byLink = new Map(counts.map((count) => [count._id, count.n]));
  return rows.map((row) => view(row, byLink.get(row._id) ?? 0));
}

export async function revokeLink(id: string): Promise<boolean> {
  const result = await (
    await links()
  ).updateOne({ _id: id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  return result.matchedCount === 1;
}

export type Checked =
  | { ok: true; link: { id: string; note: string; expiresAt: Date } }
  | { ok: false; reason: "missing" | "invalid" | "revoked" | "expired" };

/** Why a link does not work, in words for the person holding it. */
export const STOPPED = {
  missing: "",
  invalid: "This link does not work. Check that you copied all of it.",
  revoked: "This link has been switched off.",
  expired: "This link has expired.",
};

/** Whether a key opens the form: signed by us, still stored, not revoked, not expired. */
export async function checkKey(token: unknown): Promise<Checked> {
  const key = secret();
  if (typeof token !== "string" || !token || token.length > 2000 || !key) {
    return { ok: false, reason: token ? "invalid" : "missing" };
  }
  let id: string;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (payload.purpose !== PURPOSE || typeof payload.lid !== "string") {
      return { ok: false, reason: "invalid" };
    }
    id = payload.lid;
  } catch (error) {
    const expired = (error as { code?: string }).code === "ERR_JWT_EXPIRED";
    return { ok: false, reason: expired ? "expired" : "invalid" };
  }
  const row = await (await links()).findOne({ _id: id });
  if (!row) return { ok: false, reason: "invalid" };
  if (row.revokedAt) return { ok: false, reason: "revoked" };
  if (row.expiresAt.getTime() < Date.now()) return { ok: false, reason: "expired" };
  return { ok: true, link: { id: row._id, note: row.note, expiresAt: row.expiresAt } };
}

export type DraftCard = {
  card: string;
  values: CardValues;
  rev: number;
  order: number;
  done: { id: string } | null;
  skipped: string | null;
};

export type DraftView = {
  agreed: boolean;
  cards: DraftCard[];
};

/**
 * Whoever is signed in on a pre-approved link, as the owner of what they add: confirmed
 * through a link, with their maintainer profile done. Null for anyone else.
 */
export async function signedInOwner(): Promise<Owner | null> {
  const user = await currentUser();
  if (!user?.preapprovedVia || !user.emailVerified || !user.email || !profileDone(user)) {
    return null;
  }
  return { uid: user._id, name: user.name, email: user.email, linkedin: user.linkedin ?? "" };
}

/** Each person on a link has their own draft, so several people can share one link. */
export const draftId = (linkId: string, uid: string) => `${linkId}.${uid}`;

/** The account a draft belongs to: whoever is signed in on the link. */
export type Owner = { uid: string; name: string; email: string; linkedin: string };

/**
 * The saved draft, read field by field with safe defaults, so a draft saved by an older
 * version of the page always loads, whatever shape it is in.
 */
export async function loadDraft(id: string): Promise<DraftView> {
  const row = (await (await drafts()).findOne({ _id: id })) as Partial<DraftRow> | null;
  const cardsRaw =
    row && typeof row.cards === "object" && row.cards !== null
      ? row.cards
      : ({} as Record<string, CardRow>);
  const cards = Object.entries(cardsRaw)
    .filter(([card, value]) => isCardId(card) && value && !value.removed)
    .map(([card, value]) => ({
      card,
      values: readCard(value.values),
      rev: Number.isFinite(value.rev) ? value.rev : 0,
      order: Number.isFinite(value.order) ? value.order : 0,
      done: value.done?.id ? { id: String(value.done.id) } : null,
      skipped: typeof value.skipped === "string" ? value.skipped : null,
    }))
    .sort((a, b) => a.order - b.order);
  return {
    agreed: Boolean(row?.agreed),
    cards,
  };
}

export type SaveResult =
  { ok: true; rev: number } | { ok: false; status: number; error: string; current?: unknown };

/** What one save may hold, cut to size so a stored draft can never grow without bound. */
function clip(values: CardValues["fields"], max = 4200) {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, String(value ?? "").slice(0, max)]),
  );
}

/**
 * Saves one section of the draft: one project card, the agreement, or the removal of a card. Each section carries the version it was based on, so a save made from
 * an older copy, in another tab or by someone else on the same link, is refused and the
 * newer copy returned, instead of silently overwriting it.
 */
export async function saveSection(id: string, body: unknown): Promise<SaveResult> {
  const raw = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const collection = await drafts();
  const now = new Date();
  // The draft exists from the first save on. Two first saves at once both try to create
  // it, and the one that loses the race finds it already there.
  await collection
    .updateOne(
      { _id: id },
      {
        $setOnInsert: { agreed: false, cards: {}, updatedAt: now },
      },
      { upsert: true },
    )
    .catch((error) => {
      if ((error as { code?: number }).code !== 11000) throw error;
    });
  const base = Number.isInteger(raw.base) ? (raw.base as number) : -1;

  if (raw.op === "agree") {
    await collection.updateOne(
      { _id: id },
      { $set: { agreed: raw.value === true, updatedAt: now } },
    );
    return { ok: true, rev: 0 };
  }

  const card = raw.card;
  if (!isCardId(card)) return { ok: false, status: 400, error: "Bad request." };
  const path = `cards.${card}`;

  if (raw.op === "remove") {
    const result = await collection.updateOne(
      { _id: id, [`${path}.done`]: { $exists: false } },
      { $set: { [`${path}.removed`]: true, updatedAt: now } },
    );
    return result.matchedCount
      ? { ok: true, rev: 0 }
      : { ok: false, status: 409, error: "That project is already on PBWoC and stays." };
  }

  if (raw.op === "card") {
    const values = readCard(raw.values);
    const order = Number.isFinite(raw.order) ? Number(raw.order) : Date.now();
    const stored: CardValues = {
      fields: clip(values.fields),
      maintainers: values.maintainers.slice(0, MAINTAINERS_MAX + 5),
    };
    const result = await collection.findOneAndUpdate(
      {
        _id: id,
        [`${path}.done`]: { $exists: false },
        ...(base === 0 ? { [path]: { $exists: false } } : { [`${path}.rev`]: base }),
      },
      {
        $set: {
          [`${path}.values`]: stored,
          [`${path}.rev`]: base + 1,
          [`${path}.order`]: order,
          updatedAt: now,
        },
      },
    );
    if (result) return { ok: true, rev: base + 1 };
    const fresh = await loadDraft(id);
    const current = fresh.cards.find((item) => item.card === card) ?? null;
    if (current?.done) {
      return { ok: false, status: 409, error: "That project is already on PBWoC.", current };
    }
    return { ok: false, status: 409, error: "changed elsewhere", current };
  }

  return { ok: false, status: 400, error: "Bad request." };
}

/** Every project already on PBWoC, by repository, except ones that were turned down. */
async function reposOnPbwoc(): Promise<Map<string, string>> {
  const rows = await (
    await registrations()
  )
    .find({ status: { $ne: "rejected" } }, { projection: { repoUrl: 1, projectName: 1 } })
    .toArray();
  const found = new Map<string, string>();
  for (const row of rows) {
    const key = repoKey(row.repoUrl);
    if (key) found.set(key, String(row.projectName ?? ""));
  }
  return found;
}

export type RepoCheck =
  | { state: "bad"; message: string }
  | { state: "duplicate"; message: string }
  | { state: "missing"; message: string }
  | { state: "unknown"; message: string }
  | { state: "ok" };

/** Checks one repository while the form is being filled. Never blocks anything by itself. */
export async function checkRepo(value: unknown): Promise<RepoCheck> {
  const key = repoKey(value);
  if (!key) {
    return {
      state: "bad",
      message: "This needs to be a GitHub repository, like https://github.com/owner/repository.",
    };
  }
  const existing = (await reposOnPbwoc()).get(key);
  if (existing !== undefined) {
    return {
      state: "duplicate",
      message: `This repository is already on PBWoC${existing ? ` as ${existing}` : ""}, so it will be skipped.`,
    };
  }
  try {
    const response = await fetch(`https://api.github.com/repos/${key}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "pbwoc",
        ...(process.env.GITHUB_TOKEN && { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }),
      },
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (response.status === 404) {
      return {
        state: "missing",
        message: "GitHub cannot find this repository. Check the link, or that it is public.",
      };
    }
    if (!response.ok) throw new Error(String(response.status));
    return { state: "ok" };
  } catch {
    return {
      state: "unknown",
      message: "Could not reach GitHub just now. It will be checked again.",
    };
  }
}

export type SubmitResult =
  | {
      ok: true;
      live: { card: string; name: string }[];
      skipped: { card: string; name: string; reason: string }[];
      draft: DraftView;
    }
  | { ok: false; status: number; error: string; problems?: Problem[] };

/**
 * Puts the saved draft's projects on the list as accepted. Reads only what is saved, so
 * the page has to finish saving first. Safe to run any number of times: a project already
 * created from a card is never created again, and a run that stops halfway is finished by
 * the next one.
 */
export async function submitDraft(
  link: { id: string; note: string },
  owner: Owner,
): Promise<SubmitResult> {
  const id = draftId(link.id, owner.uid);
  if (!preapprovedOpen()) {
    return {
      ok: false,
      status: 409,
      error: "The contribution window has closed, so no more projects can be added.",
    };
  }
  await ensureIndexes();
  const draft = await loadDraft(id);
  const waiting = draft.cards.filter((card) => !card.done && !card.skipped);
  if (!waiting.length) {
    if (draft.cards.some((card) => card.done)) {
      return { ok: true, live: [], skipped: [], draft };
    }
    return { ok: false, status: 400, error: "Add at least one project." };
  }

  const problems: Problem[] = [];
  const seen = new Map<string, number>();
  draft.cards.forEach((card, index) => {
    if (card.done || card.skipped) return;
    problems.push(...cardProblems(card.card, card.values));
    const key = repoKey(card.values.fields.repoUrl);
    if (!key) return;
    if (seen.has(key)) {
      problems.push({
        section: card.card,
        field: "repoUrl",
        message: `This repository is already in your list, as project ${seen.get(key)! + 1}.`,
      });
    } else seen.set(key, index);
  });
  if (!draft.agreed) {
    problems.push({
      section: "agreement",
      field: "agreed",
      message: "Read the code of conduct and rules, then tick the box to confirm.",
    });
  }
  if (problems.length) {
    return { ok: false, status: 400, error: "Some answers need a look.", problems };
  }

  const onPbwoc = await reposOnPbwoc();
  const collection = await registrations();
  const now = new Date();
  const note = `Added through the pre-approved link "${link.note}". Accepted without review.`;

  const skipped: { card: string; name: string; reason: string }[] = [];
  const toCreate: { card: DraftCard; doc: Record<string, unknown> }[] = [];
  for (const card of waiting) {
    const fields = card.values.fields;
    const key = repoKey(fields.repoUrl)!;
    if (onPbwoc.has(key)) {
      skipped.push({
        card: card.card,
        name: fields.projectName.trim(),
        reason: "Already on PBWoC",
      });
      continue;
    }
    toCreate.push({
      card,
      doc: {
        name: owner.name,
        email: owner.email,
        ...(owner.linkedin && { linkedin: owner.linkedin }),
        projectName: fields.projectName.trim(),
        repoUrl: repoAddress(fields.repoUrl),
        ...(fields.projectUrl.trim() && { projectUrl: fields.projectUrl.trim() }),
        ...(card.values.maintainers.some((link) => link.trim()) && {
          maintainers: card.values.maintainers
            .map((link) => link.trim())
            .filter(Boolean)
            .join("\n"),
        }),
        description: fields.description.trim(),
        expectations: fields.expectations.trim(),
        agreedToRules: true,
        kind: "mentor",
        status: "accepted",
        notes: note,
        submittedAt: now,
        preapproved: { link: link.id, card: card.card, uid: owner.uid },
      },
    });
  }

  if (toCreate.length) {
    try {
      await collection.insertMany(
        toCreate.map((item) => item.doc),
        { ordered: false },
      );
    } catch (error) {
      // A card created by an earlier run that stopped halfway: already there, and fine.
      if ((error as { code?: number }).code !== 11000 && !String(error).includes("E11000"))
        throw error;
    }
  }

  // Marks each card with the project it became, so the page shows it as live.
  const created = toCreate.length
    ? await collection
        .find(
          {
            "preapproved.link": link.id,
            "preapproved.card": { $in: toCreate.map((item) => item.card.card) },
          },
          { projection: { "preapproved.card": 1 } },
        )
        .toArray()
    : [];
  const byCard = new Map(created.map((row) => [String(row.preapproved.card), String(row._id)]));
  const marks = [
    ...toCreate
      .filter((item) => byCard.has(item.card.card))
      .map((item) => ({
        updateOne: {
          filter: { _id: id },
          update: {
            $set: {
              [`cards.${item.card.card}.done`]: { id: byCard.get(item.card.card)!, at: now },
            },
          },
        },
      })),
    ...skipped.map((item) => ({
      updateOne: {
        filter: { _id: id },
        update: { $set: { [`cards.${item.card}.skipped`]: item.reason } },
      },
    })),
  ];
  if (marks.length) await (await drafts()).bulkWrite(marks, { ordered: false });

  return {
    ok: true,
    live: toCreate
      .filter((item) => byCard.has(item.card.card))
      .map((item) => ({ card: item.card.card, name: String(item.doc.projectName) })),
    skipped,
    draft: await loadDraft(id),
  };
}
