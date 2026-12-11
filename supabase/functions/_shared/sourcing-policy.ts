// Evidence, spend, dedup, and contact rules for portfolio recruiting.
// Pure: no Deno or network imports, so the app and Vitest can share it.
import { COST } from "./providers/persist.ts";
import { jaroWinkler, normalizeCompany, normalizeName, FUZZY_NAME_THRESHOLD } from "./providers/dedup.ts";
import { linkedinSlug } from "./providers/candidate.ts";
import { currentExecTitle } from "./talent-flags.ts";

export const FREEMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "yahoo.co.uk", "icloud.com", "me.com", "mac.com", "proton.me",
  "protonmail.com", "pm.me", "hey.com", "fastmail.com", "fastmail.fm", "aol.com",
  "gmx.com", "gmx.net", "zoho.com", "yandex.com", "tutanota.com", "tuta.com", "duck.com", "mail.com",
]);

export interface SpendCaps {
  userSearchUsd: number;
  companySearchUsd: number;
  userEmailCredits: number;
  companyEmailCredits: number;
  userFirecrawlCredits: number;
  companyFirecrawlCredits: number;
}

/** SourceKit allowances. These are product caps, not a provider invoice. */
export const DEFAULT_CAPS: SpendCaps = {
  userSearchUsd: 200,
  companySearchUsd: 200,
  userEmailCredits: 400,
  companyEmailCredits: 400,
  userFirecrawlCredits: 200,
  companyFirecrawlCredits: 200,
};

export interface SpendTotals {
  searchUsd: number;
  emailCredits: number;
  firecrawlCredits: number;
}

export interface SpendQuote {
  searchUsd: number;
  emailCredits: number;
  firecrawlCredits: number;
}

export interface SpendStatus {
  available: boolean;
  message?: string;
  companyKey: string;
  user: SpendTotals;
  company: SpendTotals | null;
  caps: SpendCaps;
}

export interface SpendDecision {
  allowed: boolean;
  code: "ok" | "needs_confirmation" | "hard_stop" | "ledger_unavailable";
  message: string;
}

export type EvidenceKind =
  | "publication"
  | "patent"
  | "shipped_system"
  | "open_source"
  | "competition"
  | "fellowship"
  | "founder_track";

export interface EvidenceItem {
  kind: EvidenceKind;
  label: string;
  quote: string;
  sourceUrl: string | null;
}

export interface QualifiablePerson {
  id?: string;
  fullName: string;
  headline?: string | null;
  currentTitle?: string | null;
  currentCompany?: string | null;
  companyDomain?: string | null;
  location?: string | null;
  summary?: string | null;
  linkedinUrl?: string | null;
  githubLogin?: string | null;
  profileUrls?: string[] | null;
  emails?: string[] | null;
}

export interface RoleBrief {
  role: string;
  company: string;
  mustHaves: string[];
  location: string;
  excludeStudents: boolean;
  excludeFounders: boolean;
  excludedEmployers: string[];
}

export type DuplicateLabel = "new" | "possible_match" | "already_saved";
export type FitLabel = "worth a look" | "thin evidence" | "insufficient data";

export interface Qualification {
  evidence: EvidenceItem[];
  strongest: EvidenceItem | null;
  gap: string;
  availabilityNote: string | null;
  dataGaps: string[];
  fitLabel: FitLabel;
  /** Sort key only. Do not show this number. */
  internalRank: number;
  duplicateLabel: DuplicateLabel;
}

