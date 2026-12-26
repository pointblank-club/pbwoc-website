import { checkKey, draftId, loadDraft, saveSection, signedInOwner } from "@/lib/preapproved";
import { withinHourlyLimit } from "@/lib/rate-limit";

const refuse = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  Response.json({ error, ...extra }, { status });

/** Why a key does not work, in words for the person holding it. */
const STOPPED = {
  missing: "This page needs the full link we sent you.",
  invalid:
    "This link does not work. Check that you copied all of it, or write to contact@pointblank.club.",
  revoked:
    "This link has been switched off. Write to contact@pointblank.club if you still need it.",
  expired: "This link has expired. Write to contact@pointblank.club for a new one.",
};

/** Shown when the account behind the page is gone: signed out in another tab, say. */
const SIGNED_OUT =
  "You are no longer signed in. Refresh this page and sign in again; your work is kept on this device.";

/** The saved draft, for a page that reloads it. */
export async function GET(request: Request) {
  const checked = await checkKey(new URL(request.url).searchParams.get("key"));
  if (!checked.ok) return refuse(403, STOPPED[checked.reason], { stopped: true });
  const owner = await signedInOwner();
  if (!owner) return refuse(403, SIGNED_OUT, { stopped: true });
  return Response.json({ draft: await loadDraft(draftId(checked.link.id, owner.uid)) });
}

/** Saves one section of the draft as it is typed. */
export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const checked = await checkKey(body?.key);
  if (!checked.ok) return refuse(403, STOPPED[checked.reason], { stopped: true });
  const owner = await signedInOwner();
  if (!owner) return refuse(403, SIGNED_OUT, { stopped: true });
  if (!(await withinHourlyLimit(request.headers, "preapproved"))) {
    return refuse(
      429,
      "Too many saves in one hour. Your work is kept on this device; try again soon.",
    );
  }
  try {
    const result = await saveSection(draftId(checked.link.id, owner.uid), body);
    return result.ok
      ? Response.json({ ok: true, rev: result.rev })
      : refuse(result.status, result.error, { current: result.current ?? null });
  } catch (error) {
    console.error("[pbwoc] could not save a pre-approved draft", error);
    return refuse(500, "Could not save just now. Your work is kept on this device.");
  }
}
