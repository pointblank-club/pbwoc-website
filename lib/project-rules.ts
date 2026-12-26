/**
 * The project registration questions and how answers are checked, shared by the page and
 * the server, so the two can never disagree about what is valid. Nothing here touches the
 * database. Used by the pre-approved form; the public form keeps its own copy.
 */

import { EMAIL_PATTERN } from "./validate";

export type FieldRule = {
  name: string;
  label: string;
  type?: "text" | "email" | "url" | "textarea";
  required?: boolean;
  hint?: string;
  placeholder?: string;
  max: number;
  rows?: number;
};

/** Who is registering. Asked once, at the top. */
export const PERSON_FIELDS: FieldRule[] = [
  { name: "name", label: "Your name", required: true, max: 200 },
  {
    name: "email",
    label: "Email",
    type: "email",
    required: true,
    max: 320,
    hint: "You become the maintainer of every project you add here, and we write to you at this address.",
  },
  { name: "secondaryEmail", label: "Second email", type: "email", max: 320 },
  { name: "linkedin", label: "LinkedIn", type: "url", max: 300 },
];

/** One project. Asked once per project card. Maintainer links are a list, kept apart. */
export const PROJECT_FIELDS: FieldRule[] = [
  { name: "projectName", label: "Project name", required: true, max: 200 },
  {
    name: "repoUrl",
    label: "Repository link",
    type: "url",
    required: true,
    max: 300,
    placeholder: "https://github.com/owner/repository",
  },
  { name: "projectUrl", label: "Site or live deployment", type: "url", max: 300 },
  {
    name: "description",
    label: "What is the project",
    type: "textarea",
    required: true,
    rows: 5,
    max: 4000,
    hint: "What it does, who uses it, and roughly how many of them there are.",
  },
  {
    name: "expectations",
    label: "What do you want out of this winter",
    type: "textarea",
    required: true,
    rows: 5,
    max: 4000,
    hint: "The areas you want worked on, and what a good outcome looks like to you by the end.",
  },
];

export const MAINTAINERS_MAX = 10;
export const MAINTAINER_LINK_MAX = 300;

export type PersonValues = Record<string, string>;
export type CardValues = { fields: Record<string, string>; maintainers: string[] };

/**
 * A GitHub repository as "owner/name", from whatever shape it was pasted in, or null when
 * it is not one: a trailing slash, ".git", a /tree/main path, spaces or no "https://" are
 * all the same repository.
 */
export function repoKey(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  const found =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:[/?#].*)?$/i.exec(
      text,
    );
  if (!found || found[2] === "." || found[2] === "..") return null;
  return `${found[1]}/${found[2]}`.toLowerCase();
}

/** The full address for a repository key, keeping the capitals it was typed with. */
export function repoAddress(value: string): string {
  const found = /github\.com\/([^/\s?#]+)\/([^/\s?#]+?)(?:\.git)?(?:[/?#]|$)/i.exec(value.trim());
  return found ? `https://github.com/${found[1]}/${found[2]}` : value.trim();
}

const looksLikeUrl = (value: string) => /^(https?:\/\/)?[^\s/]+\.[^\s]{2,}$/i.test(value);

/** What is wrong with one answer, in words for the person filling it in, or null. */
export function problemWith(rule: FieldRule, raw: unknown): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return rule.required ? "This one is needed." : null;
  if (value.length > rule.max) return `Keep this under ${rule.max} characters.`;
  if (rule.type === "email" && !EMAIL_PATTERN.test(value)) {
    return "That email address does not look valid.";
  }
  if (rule.name === "repoUrl" && !repoKey(value)) {
    return "This needs to be a GitHub repository, like https://github.com/owner/repository.";
  }
  if (rule.type === "url" && rule.name !== "repoUrl" && !looksLikeUrl(value)) {
    return "That does not look like a link.";
  }
  if (rule.required && value.length < 2) return "That looks too short.";
  return null;
}

export type Problem = { section: string; field: string; message: string };

export function personProblems(values: PersonValues): Problem[] {
  return PERSON_FIELDS.flatMap((rule) => {
    const message = problemWith(rule, values[rule.name]);
    return message ? [{ section: "person", field: rule.name, message }] : [];
  });
}

export function cardProblems(card: string, values: CardValues): Problem[] {
  const found: Problem[] = PROJECT_FIELDS.flatMap((rule) => {
    const message = problemWith(rule, values.fields[rule.name]);
    return message ? [{ section: card, field: rule.name, message }] : [];
  });
  const links = values.maintainers.map((link) => link.trim()).filter(Boolean);
  if (links.length > MAINTAINERS_MAX) {
    found.push({
      section: card,
      field: "maintainers",
      message: `List ${MAINTAINERS_MAX} maintainers at most.`,
    });
  } else if (links.some((link) => link.length > MAINTAINER_LINK_MAX || !looksLikeUrl(link))) {
    found.push({
      section: card,
      field: "maintainers",
      message: "Each maintainer should be a GitHub profile link.",
    });
  }
  return found;
}

/** A value from storage or a request, made safe to use whatever shape it arrived in. */
export function readCard(raw: unknown): CardValues {
  const object = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const fields = typeof object.fields === "object" && object.fields !== null ? object.fields : {};
  const values: Record<string, string> = {};
  for (const rule of PROJECT_FIELDS) {
    const value = (fields as Record<string, unknown>)[rule.name];
    values[rule.name] = typeof value === "string" ? value.slice(0, rule.max + 200) : "";
  }
  const maintainers = Array.isArray(object.maintainers)
    ? object.maintainers
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.slice(0, MAINTAINER_LINK_MAX + 50))
        .slice(0, MAINTAINERS_MAX + 5)
    : [];
  return { fields: values, maintainers: maintainers.length ? maintainers : [""] };
}

export function readPerson(raw: unknown): PersonValues {
  const object = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const values: PersonValues = {};
  for (const rule of PERSON_FIELDS) {
    const value = object[rule.name];
    values[rule.name] = typeof value === "string" ? value.slice(0, rule.max + 200) : "";
  }
  return values;
}

/** A card's id: letters and digits only, so it is safe as a key in a stored document. */
export const isCardId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9]{8,24}$/.test(value);