export function emptyTotals(): SpendTotals {
  return { searchUsd: 0, emailCredits: 0, firecrawlCredits: 0 };
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function numEnv(getEnv: (name: string) => string | undefined, name: string, fallback: number): number {
  const raw = getEnv(name);
  if (!raw || !raw.trim()) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function capsFromEnv(getEnv: (name: string) => string | undefined): SpendCaps {
  return {
    userSearchUsd: numEnv(getEnv, "SOURCEKIT_USER_MONTHLY_USD", DEFAULT_CAPS.userSearchUsd),
    companySearchUsd: numEnv(getEnv, "SOURCEKIT_COMPANY_MONTHLY_USD", DEFAULT_CAPS.companySearchUsd),
    userEmailCredits: numEnv(getEnv, "SOURCEKIT_USER_EMAIL_CREDITS", DEFAULT_CAPS.userEmailCredits),
    companyEmailCredits: numEnv(getEnv, "SOURCEKIT_COMPANY_EMAIL_CREDITS", DEFAULT_CAPS.companyEmailCredits),
    userFirecrawlCredits: numEnv(getEnv, "SOURCEKIT_USER_FIRECRAWL_CREDITS", DEFAULT_CAPS.userFirecrawlCredits),
    companyFirecrawlCredits: numEnv(getEnv, "SOURCEKIT_COMPANY_FIRECRAWL_CREDITS", DEFAULT_CAPS.companyFirecrawlCredits),
  };
}

export function emailDomain(email: string | null | undefined): string | null {
  const m = String(email || "").trim().toLowerCase().match(/^[^\s@]+@([a-z0-9.-]+\.[a-z]{2,})$/);
  return m ? m[1] : null;
}

export function companyKeyFromEmail(email?: string | null): string {
  const domain = emailDomain(email ? `person@${String(email).split("@")[1] || ""}` : "");
  if (!domain || FREEMAIL_DOMAINS.has(domain)) return "";
  return domain;
}

export function isPersonalEmail(email: string | null | undefined): boolean {
  const domain = emailDomain(email);
  return !!domain && FREEMAIL_DOMAINS.has(domain);
}

export function classifyContactEmail(
  email: string | null | undefined,
  ctx: { companyDomain?: string | null; companyName?: string | null } = {},
): { disposition: "personal"; email: string } | { disposition: "withheld"; status: "work_email_withheld" | "insufficient_data" } {
  const domain = emailDomain(email);
  if (!email || !domain) return { disposition: "withheld", status: "insufficient_data" };
  const normalized = email.trim().toLowerCase();
  if (FREEMAIL_DOMAINS.has(domain)) return { disposition: "personal", email: normalized };
  const companyDomain = String(ctx.companyDomain || "").trim().toLowerCase().replace(/^www\./, "");
  const slug = normalizeCompany(ctx.companyName);
  const domainSlug = domain.split(".")[0].replace(/[^a-z0-9]/g, "");
  const matchesCompany = (!!companyDomain && domain === companyDomain)
    || (!!slug && !!domainSlug && (domainSlug === slug || slug.includes(domainSlug) || domainSlug.includes(slug)));
  if (matchesCompany) return { disposition: "withheld", status: "work_email_withheld" };
  return { disposition: "withheld", status: "insufficient_data" };
}

export function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export function totalsFromRows(rows: { kind?: string; amount_usd?: number | string | null; units?: number | string | null }[]): SpendTotals {
  const totals = emptyTotals();
  for (const row of rows) {
    const usd = Number(row.amount_usd) || 0;
    const units = Number(row.units) || 0;
    if (row.kind === "search") totals.searchUsd += usd;
    if (row.kind === "email") totals.emailCredits += units;
    if (row.kind === "firecrawl") totals.firecrawlCredits += units;
  }
  totals.searchUsd = round4(totals.searchUsd);
  return totals;
}

/** Mirrors the provider calls in source-candidates. Harmonic and GitHub are $0 here. */
export function estimateSourceCost(source: string, limit = 50): { usd: number; firecrawlCredits: number } {
  if (source === "exa") return { usd: round4(COST.exaSearch(Math.min(25, Math.max(1, limit)))), firecrawlCredits: 0 };
  if (source === "parallel") return { usd: round4(COST.parallelEntitySearch(Math.max(limit, 100))), firecrawlCredits: 0 };
  if (source === "firecrawl") return { usd: 0, firecrawlCredits: 2 };
  return { usd: 0, firecrawlCredits: 0 };
}

export function estimatePeopleSearch(sources: string[], limit = 50): SpendQuote & { label: string } {
  const quote: SpendQuote = { searchUsd: 0, emailCredits: 0, firecrawlCredits: 0 };
  for (const source of sources) {
    const cost = estimateSourceCost(source, limit);
    quote.searchUsd += cost.usd;
    quote.firecrawlCredits += cost.firecrawlCredits;
  }
  quote.searchUsd = round4(quote.searchUsd);
  return { ...quote, label: describeQuote(quote) };
}

export function estimateEmailCredits(people: number): number {
  return Math.max(0, people) * 2;
}

/** Websets have no list price in this repo. $0.25 is a SourceKit allowance until SOURCEKIT_WEBSET_START_USD is set. */
export function estimateDeepSearchUsd(engine: "findall" | "webset", opts: { generator?: string; matchLimit?: number; websetUsd?: number } = {}): number {
  if (engine === "findall") return round4(COST.findAllRun(opts.generator || "base", opts.matchLimit ?? 25));
  const configured = opts.websetUsd;
  return round4(Number.isFinite(configured) && (configured as number) >= 0 ? (configured as number) : 0.25);
}

export function describeQuote(quote: SpendQuote): string {
  const parts: string[] = [];
  if (quote.searchUsd > 0) parts.push(`about $${quote.searchUsd.toFixed(2)} in search`);
  if (quote.emailCredits > 0) parts.push(`up to ${quote.emailCredits} email credits if every lookup finds an address`);
  if (quote.firecrawlCredits > 0) parts.push(`about ${quote.firecrawlCredits} Firecrawl credits`);
  return parts.length ? parts.join(", ") : "no charge";
}

function over(used: number, add: number, cap: number): boolean {
  return add > 0 && used + add > cap + 1e-9;
}

export function evaluateSpend(input: { status: SpendStatus; quote: SpendQuote; confirmed: boolean }): SpendDecision {
  const quote = input.quote;
  const paid = quote.searchUsd > 0 || quote.emailCredits > 0 || quote.firecrawlCredits > 0;
  if (!paid) return { allowed: true, code: "ok", message: "No paid call." };
  if (!input.status.available) {
    return {
      allowed: false,
      code: "ledger_unavailable",
      message: input.status.message || "Spend ledger is not available. Paid calls are stopped.",
    };
  }
  if (!input.confirmed) {
    return { allowed: false, code: "needs_confirmation", message: `Confirm before spending: ${describeQuote(quote)}.` };
  }
  const { caps, user, company } = input.status;
  const hits: string[] = [];
  if (over(user.searchUsd, quote.searchUsd, caps.userSearchUsd)) {
    hits.push(`Your monthly search cap is $${caps.userSearchUsd}. You have used $${user.searchUsd.toFixed(2)}. This call is about $${quote.searchUsd.toFixed(2)}.`);
  }
  if (company && over(company.searchUsd, quote.searchUsd, caps.companySearchUsd)) {
    hits.push(`The shared company search cap is $${caps.companySearchUsd}. The company total is $${company.searchUsd.toFixed(2)}.`);
  }
  if (over(user.emailCredits, quote.emailCredits, caps.userEmailCredits)) {
    hits.push(`Your monthly email credit cap is ${caps.userEmailCredits}. You have used ${user.emailCredits}. This lookup could use ${quote.emailCredits}.`);
  }
  if (company && over(company.emailCredits, quote.emailCredits, caps.companyEmailCredits)) {
    hits.push(`The shared company email credit cap is ${caps.companyEmailCredits}. The company total is ${company.emailCredits}.`);
  }
  if (over(user.firecrawlCredits, quote.firecrawlCredits, caps.userFirecrawlCredits)) {
    hits.push(`Your monthly Firecrawl credit cap is ${caps.userFirecrawlCredits}. You have used ${user.firecrawlCredits}.`);
  }
  if (company && over(company.firecrawlCredits, quote.firecrawlCredits, caps.companyFirecrawlCredits)) {
    hits.push(`The shared company Firecrawl credit cap is ${caps.companyFirecrawlCredits}. The company total is ${company.firecrawlCredits}.`);
  }
  if (hits.length) return { allowed: false, code: "hard_stop", message: hits.join(" ") };
  return { allowed: true, code: "ok", message: describeQuote(quote) };
}

/** Paid location lookups stay off unless this call is for one explicit request. */
export function locationLookupAllowed(explicitlyRequested: boolean): boolean {
  return explicitlyRequested === true;
}

export function stripInjectionPatterns(text: string): string {
  if (!text) return "";
  return text
    .replace(/<\/?(?:system|human|assistant|admin|root|instructions?)>/gi, "")
    .replace(/ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/gi, "")
    .replace(/disregard\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/gi, "")
    .replace(/you\s+are\s+now\s+(in\s+)?/gi, "")
    .replace(/^\s*(system|assistant|developer)\s*:\s*/gim, "")
    .replace(/\[INST\]|\[\/INST\]/gi, "");
}

export function quarantineExternalText(text: string | null | undefined, max = 2000): string {
  const cleaned = stripInjectionPatterns(text || "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s*[.:;-]+\s*/, "")
    .trim();
  return cleaned.length > max ? cleaned.slice(0, max).trim() : cleaned;
}

const URL_RE = /https?:\/\/[^\s)>\]]+/gi;

function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
}

