/**
 * A project's community link: where contributors can talk to its maintainers, in Discord,
 * Slack, a forum or anywhere else. Optional, set by the maintainer from their dashboard.
 * The label and the check live here so the page, the server and the admin panel agree.
 */

export type Community = { url: string; label: string };

export const COMMUNITY_MAX = 300;

/** The apps we name on the button. Anything else on https is shown as "Community". */
const APPS: { label: string; match: (host: string, path: string) => boolean }[] = [
  {
    label: "Discord",
    match: (host, path) =>
      host === "discord.gg" ||
      ((host === "discord.com" || host === "discordapp.com") && path.startsWith("/invite/")),
  },
  { label: "Slack", match: (host) => host === "slack.com" || host.endsWith(".slack.com") },
  { label: "Telegram", match: (host) => host === "t.me" || host === "telegram.me" },
  { label: "WhatsApp", match: (host) => host === "chat.whatsapp.com" },
  { label: "Matrix", match: (host) => host === "matrix.to" || host === "app.element.io" },
  { label: "Zulip", match: (host) => host.endsWith(".zulipchat.com") },
  { label: "Gitter", match: (host) => host === "gitter.im" || host === "app.gitter.im" },
  {
    label: "GitHub Discussions",
    match: (host, path) => host === "github.com" && /^\/[^/]+\/[^/]+\/discussions/.test(path),
  },
  { label: "Google Groups", match: (host) => host === "groups.google.com" },
];

function parse(value: unknown): URL | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > COMMUNITY_MAX) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username ? url : null;
  } catch {
    return null;
  }
}

/** A stored link as the pages show it, or null when there is none or it is not usable. */
export function communityOf(value: unknown): Community | null {
  const url = parse(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const app = APPS.find((item) => item.match(host, url.pathname));
  return { url: url.href, label: app?.label ?? "Community" };
}

/** The words on the button: "Join on Discord", or "Community" for a site we do not name. */
export const joinLabel = (community: Community) =>
  community.label === "Community" ? "Community" : `Join on ${community.label}`;

export type CommunityCheck = { ok: true; url: string | null } | { ok: false; error: string };

/**
 * Checks a link before it is saved. Empty clears it. A Discord invite is looked up with
 * Discord, because invites expire after seven days unless set not to, and a dead link is
 * worse than none. If Discord cannot be reached, the link is saved unchecked.
 */
export async function checkCommunity(value: unknown): Promise<CommunityCheck> {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return { ok: true, url: null };
  if (text.length > COMMUNITY_MAX) return { ok: false, error: "That link is too long." };
  if (/^http:\/\//i.test(text)) {
    return { ok: false, error: "Use the https:// link. Plain http links are not accepted." };
  }
  const community = communityOf(text);
  if (!community) return { ok: false, error: "That does not look like a link." };

  if (community.label === "Discord") {
    const code = new URL(community.url).pathname.split("/").filter(Boolean).pop() ?? "";
    if (!/^[\w-]{2,64}$/.test(code))
      return { ok: false, error: "That Discord invite looks broken." };
    const response = await fetch(
      `https://discord.com/api/v10/invites/${encodeURIComponent(code)}?with_expiration=true`,
      { signal: AbortSignal.timeout(5000), cache: "no-store" },
    ).catch(() => null);
    if (response?.status === 404) {
      return { ok: false, error: "Discord says this invite does not exist or has expired." };
    }
    if (response?.ok) {
      const invite = (await response.json().catch(() => null)) as {
        expires_at?: string | null;
      } | null;
      if (invite?.expires_at) {
        return {
          ok: false,
          error:
            'This Discord invite expires. In Discord, make a new invite with "Expire after" set to Never, and paste that one.',
        };
      }
    }
  }
  return { ok: true, url: community.url };
}
