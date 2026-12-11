import { sanitizeUntrusted } from "./injection.ts";
import { classifyDuplicate } from "./dedup.ts";
import { significantWords } from "./dedup.ts";
import type {
  EvidenceItem,
  FitLabel,
  Qualification,
  RoleBrief,
  SourcingPerson,
} from "./types.ts";

const SENIOR_TITLE = /\b(ceo|chief|founder|co-founder|cofounder|vp|vice president|cto|cfo|coo|cmo|president)\b/i;
const STUDENT_TITLE = /\b(student|intern|phd candidate|undergraduate|graduate student)\b/i;
const FOUNDER_TITLE = /\b(founder|co-founder|cofounder)\b/i;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function cleanEvidence(item: EvidenceItem): EvidenceItem {
  return {
    ...item,
    summary: sanitizeUntrusted(item.summary, 400),
    quote: sanitizeUntrusted(item.quote, 600),
    sourceUrl: item.sourceUrl.trim(),
  };
}

function covers(mustHave: string, item: EvidenceItem): boolean {
  const words = significantWords(mustHave);
  if (!words.length) return false;
  const hay = `${item.summary} ${item.quote}`.toLowerCase();
  const hits = words.filter((word) => hay.includes(word));
  if (!hits.length) return false;
  if (/\bor\b/i.test(mustHave)) return true;
  return hits.length / words.length >= 0.5;
}

function exclusionReason(person: SourcingPerson, brief: RoleBrief): string | null {
  const title = `${person.currentTitle || ""} ${person.headline || ""}`;
  if (brief.exclusions.includes("current_students") && STUDENT_TITLE.test(title)) {
    return "The brief leaves out current students.";
  }
  if (brief.exclusions.includes("current_founders") && FOUNDER_TITLE.test(title)) {
    return "The brief leaves out current founders.";
  }
  return null;
}

function availabilityConcern(person: SourcingPerson, sourced: EvidenceItem[]): string | null {
  const title = `${person.currentTitle || ""} ${person.headline || ""}`;
  if (!SENIOR_TITLE.test(title)) return null;
  const building = sourced.some((item) => item.kind === "shipped_system" || item.kind === "open_source");
  if (building) return null;
  return "Sitting executive or founder. Ranked lower because a hands-on seat is not in the sourced evidence.";
}

function dataGaps(person: SourcingPerson): string[] {
  const gaps: string[] = [];
  if (!person.currentTitle?.trim()) gaps.push("Title is blank.");
  if (!person.currentCompany?.trim()) gaps.push("Company is blank.");
  const headline = person.headline || "";
  const company = (person.currentCompany || "").trim().toLowerCase();
  const at = headline.split(/\bat\b/i);
  if (company && at.length > 1) {
    const claimed = at[at.length - 1].trim().toLowerCase();
    if (claimed && !claimed.includes(company) && !company.includes(claimed.replace(/[.,].*$/, "").trim())) {
      gaps.push("Headline and current company do not match.");
    }
  }
  return gaps;
}

function completeness(covered: number, mustCount: number, sourced: number, kinds: number, profileOnly: boolean): number {
  if (sourced === 0 && !profileOnly) return 0;
  if (sourced === 0) return 1;
  if (covered === 0) return 2;
  if (mustCount > 0 && covered >= mustCount && kinds >= 2) return 5;
  if (covered >= 2 || kinds >= 2) return 4;
  return 3;
}

function labelFor(score: number, excluded: boolean): FitLabel {
  if (excluded) return "excluded";
  if (score <= 0) return "insufficient_data";
  if (score < 3) return "thin_evidence";
  return "sourced_evidence";
}

export function qualifyPerson(person: SourcingPerson, brief: RoleBrief, known: SourcingPerson[] = []): Qualification {
  const evidence = person.evidence.map(cleanEvidence).filter((item) => isHttpUrl(item.sourceUrl));
  const sourced = evidence.filter((item) => item.origin === "artifact");
  const profileOnly = evidence.some((item) => item.origin === "profile");
  const musts = brief.mustHaves.map((item) => item.trim()).filter(Boolean);
  const coveredMusts = musts.filter((must) => sourced.some((item) => covers(must, item)));
  const kinds = new Set(sourced.map((item) => item.kind));
  const excludedReason = exclusionReason(person, brief);
  const score = completeness(coveredMusts.length, musts.length, sourced.length, kinds.size, profileOnly);
  const duplicate = classifyDuplicate(person, known.filter((row) => row.id !== person.id));
  const strongestItem = sourced.find((item) => musts.length === 0 || musts.some((must) => covers(must, item))) || sourced[0] || null;
  const missing = musts.filter((must) => !coveredMusts.includes(must));
  const gap = excludedReason
    || (score <= 0
      ? "No public artifact with a source link."
      : missing[0]
        ? `Nothing sourced yet covers: ${missing[0]}`
        : "Sourced evidence covers the must-haves on the brief.");
  const availability = availabilityConcern(person, sourced);
  const duplicatePenalty = duplicate.label === "already_known" ? 50 : duplicate.label === "possible_match" ? 5 : 0;
  const availabilityPenalty = availability ? 3 : 0;

  return {
    personId: person.id,
    label: labelFor(score, !!excludedReason),
    duplicate: duplicate.label,
    matchedId: duplicate.matchedId,
    strongest: strongestItem
      ? { summary: strongestItem.summary, quote: strongestItem.quote, sourceUrl: strongestItem.sourceUrl, kind: strongestItem.kind }
      : null,
    gap,
    availabilityConcern: availability,
    dataGaps: dataGaps(person),
    sortKey: score * 10 - availabilityPenalty - duplicatePenalty,
  };
}

export function qualifyBatch(people: SourcingPerson[], brief: RoleBrief, known: SourcingPerson[] = []): Qualification[] {
  return people
    .map((person) => qualifyPerson(person, brief, known))
    .sort((a, b) => b.sortKey - a.sortKey || a.personId.localeCompare(b.personId));
}

export function canShortlist(row: Qualification): boolean {
  return row.duplicate === "new" && (row.label === "sourced_evidence" || row.label === "thin_evidence");
}

export function briefReady(brief: RoleBrief): boolean {
  return brief.roleTitle.trim().length > 1 && brief.mustHaves.some((item) => item.trim().length > 1);
}

export function searchText(brief: RoleBrief): string {
  return [brief.roleTitle, brief.location, ...brief.mustHaves]
    .map((item) => item.trim())
    .filter(Boolean)
    .join(". ")
    .slice(0, 500);
}

export function splitBatch(rows: Qualification[]): {
  netNew: Qualification[];
  possible: Qualification[];
  alreadyKnown: Qualification[];
} {
  return {
    netNew: rows.filter((row) => row.duplicate === "new"),
    possible: rows.filter((row) => row.duplicate === "possible_match"),
    alreadyKnown: rows.filter((row) => row.duplicate === "already_known"),
  };
}