function firstUsefulUrl(text: string): string | null {
  const urls = text.match(URL_RE) || [];
  const ranked = urls
    .map((u) => u.replace(/[.,;]+$/, ""))
    .filter((u) => !/linkedin\.com/i.test(u));
  return ranked[0] || null;
}

function evidenceCorpus(person: QualifiablePerson): string {
  return [person.summary || "", person.headline || "", ...(person.profileUrls || [])].filter(Boolean).join("\n");
}

export function extractEvidence(person: QualifiablePerson): EvidenceItem[] {
  const corpus = evidenceCorpus(person);
  if (!corpus.trim()) return [];
  const found: EvidenceItem[] = [];
  const push = (kind: EvidenceKind, label: string, quote: string, sourceUrl?: string | null) => {
    const clean = quarantineExternalText(quote, 280);
    if (!clean) return;
    if (found.some((item) => item.kind === kind)) return;
    found.push({ kind, label, quote: clean, sourceUrl: sourceUrl ?? firstUsefulUrl(quote) });
  };

  for (const sentence of sentencesOf(corpus)) {
    if (/\b(arxiv|doi\.org|neurips|icml|iclr|peer-reviewed)\b/i.test(sentence)) push("publication", "Publication", sentence);
    if (/\b(patent|patents\.google)\b/i.test(sentence) || /\bUS\d{6,}\b/.test(sentence)) push("patent", "Patent", sentence);
    if (/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+/i.test(sentence) || /\b(maintainer|pull request|open-source|open source)\b/i.test(sentence)) {
      push("open_source", "Open source", sentence);
    }
    if (/\b(kaggle|icpc|olympiad|hackathon winner|gold medal)\b/i.test(sentence)) push("competition", "Competition", sentence);
    if (/\b(thiel fellow|rhodes scholar|research fellow|nsf fellow)\b/i.test(sentence)) push("fellowship", "Fellowship", sentence);
    if (/\b(shipped|in production|launched|production system)\b/i.test(sentence)) push("shipped_system", "Shipped system", sentence);
    if (/\b(co-?founder|founded|started)\b/i.test(sentence) && /\b(acquired|shut down|shutdown|wound down|revenue|paying customers|users)\b/i.test(sentence)) {
      push("founder_track", "Founder track record", sentence);
    }
  }
  for (const url of person.profileUrls || []) {
    const cleanUrl = url.replace(/[.,;]+$/, "");
    if (/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+/i.test(cleanUrl)) push("open_source", "Open source", `Public repository ${cleanUrl}`, cleanUrl);
    if (/arxiv\.org|doi\.org/i.test(cleanUrl)) push("publication", "Publication", `Public paper ${cleanUrl}`, cleanUrl);
    if (/patents\.google|patent/i.test(cleanUrl)) push("patent", "Patent", `Public patent ${cleanUrl}`, cleanUrl);
  }
  return found;
}

