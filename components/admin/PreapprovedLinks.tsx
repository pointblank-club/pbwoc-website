"use client";

import { useState } from "react";
import { BASE_PATH } from "@/content/site";
import type { LinkView } from "@/lib/preapproved";
import { ago } from "./format";

const dateOnly = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Pre-approved links: each one opens project registration after it has closed, and puts
 * every project sent through it straight on the list as accepted. Made, copied and
 * switched off here.
 */
export default function PreapprovedLinks({
  initial,
  defaultExpiry,
}: {
  initial: LinkView[];
  /** The last day of the contribution window, as yyyy-mm-dd. */
  defaultExpiry: string;
}) {
  const [links, setLinks] = useState(initial);
  const [note, setNote] = useState("");
  const [expires, setExpires] = useState(defaultExpiry);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`${BASE_PATH}/api/admin/preapproved`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The end of the chosen day, India time, like every other date on the site.
        body: JSON.stringify({ note, expiresAt: `${expires}T23:59:59+05:30` }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error ?? "That did not work.");
      setLinks((prev) => [payload.link, ...prev]);
      setNote("");
      setMessage("Link made. Copy it below and send it to the one person it is for.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "That did not work.");
    }
    setBusy(false);
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      const response = await fetch(`${BASE_PATH}/api/admin/preapproved/${id}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error();
      setLinks((prev) => prev.map((link) => (link.id === id ? { ...link, revoked: true } : link)));
      setMessage("Switched off. Projects already added through it stay on the list.");
    } catch {
      setMessage("Could not switch it off. Try again.");
    }
    setConfirm(null);
    setBusy(false);
  }

  async function copy(link: LinkView) {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(link.id);
      setTimeout(() => setCopied(null), 2500);
    } catch {
      window.prompt("Copy this link", link.url);
    }
  }

  return (
    <main className="adm-main">
      <section className="adm-card adm-pre">
        <div>
          <p className="adm-label">Pre-approved links</p>
          <p className="adm-dim mt-1">
            A link opens the project registration form even though registration has closed. Every
            project sent through it goes straight on the public list as accepted, with no review.
            Its acceptance emails wait in the Outbox for you. Only send a link to someone whose
            projects you have already decided to take.
          </p>
        </div>
        <form onSubmit={create} className="adm-pre-form">
          <div>
            <label htmlFor="pre-note" className="adm-label">
              Who it is for
            </label>
            <input
              id="pre-note"
              className="adm-input mt-2"
              placeholder="Julia"
              value={note}
              maxLength={80}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="pre-expires" className="adm-label">
              Works until
            </label>
            <input
              id="pre-expires"
              type="date"
              className="adm-input mt-2"
              value={expires}
              onChange={(event) => setExpires(event.target.value)}
            />
          </div>
          <button type="submit" className="adm-btn" disabled={busy || !note.trim() || !expires}>
            Make a link
          </button>
        </form>
        <p className="adm-dim">
          Projects can only be added until the contribution window closes, even if a link works for
          longer.
        </p>
        {message && (
          <p className="adm-sent" role="status">
            {message}
          </p>
        )}
      </section>

      <section className="adm-card adm-table-card">
        {links.length === 0 ? (
          <p className="adm-empty">No links yet. Make one above.</p>
        ) : (
          <div className="adm-scroll">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>For</th>
                  <th>Projects added</th>
                  <th>Works until</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {links.map((link) => (
                  <tr key={link.id}>
                    <td>
                      <b>{link.note}</b>
                      <small>made {ago(link.createdAt)}</small>
                    </td>
                    <td className="adm-nowrap">{link.projects}</td>
                    <td className="adm-nowrap">
                      {link.revoked ? (
                        <span className="adm-tag" data-tone="bad">
                          Switched off
                        </span>
                      ) : new Date(link.expiresAt).getTime() < Date.now() ? (
                        <span className="adm-tag">Expired</span>
                      ) : (
                        dateOnly(link.expiresAt)
                      )}
                    </td>
                    <td className="adm-nowrap">
                      {!link.revoked && (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className="adm-btn" onClick={() => copy(link)}>
                            {copied === link.id ? "Copied" : "Copy link"}
                          </button>
                          {confirm === link.id ? (
                            <>
                              <button
                                type="button"
                                className="adm-btn adm-btn-danger"
                                disabled={busy}
                                onClick={() => revoke(link.id)}
                              >
                                Yes, switch it off
                              </button>
                              <button
                                type="button"
                                className="adm-btn"
                                onClick={() => setConfirm(null)}
                              >
                                Keep it
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="adm-btn"
                              onClick={() => setConfirm(link.id)}
                            >
                              Switch off
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
