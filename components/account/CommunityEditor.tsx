"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BASE_PATH } from "@/content/site";
import { communityOf, COMMUNITY_MAX, joinLabel } from "@/lib/community";

/**
 * Where a maintainer gives the link contributors use to talk to them: a Discord or Slack
 * invite, a Telegram group, a forum. It shows on the project's public card once saved.
 */
export default function CommunityEditor({
  projectId,
  url: saved,
}: {
  projectId: string;
  url: string | null;
}) {
  const router = useRouter();
  const [url, setUrl] = useState(saved ?? "");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const dirty = url.trim() !== (saved ?? "");
  const preview = communityOf(url);

  async function save(value: string) {
    setState("saving");
    setError(null);
    try {
      const response = await fetch(`${BASE_PATH}/api/projects/${projectId}/community`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: value }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.error ?? "That did not save. Try again.");
        setState("idle");
        return;
      }
      setUrl(payload.url ?? "");
      setState("saved");
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setState("idle");
    }
  }

  return (
    <section className="community-edit">
      <p className="dash-lead">
        Where can contributors talk to you? Paste an invite to your Discord, Slack, Telegram or
        Matrix, or a link to your forum or GitHub Discussions. It shows on your project on the
        projects page, and next to every application to it.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save(url);
        }}
      >
        <label htmlFor="community-url" className="field-label">
          Community link <span className="field-opt">(optional)</span>
        </label>
        <input
          id="community-url"
          className="input"
          type="url"
          inputMode="url"
          placeholder="https://discord.gg/your-invite"
          value={url}
          maxLength={COMMUNITY_MAX + 20}
          aria-invalid={error ? true : undefined}
          aria-describedby="community-help"
          onChange={(event) => {
            setUrl(event.target.value);
            setState("idle");
            setError(null);
          }}
        />
        <p id="community-help" className="field-hint">
          For Discord, make an invite that never expires: Invite People, Edit invite link, then set
          Expire after to Never. We check this when you save.
        </p>
        {error && (
          <p role="alert" className="field-problem">
            {error}
          </p>
        )}
        {preview && (
          <p className="community-preview">
            Contributors will see{" "}
            <span className="btn btn-line community-button" aria-hidden>
              {joinLabel(preview)}
            </span>
          </p>
        )}
        <div className="documents-actions">
          <button type="submit" className="btn btn-solid" disabled={!dirty || state === "saving"}>
            {state === "saving" ? "Saving" : "Save link"}
          </button>
          {saved && (
            <button
              type="button"
              className="dash-quiet"
              disabled={state === "saving"}
              onClick={() => void save("")}
            >
              Remove the link
            </button>
          )}
        </div>
        {state === "saved" && !dirty && (
          <p role="status" className="documents-state">
            {saved ? "Saved. It is on your project now." : "Removed."}
          </p>
        )}
      </form>
    </section>
  );
}