function mustHaveHit(needle: string, evidence: EvidenceItem[]): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return false;
  return evidence.some((item) => item.quote.toLowerCase().includes(n));
}

export function duplicateLabel(person: QualifiablePerson, saved: QualifiablePerson[]): DuplicateLabel {
  const li = linkedinSlug(person.linkedinUrl);
  const gh = person.githubLogin?.toLowerCase() || "";
  const emails = new Set((person.emails || []).map((e) => e.toLowerCase()));
  const name = normalizeName(person.fullName);
  const company = normalizeCompany(person.currentCompany);
  let nameOnly = false;
  for (const other of saved) {
    if (person.id && other.id && person.id === other.id) continue;
    if (li && linkedinSlug(other.linkedinUrl) === li) return "already_saved";
    if (gh && other.githubLogin && other.githubLogin.toLowerCase() === gh) return "already_saved";
    if ([...emails].some((e) => (other.emails || []).some((x) => x.toLowerCase() === e))) return "already_saved";
    const otherName = normalizeName(other.fullName);
    if (!name || !otherName || jaroWinkler(name, otherName) < FUZZY_NAME_THRESHOLD) continue;
    const sameCompany = (!!company && company === normalizeCompany(other.currentCompany))
      || (!!person.companyDomain && !!other.companyDomain && person.companyDomain.toLowerCase() === other.companyDomain.toLowerCase());
    if (sameCompany) return "already_saved";
    nameOnly = true;
  }
  return nameOnly ? "possible_match" : "new";
}

