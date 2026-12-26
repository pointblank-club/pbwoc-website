"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "@/components/Link";
import { BASE_PATH } from "@/content/site";
import type { DraftCard, DraftView } from "@/lib/preapproved";
import {
  cardProblems,
  MAINTAINERS_MAX,
  PROJECT_FIELDS,
  readCard,
  repoKey,
  type CardValues,
  type FieldRule,
  type Problem,
} from "@/lib/project-rules";

type Props = {
  token: string;
  initial: DraftView;
  /** The id for the empty first card, chosen on the server so the page and the browser agree. */
  starter: string;
  /** Whether projects can still be added: false once the contribution window has closed. */
  open: boolean;
  closes: string;
};

type Card = DraftCard;
type RepoState = { state: string; message?: string; checking?: boolean };
type Status = "saved" | "saving" | "offline" | "stopped";

const API = `${BASE_PATH}/api/preapproved`;
const newCardId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => (byte % 36).toString(36)).join(
    "",
  ) + Date.now().toString(36).slice(-4);
const emptyCard = (order: number, card = newCardId()): Card => ({
  card,
  values: { fields: readCard({}).fields, maintainers: [""] },
  rev: 0,
  order,
  done: null,
  skipped: null,
});
const problemKey = (section: string, field: string) => `${section}.${field}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What this browser keeps of unsaved work, so a crash or closed tab loses nothing. */
type Local = {
  cards?: Record<string, { values: CardValues; base: number; order: number }>;
};

/**
 * The project registration form opened by a pre-approved link. Everything typed is saved to
 * the server a moment after typing stops, one section at a time, and kept in this browser
 * until the server has it. The same link reopens the saved draft anywhere. Submitting is
 * safe to repeat: the server never creates a project twice.
 */
export default function PreapprovedForm({ token, initial, starter, open, closes }: Props) {
  const [agreed, setAgreed] = useState(initial.agreed);
  const [cards, setCards] = useState<Card[]>(() =>
    initial.cards.length ? initial.cards : [emptyCard(0, starter)],
  );
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [repoChecks, setRepoChecks] = useState<Record<string, RepoState>>({});
  const [status, setStatus] = useState<Status>("saved");
  const [stoppedMessage, setStoppedMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    live: { name: string }[];
    skipped: { name: string; reason: string }[];
  } | null>(null);
  const [undo, setUndo] = useState<{ card: Card; index: number } | null>(null);
  // Set once the page is live in the browser, so typing is never lost to a page still loading.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  // The save engine works from refs, so a save always sends the newest values.
  const latest = useRef({ cards, agreed });
  latest.current = { cards, agreed };
  const revs = useRef(new Map<string, number>());
  const dirty = useRef(new Set<string>());
  const inflight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backoff = useRef(1000);
  const stopped = useRef(false);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storageKey = `pbwoc-preapproved-${token.slice(-32)}`;

  useEffect(() => {
    for (const card of initial.cards) revs.current.set(card.card, card.rev);
  }, [initial.cards]);

  const live = cards.filter((card) => card.done);
  const pending = cards.filter((card) => !card.done && !card.skipped);
  const skipped = cards.filter((card) => card.skipped);

  // ---- this browser's copy of unsaved work ----
  const saveLocal = useCallback(() => {
    const local: Local = { cards: {} };
    for (const card of latest.current.cards) {
      if (dirty.current.has(card.card)) {
        local.cards![card.card] = {
          values: card.values,
          base: revs.current.get(card.card) ?? 0,
          order: card.order,
        };
      }
    }
    try {
      if (Object.keys(local.cards!).length) {
        localStorage.setItem(storageKey, JSON.stringify(local));
      } else localStorage.removeItem(storageKey);
    } catch {
      // Storage can be blocked. The server copy is what counts.
    }
  }, [storageKey]);

  // ---- sending ----
  const flush = useCallback(async (): Promise<void> => {
    if (inflight.current || stopped.current) return;
    const section = dirty.current.values().next().value as string | undefined;
    if (!section) {
      setStatus("saved");
      return;
    }
    inflight.current = true;
    setStatus("saving");

    let body: Record<string, unknown>;
    let snapshot = "";
    if (section === "agree") {
      snapshot = String(latest.current.agreed);
      body = { op: "agree", value: latest.current.agreed };
    } else if (section.startsWith("remove:")) {
      body = { op: "remove", card: section.slice(7) };
    } else {
      const card = latest.current.cards.find((item) => item.card === section);
      if (!card) {
        dirty.current.delete(section);
        inflight.current = false;
        return flush();
      }
      snapshot = JSON.stringify(card.values);
      body = {
        op: "card",
        card: card.card,
        base: revs.current.get(card.card) ?? 0,
        order: card.order,
        values: card.values,
      };
    }

    try {
      const response = await fetch(`${API}/draft`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: token, ...body }),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.ok) {
        if (!section.startsWith("remove:") && section !== "agree") {
          revs.current.set(section, payload.rev);
        }
        // Typed again while that was on its way: that section is sent again.
        const now =
          section === "agree"
            ? String(latest.current.agreed)
            : JSON.stringify(
                latest.current.cards.find((item) => item.card === section)?.values ?? null,
              );
        if (section.startsWith("remove:") || now === snapshot) dirty.current.delete(section);
        backoff.current = 1000;
      } else if (response.status === 409) {
        dirty.current.delete(section);
        applyCurrent(section, payload.current);
        setNotice(
          payload.error === "changed elsewhere"
            ? "Something here was changed in another tab, or by someone else using this link, so it now shows the newest copy."
            : (payload.error ?? "That project is already on PBWoC."),
        );
      } else if (response.status === 403 && payload.stopped) {
        stopped.current = true;
        setStoppedMessage(payload.error);
        setStatus("stopped");
        inflight.current = false;
        return;
      } else {
        throw new Error(payload.error ?? String(response.status));
      }
    } catch {
      inflight.current = false;
      setStatus("offline");
      saveLocal();
      const wait = backoff.current;
      backoff.current = Math.min(backoff.current * 2, 15000);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), wait);
      return;
    }
    inflight.current = false;
    saveLocal();
    return flush();
  }, [token, saveLocal]);

  /** Replaces one section with the newer copy the server sent back. */
  function applyCurrent(section: string, current: unknown) {
    if (current && typeof current === "object") {
      const fresh = current as DraftCard;
      revs.current.set(fresh.card, fresh.rev);
      setCards((prev) =>
        prev.map((item) =>
          item.card === fresh.card ? { ...fresh, values: readCard(fresh.values) } : item,
        ),
      );
    }
  }

  const schedule = useCallback(
    (section: string, wait = 800) => {
      dirty.current.add(section);
      saveLocal();
      if (stopped.current) return;
      setStatus((now) => (now === "offline" ? now : "saving"));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), wait);
    },
    [flush, saveLocal],
  );

  // ---- coming back: anything this browser had not saved yet ----
  useEffect(() => {
    let local: Local | null = null;
    try {
      local = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    } catch {
      local = null;
    }
    if (!local || typeof local !== "object") return;
    let restored = false;
    const known = new Map(initial.cards.map((card) => [card.card, card]));
    const extra: Card[] = [];
    for (const [id, saved] of Object.entries(local.cards ?? {})) {
      const server = known.get(id);
      if (server?.done || server?.skipped) continue;
      if ((server ? server.rev : 0) !== saved.base) continue;
      const values = readCard(saved.values);
      if (server) {
        setCards((prev) => prev.map((card) => (card.card === id ? { ...card, values } : card)));
      } else {
        extra.push({ card: id, values, rev: 0, order: saved.order, done: null, skipped: null });
      }
      dirty.current.add(id);
      restored = true;
    }
    if (extra.length) {
      setCards((prev) => {
        // An empty card made only because there was no draft yet gives way to the saved ones.
        const kept = prev.filter(
          (card) => card.done || card.rev > 0 || Object.values(card.values.fields).some(Boolean),
        );
        return [...kept, ...extra].sort((a, b) => a.order - b.order);
      });
    }
    if (restored) {
      setNotice(
        "Some changes from your last visit had not reached us yet. They are being saved now.",
      );
      void flush();
    }
    // Runs once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- leaving with unsaved work ----
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current.size || inflight.current) {
        saveLocal();
        event.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    const online = () => {
      backoff.current = 1000;
      void flush();
    };
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("online", online);
    };
  }, [flush, saveLocal]);

  // ---- editing ----
  function clearProblem(section: string, field: string) {
    const key = problemKey(section, field);
    setProblems((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function setCardField(card: string, name: string, value: string) {
    setCards((prev) =>
      prev.map((item) =>
        item.card === card
          ? {
              ...item,
              values: { ...item.values, fields: { ...item.values.fields, [name]: value } },
            }
          : item,
      ),
    );
    clearProblem(card, name);
    if (name === "repoUrl") setRepoChecks((prev) => ({ ...prev, [card]: { state: "" } }));
    schedule(card);
  }

  function setMaintainers(card: string, maintainers: string[]) {
    setCards((prev) =>
      prev.map((item) =>
        item.card === card ? { ...item, values: { ...item.values, maintainers } } : item,
      ),
    );
    clearProblem(card, "maintainers");
    schedule(card);
  }

  function addCard() {
    const card = emptyCard(Date.now());
    setCards((prev) => [...prev, card]);
    setResult(null);
    setTimeout(() => document.getElementById(`pre-${card.card}-projectName`)?.focus(), 50);
  }

  function finishRemoval(card: string) {
    // A card never saved has nothing on the server to remove.
    if ((revs.current.get(card) ?? 0) > 0 || dirty.current.has(card)) {
      dirty.current.delete(card);
      schedule(`remove:${card}`, 0);
    }
  }

  function removeCard(card: Card) {
    if (undo) {
      if (undoTimer.current) clearTimeout(undoTimer.current);
      finishRemoval(undo.card.card);
    }
    const index = cards.findIndex((item) => item.card === card.card);
    setCards((prev) => prev.filter((item) => item.card !== card.card));
    setUndo({ card, index });
    undoTimer.current = setTimeout(() => {
      finishRemoval(card.card);
      setUndo(null);
    }, 6000);
  }

  function undoRemove() {
    if (!undo) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setCards((prev) => {
      const next = [...prev];
      next.splice(Math.min(undo.index, next.length), 0, undo.card);
      return next;
    });
    setUndo(null);
  }

  async function checkRepoNow(card: string, value: string) {
    if (!value.trim()) return;
    if (!repoKey(value)) {
      setRepoChecks((prev) => ({
        ...prev,
        [card]: {
          state: "bad",
          message:
            "This needs to be a GitHub repository, like https://github.com/owner/repository.",
        },
      }));
      return;
    }
    setRepoChecks((prev) => ({ ...prev, [card]: { state: "", checking: true } }));
    try {
      const response = await fetch(
        `${API}/repo?key=${encodeURIComponent(token)}&repo=${encodeURIComponent(value)}`,
      );
      const payload = await response.json();
      setRepoChecks((prev) => ({ ...prev, [card]: payload }));
    } catch {
      setRepoChecks((prev) => ({
        ...prev,
        [card]: {
          state: "unknown",
          message: "Could not reach GitHub just now. It will be checked again.",
        },
      }));
    }
  }

  // ---- submitting ----
  const duplicates = useMemo(() => {
    const seen = new Map<string, number>();
    const found: Record<string, number> = {};
    cards.forEach((card, index) => {
      if (card.skipped) return;
      const key = repoKey(card.values.fields.repoUrl);
      if (!key) return;
      if (seen.has(key)) found[card.card] = seen.get(key)!;
      else seen.set(key, index);
    });
    return found;
  }, [cards]);

  function focusProblem(found: Problem[]) {
    const first = found[0];
    if (!first) return;
    const id = first.section === "agreement" ? "pre-agree" : `pre-${first.section}-${first.field}`;
    const element = document.getElementById(id);
    element?.scrollIntoView({ block: "center" });
    element?.focus({ preventScroll: true });
  }

  async function waitUntilSaved(): Promise<boolean> {
    if (undo) {
      if (undoTimer.current) clearTimeout(undoTimer.current);
      finishRemoval(undo.card.card);
      setUndo(null);
    }
    void flush();
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      if (stopped.current) return false;
      if (!dirty.current.size && !inflight.current) return true;
      if (!inflight.current) void flush();
      await sleep(250);
    }
    return false;
  }

  async function submit() {
    if (submitting) return;
    setError(null);
    setNotice(null);
    const found: Problem[] = [];
    for (const card of pending) {
      found.push(...cardProblems(card.card, card.values));
      if (card.card in duplicates) {
        found.push({
          section: card.card,
          field: "repoUrl",
          message: `This repository is already in your list, as project ${duplicates[card.card] + 1}.`,
        });
      }
    }
    if (!agreed) {
      found.push({
        section: "agreement",
        field: "agreed",
        message: "Read the code of conduct and rules, then tick the box to confirm.",
      });
    }
    if (found.length) {
      setProblems(
        Object.fromEntries(
          found.map((item) => [problemKey(item.section, item.field), item.message]),
        ),
      );
      setError(
        found.length === 1 ? "One answer needs a look." : `${found.length} answers need a look.`,
      );
      focusProblem(found);
      return;
    }

    setSubmitting(true);
    try {
      if (!(await waitUntilSaved())) {
        setError(
          stopped.current
            ? stoppedMessage
            : "Some changes have not reached us yet. Check your connection, then press Submit again. Nothing is lost.",
        );
        return;
      }
      const response = await fetch(`${API}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: token }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (payload.stopped) {
          stopped.current = true;
          setStoppedMessage(payload.error);
          setStatus("stopped");
        }
        const list: Problem[] = Array.isArray(payload.problems) ? payload.problems : [];
        if (list.length) {
          setProblems(
            Object.fromEntries(
              list.map((item) => [problemKey(item.section, item.field), item.message]),
            ),
          );
          focusProblem(list);
        }
        setError(payload.error ?? "That did not go through. Press Submit again; nothing is lost.");
        return;
      }
      const draft = payload.draft as DraftView;
      for (const card of draft.cards) revs.current.set(card.card, card.rev);
      setCards(draft.cards);
      setResult({ live: payload.live, skipped: payload.skipped });
      setProblems({});
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError(
        "Could not reach the server. Everything is saved, so press Submit again when you are back online. It will not add anything twice.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  // ---- drawing ----
  const disabled = status === "stopped" || !open;

  function renderField(
    section: string,
    rule: FieldRule,
    value: string,
    onChange: (v: string) => void,
    extra?: React.ReactNode,
    locked = false,
  ) {
    const id = `pre-${section}-${rule.name}`;
    const problem = problems[problemKey(section, rule.name)];
    const shared = {
      id,
      value,
      maxLength: rule.max + 50,
      placeholder: rule.placeholder,
      readOnly: disabled || locked,
      "aria-invalid": problem ? true : undefined,
      "aria-describedby":
        [rule.hint && `${id}-hint`, problem && `${id}-problem`].filter(Boolean).join(" ") ||
        undefined,
      className: "input",
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        onChange(event.target.value),
    };
    return (
      <div key={id}>
        <label htmlFor={id} className="field-label">
          {rule.label}
          {!rule.required && <span className="field-opt"> (optional)</span>}
        </label>
        {rule.hint && (
          <p id={`${id}-hint`} className="field-hint">
            {rule.hint}
          </p>
        )}
        {rule.type === "textarea" ? (
          <textarea {...shared} rows={rule.rows ?? 4} />
        ) : (
          <input
            {...shared}
            type={rule.type ?? "text"}
            inputMode={rule.type === "url" ? "url" : undefined}
          />
        )}
        {rule.type === "textarea" && (
          <p className="pre-count">
            {value.length} of {rule.max}
          </p>
        )}
        {extra}
        {problem && (
          <p id={`${id}-problem`} className="field-problem">
            {problem}
          </p>
        )}
      </div>
    );
  }

  function renderMaintainers(card: Card) {
    const id = `pre-${card.card}-maintainers`;
    const problem = problems[problemKey(card.card, "maintainers")];
    const list = card.values.maintainers.length ? card.values.maintainers : [""];
    return (
      <div>
        <label htmlFor={id} className="field-label">
          Maintainers <span className="field-opt"> (optional)</span>
        </label>
        <p className="field-hint">
          The GitHub profile of everyone who will actually review pull requests during the program.
        </p>
        <div className="list-field">
          {list.map((link, index) => (
            <div key={index} className="list-row">
              <input
                id={index === 0 ? id : undefined}
                aria-label={index === 0 ? undefined : `Maintainer ${index + 1}`}
                type="url"
                inputMode="url"
                className="input"
                placeholder="https://github.com/username"
                value={link}
                readOnly={disabled}
                maxLength={350}
                onChange={(event) =>
                  setMaintainers(
                    card.card,
                    list.map((item, i) => (i === index ? event.target.value : item)),
                  )
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (link.trim() && list.length < MAINTAINERS_MAX)
                      setMaintainers(card.card, [...list, ""]);
                  }
                }}
              />
              {list.length > 1 && !disabled && (
                <button
                  type="button"
                  className="list-remove"
                  aria-label={`Remove maintainer ${index + 1}`}
                  onClick={() =>
                    setMaintainers(
                      card.card,
                      list.filter((_, i) => i !== index),
                    )
                  }
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          {list.length < MAINTAINERS_MAX && !disabled && (
            <button
              type="button"
              className="list-add"
              onClick={() => setMaintainers(card.card, [...list, ""])}
            >
              + Add another maintainer
            </button>
          )}
        </div>
        {problem && <p className="field-problem">{problem}</p>}
      </div>
    );
  }

  const statusText =
    status === "saving"
      ? "Saving"
      : status === "offline"
        ? "Not saved yet. Retrying, and keeping it on this device meanwhile."
        : status === "stopped"
          ? "Not saving."
          : "All changes saved";

  return (
    <div className="pre" data-ready={ready || undefined}>
      <div className="pre-status" data-state={status} role="status" aria-live="polite">
        {statusText}
      </div>

      {stoppedMessage && (
        <p className="pre-banner" role="alert">
          {stoppedMessage} Everything you typed is kept on this device.
        </p>
      )}
      {!open && (
        <p className="pre-banner" role="alert">
          The contribution window has closed, so no more projects can be added. Projects already
          added stay on PBWoC.
        </p>
      )}
      {notice && (
        <p className="pre-note" role="status">
          {notice}{" "}
          <button type="button" className="pre-link" onClick={() => setNotice(null)}>
            OK
          </button>
        </p>
      )}

      {result && (
        <div className="panel sent pre-result">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-white">
            {result.live.length
              ? `${result.live.length} ${result.live.length === 1 ? "project is" : "projects are"} now on PBWoC.`
              : "Nothing new was added."}
          </h2>
          {result.skipped.length > 0 && (
            <p className="mt-3 text-[0.9375rem] text-mist-2">
              Skipped:{" "}
              {result.skipped
                .map((item) => `${item.name} (${item.reason.toLowerCase()})`)
                .join(", ")}
              .
            </p>
          )}
          <p className="mt-3 max-w-[56ch] text-[0.9375rem] leading-relaxed text-mist-2">
            They are on the public projects list already, with your maintainer profile. You can come
            back to this same link to add more projects until {closes}.
          </p>
        </div>
      )}

      {(live.length > 0 || skipped.length > 0) && (
        <section className="pre-live">
          <h2 className="pre-heading">Added so far</h2>
          <ul>
            {live.map((card) => (
              <li key={card.card}>
                <b>{card.values.fields.projectName}</b>
                <span>{repoKey(card.values.fields.repoUrl) ?? card.values.fields.repoUrl}</span>
                <em>On PBWoC</em>
              </li>
            ))}
            {skipped.map((card) => (
              <li key={card.card} data-skipped>
                <b>{card.values.fields.projectName}</b>
                <span>{repoKey(card.values.fields.repoUrl) ?? card.values.fields.repoUrl}</span>
                <em>Skipped: {card.skipped?.toLowerCase()}</em>
              </li>
            ))}
          </ul>
        </section>
      )}

      {open && (result || pending.length === 0) && !disabled && (
        <div>
          <button type="button" className="btn btn-line" onClick={addCard}>
            + Add more projects
          </button>
        </div>
      )}

      {open && pending.length > 0 && !result && (
        <form
          className="grid gap-7"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {pending.map((card, index) => {
            const check = repoChecks[card.card];
            const duplicate = duplicates[card.card];
            return (
              <fieldset key={card.card} className="repeat-set" id={`pre-card-${card.card}`}>
                <legend>Project {live.length + index + 1}</legend>
                {!disabled && (pending.length > 1 || live.length > 0) && (
                  <button type="button" className="repeat-remove" onClick={() => removeCard(card)}>
                    Remove this project
                  </button>
                )}
                {PROJECT_FIELDS.map((rule) =>
                  renderField(
                    card.card,
                    rule,
                    card.values.fields[rule.name] ?? "",
                    (value) => setCardField(card.card, rule.name, value),
                    rule.name === "repoUrl" ? (
                      <>
                        {duplicate !== undefined ? (
                          <p className="pre-check" data-state="bad">
                            This repository is already in your list, as project {duplicate + 1}.
                          </p>
                        ) : check?.checking ? (
                          <p className="pre-check">Checking with GitHub</p>
                        ) : check?.message ? (
                          <p className="pre-check" data-state={check.state}>
                            {check.message}
                          </p>
                        ) : check?.state === "ok" ? (
                          <p className="pre-check" data-state="ok">
                            Found on GitHub.
                          </p>
                        ) : null}
                      </>
                    ) : null,
                  ),
                )}
                <RepoBlur
                  card={card.card}
                  value={card.values.fields.repoUrl}
                  onBlur={checkRepoNow}
                />
                {renderMaintainers(card)}
              </fieldset>
            );
          })}

          {!disabled && (
            <div className="repeat-more">
              <button type="button" className="btn btn-line" onClick={addCard}>
                + Add another project
              </button>
              <p className="field-hint">
                Add as many as you like. Each one goes on the list as its own project.
              </p>
            </div>
          )}

          <label className="agree">
            <input
              id="pre-agree"
              type="checkbox"
              checked={agreed}
              disabled={disabled}
              onChange={(event) => {
                setAgreed(event.target.checked);
                clearProblem("agreement", "agreed");
                schedule("agree", 0);
              }}
            />
            <span>
              I have read the{" "}
              <Link href="/rules" target="_blank" rel="noopener">
                code of conduct and rules
              </Link>{" "}
              and the{" "}
              <Link href="/terms#maintainers" target="_blank" rel="noopener">
                terms for maintainers
              </Link>
              .
            </span>
          </label>
          {problems[problemKey("agreement", "agreed")] && (
            <p className="field-problem">{problems[problemKey("agreement", "agreed")]}</p>
          )}

          {error && (
            <p role="alert" className="text-[0.9375rem] text-danger-ink">
              {error}
            </p>
          )}

          <div>
            <button type="submit" className="btn btn-solid" disabled={submitting || disabled}>
              {submitting
                ? "Adding your projects"
                : `Put ${pending.length} ${pending.length === 1 ? "project" : "projects"} on PBWoC`}
            </button>
          </div>
        </form>
      )}

      {undo && (
        <div className="pre-undo" role="status">
          Project removed.{" "}
          <button type="button" className="pre-link" onClick={undoRemove}>
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

/** Runs the repository check when focus leaves the repository box. */
function RepoBlur({
  card,
  value,
  onBlur,
}: {
  card: string;
  value: string;
  onBlur: (card: string, value: string) => void;
}) {
  const last = useRef("");
  useEffect(() => {
    const box = document.getElementById(`pre-${card}-repoUrl`);
    if (!box) return;
    const handler = () => {
      if (value.trim() && value !== last.current) {
        last.current = value;
        onBlur(card, value);
      }
    };
    box.addEventListener("blur", handler);
    return () => box.removeEventListener("blur", handler);
  }, [card, value, onBlur]);
  return null;
}
