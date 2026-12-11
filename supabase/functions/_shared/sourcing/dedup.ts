import { linkedinSlug } from "../providers/candidate.ts";
import { normalizeCompany, normalizeName } from "../providers/dedup.ts";
import type { DuplicateLabel, SourcingPerson } from "./types.ts";
import { personalEmailOrNull } from "./email.ts";

export interface DuplicateHit {
  label: DuplicateLabel;
  matchedId?: string;
}

function githubKey(login: string | null | undefined): string | null {
  const value = (login || "").trim().toLowerCase();
  return value || null;
}

/**
 * Identity order: LinkedIn, GitHub, personal email, full name plus company, then full name alone.
 * A name-only hit is a possible match, not a confirmed duplicate.
 */
export function classifyDuplicate(person: SourcingPerson, known: SourcingPerson[]): DuplicateHit {
  const linkedin = linkedinSlug(person.linkedinUrl);
  const github = githubKey(person.githubLogin);
  const email = personalEmailOrNull(person.email);
  const name = normalizeName(person.fullName || "");
  const company = normalizeCompany(person.currentCompany);

  if (linkedin) {
    const hit = known.find((row) => linkedinSlug(row.linkedinUrl) === linkedin);
    if (hit) return { label: "already_known", matchedId: hit.id };
  }
  if (github) {
    const hit = known.find((row) => githubKey(row.githubLogin) === github);
    if (hit) return { label: "already_known", matchedId: hit.id };
  }
  if (email) {
    const hit = known.find((row) => personalEmailOrNull(row.email) === email);
    if (hit) return { label: "already_known", matchedId: hit.id };
  }
  if (name && company) {
    const hit = known.find((row) => normalizeName(row.fullName || "") === name && normalizeCompany(row.currentCompany) === company);
    if (hit) return { label: "already_known", matchedId: hit.id };
  }
  if (name) {
    const hit = known.find((row) => normalizeName(row.fullName || "") === name);
    if (hit) return { label: "possible_match", matchedId: hit.id };
  }
  return { label: "new" };
}

/** Free rediscovery over people already saved in this workspace. No provider call. */
export function rediscover(known: SourcingPerson[], mustHaves: string[]): SourcingPerson[] {
  const words = significantWords(mustHaves.join(" "));
  if (!words.length) return [];
  return known.filter((person) => {
    const hay = [
      person.currentTitle,
      person.currentCompany,
      person.headline,
      ...person.evidence.flatMap((item) => [item.summary, item.quote]),
    ].filter(Boolean).join(" ").toLowerCase();
    return words.some((word) => hay.includes(word));
  });
}

export function significantWords(text: string): string[] {
  const stop = new Set(["with", "that", "this", "from", "your", "have", "been", "will", "into", "about", "their", "they", "them", "and", "for"]);
  return [...new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((word) => word.length >= 4 && !stop.has(word)),
  )];
}