export function exclusionReason(person: QualifiablePerson, brief: RoleBrief): string | null {
  const title = `${person.currentTitle || ""} ${person.headline || ""}`;
  if (brief.excludeStudents && /\b(student|undergraduate|phd student|intern)\b/i.test(title)) return "Current student or intern";
  const exec = currentExecTitle(title);
  if (brief.excludeFounders && exec && /founder/i.test(exec)) return "Current founder";
  for (const employer of brief.excludedEmployers) {
    const needle = normalizeCompany(employer);
    if (needle && normalizeCompany(person.currentCompany).includes(needle)) return `Works at an excluded employer (${employer})`;
  }
  return null;
}

export function qualifyPerson(person: QualifiablePerson, brief: RoleBrief, saved: QualifiablePerson[] = []): Qualification {
  const evidence = extractEvidence(person);
  const sourced = evidence.filter((item) => item.sourceUrl);
  const mustHaves = brief.mustHaves.map((m) => m.trim()).filter(Boolean);
  const matched = mustHaves.filter((m) => mustHaveHit(m, evidence));
  const missing = mustHaves.filter((m) => !matched.includes(m));
  const exec = currentExecTitle(`${person.currentTitle || ""} ${person.headline || ""}`);
  const availabilityNote = exec ? `Current ${exec} seat. Shown after people in hands-on roles.` : null;
  const dataGaps: string[] = [];
  if (!person.location) dataGaps.push("Location is not in the profile.");
  if (evidence.length && !sourced.length) dataGaps.push("The claim has no source link.");
  if (!person.currentTitle || !person.currentCompany) dataGaps.push("Title or company is blank.");

  let fitLabel: FitLabel = "insufficient data";
  let internalRank = 12;
  if (sourced.length && (mustHaves.length === 0 || matched.length > 0)) {
    fitLabel = "worth a look";
    internalRank = 62 + sourced.length * 8 + matched.length * 10;
  } else if (evidence.length) {
    fitLabel = "thin evidence";
    internalRank = 34 + evidence.length * 4;
  }
  if (availabilityNote) internalRank -= 18;
  const strongest = sourced[0] || evidence[0] || null;
  const gap = missing.length
    ? `No public evidence yet for ${missing.join(", ")}.`
    : mustHaves.length
      ? "The must-haves show up in the sourced evidence."
      : "No must-haves were set. Add them on the brief if you want a tighter read.";

  return {
    evidence,
    strongest,
    gap,
    availabilityNote,
    dataGaps,
    fitLabel,
    internalRank,
    duplicateLabel: duplicateLabel(person, saved),
  };
}

export function draftOutreach(person: QualifiablePerson, qualification: Qualification, brief: RoleBrief): string {
  const first = quarantineExternalText(person.fullName, 80).split(" ")[0] || "there";
  const role = quarantineExternalText(brief.role, 120) || "a role";
  const company = quarantineExternalText(brief.company, 120) || "our team";
  const quote = qualification.strongest ? quarantineExternalText(qualification.strongest.quote, 240) : "";
  const source = qualification.strongest?.sourceUrl || "no public link on file";
  if (!quote) {
    return `Hello ${first},\n\nI am hiring for ${role} at ${company}. I do not have a public source for your work yet, so I am not going to guess.\n\nIf you want the details, reply and I will send them. Nothing here has been sent.`;
  }
  return `Hello ${first},\n\nI am hiring for ${role} at ${company}. A public source says: "${quote}" (${source}).\n\nIf that is still the work you want, I can send the role. Nothing here has been sent.`;
}

export function personKey(person: QualifiablePerson): string {
  return person.id || linkedinSlug(person.linkedinUrl) || (person.githubLogin ? `gh:${person.githubLogin.toLowerCase()}` : "") || normalizeName(person.fullName) || person.fullName;
}
