export const PROVIDER_MONTHLY_CAP_USD = 200;
export const MAX_EMAIL_BATCH = 25;
export const MAX_LOCATION_LOOKUPS = 8;
export const MAX_SEARCH_BATCH = 50;

export const EXA_PEOPLE_SEARCH_USD = 0.05;
export const PARALLEL_ENTITY_USD = 0.005;
export const EXA_AGENT_MEDIUM_USD = 0.1;
export const EXA_AGENT_HIGH_USD = 0.5;
export const PERSONAL_EMAIL_USD = 0.03;
export const ROLE_CHECK_USD = 0.007;
export const CAREER_HISTORY_USD = 0.01;
export const LOCATION_LOOKUP_USD = 0.01;
export const WEBSET_SEARCH_USD = 0.1;

export const REFUSED_ACTIONS = new Set([
  "location_sweep",
  "bulk_location",
  "locate_resume_people",
  "work_email",
]);

export const DEEP_SEARCH_NOTE = "A deep search is a separate paid list, about $0.10 to $1.00 for a small batch. Larger lists cost more. The monthly cap still applies. It does not run until you confirm, and it is not retried on its own.";

export type SpendProvider = "exa" | "parallel" | "airscale" | "harmonic" | "firecrawl" | "github" | "anthropic";

export type SpendAction =
  | "people_search"
  | "entity_search"
  | "findall"
  | "agent_search"
  | "personal_email"
  | "career_history"
  | "role_check"
  | "evidence_read"
  | "location_lookup"
  | "location_sweep"
  | "bulk_location"
  | "locate_resume_people"
  | "work_email";

export interface SpendPart {
  provider: SpendProvider;
  action: SpendAction;
  amountUsd: number;
  count: number;
}

export interface SpendQuote {
  parts: SpendPart[];
  totalUsd: number;
  summary: string;
}

export interface LedgerEntry {
  provider: string;
  amountUsd: number;
  userId: string;
  spendScope: string;
  at: string;
}

export function roundUsd(amount: number): number {
  return Math.round(amount * 10000) / 10000;
}

export function formatUsd(amount: number): string {
  const trimmed = roundUsd(amount).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  return trimmed === "0" ? "$0" : `$${trimmed}`;
}

const PROVIDER_NAMES: Record<SpendProvider, string> = {
  exa: "Exa",
  parallel: "Parallel",
  airscale: "Airscale",
  harmonic: "Harmonic",
  firecrawl: "Firecrawl",
  github: "GitHub",
  anthropic: "Anthropic",
};

function quote(parts: SpendPart[], emptySummary: string): SpendQuote {
  const totalUsd = roundUsd(parts.reduce((sum, part) => sum + part.amountUsd, 0));
  const summary = parts.length
    ? parts.map((part) => `${PROVIDER_NAMES[part.provider]} ${part.action.replace(/_/g, " ")}`).join(", ")
    : emptySummary;
  return { parts, totalUsd, summary };
}

/** Exa people search is the default paid discovery call. Parallel is a separate, smaller pass. */
export function quotePeopleSearch(sources: string[]): SpendQuote {
  const parts: SpendPart[] = [];
  if (sources.includes("exa")) {
    parts.push({ provider: "exa", action: "people_search", amountUsd: EXA_PEOPLE_SEARCH_USD, count: 1 });
  }
  if (sources.includes("parallel")) {
    parts.push({ provider: "parallel", action: "entity_search", amountUsd: PARALLEL_ENTITY_USD, count: 1 });
  }
  return quote(parts, "No paid provider in this search.");
}

export function quotePersonalEmail(count: number): SpendQuote | { error: string } {
  if (!Number.isInteger(count) || count < 1 || count > MAX_EMAIL_BATCH) {
    return { error: `Personal email lookup accepts 1 to ${MAX_EMAIL_BATCH} shortlisted people.` };
  }
  return quote([{
    provider: "airscale",
    action: "personal_email",
    amountUsd: roundUsd(count * PERSONAL_EMAIL_USD),
    count,
  }], "");
}

export function quoteLocationLookup(count: number): SpendQuote | { error: string } {
  if (!Number.isInteger(count) || count < 1) {
    return { error: "Location lookup needs a person count." };
  }
  if (count > MAX_LOCATION_LOOKUPS) {
    return { error: `Location lookup is limited to ${MAX_LOCATION_LOOKUPS} people and never runs on its own.` };
  }
  return quote([{
    provider: "exa",
    action: "location_lookup",
    amountUsd: roundUsd(count * LOCATION_LOOKUP_USD),
    count,
  }], "");
}

/** Published FindAll-style estimate. Preview is $0.10. Base, core, and pro grow with the list size. */
export function findAllEstimate(generator: string, matches: number): number {
  const safeMatches = Math.max(0, matches);
  if (generator === "preview") return 0.1;
  const perMatch = generator === "pro" ? 0.15 : generator === "core" ? 0.08 : 0.03;
  return roundUsd(0.25 + safeMatches * perMatch);
}

export function quoteDeepSearch(engine: "findall" | "webset", generator: string, matches: number): SpendQuote {
  if (engine === "webset") {
    return quote([{ provider: "exa", action: "agent_search", amountUsd: WEBSET_SEARCH_USD, count: 1 }], "");
  }
  return quote([{
    provider: "parallel",
    action: "findall",
    amountUsd: findAllEstimate(generator, matches),
    count: Math.max(1, matches),
  }], "");
}

export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export interface CapDecision {
  allowed: boolean;
  reason?: "company_cap" | "user_cap" | "refused_action" | "invalid";
  provider?: string;
  message: string;
  usedUsd?: number;
  limitUsd: number;
}

function invalid(message: string): CapDecision {
  return { allowed: false, reason: "invalid", message, limitUsd: PROVIDER_MONTHLY_CAP_USD };
}

export function evaluateCap(input: {
  entries: LedgerEntry[];
  spendScope: string;
  userId: string;
  parts: SpendPart[];
  now?: Date;
}): CapDecision {
  const now = input.now ?? new Date();
  const month = monthKey(now);
  if (!input.parts.length) return invalid("Nothing to reserve.");
  for (const part of input.parts) {
    if (REFUSED_ACTIONS.has(part.action)) {
      return {
        allowed: false,
        reason: "refused_action",
        provider: part.provider,
        message: "That action is not allowed. No provider was called.",
        limitUsd: PROVIDER_MONTHLY_CAP_USD,
      };
    }
    if (!(part.amountUsd > 0) || part.amountUsd > PROVIDER_MONTHLY_CAP_USD || !Number.isFinite(part.amountUsd)) {
      return invalid("Spend amount is outside the allowed range.");
    }
    if (part.action === "location_lookup" && part.count > MAX_LOCATION_LOOKUPS) {
      return {
        allowed: false,
        reason: "refused_action",
        provider: part.provider,
        message: `Location lookup is limited to ${MAX_LOCATION_LOOKUPS} people. No provider was called.`,
        limitUsd: PROVIDER_MONTHLY_CAP_USD,
      };
    }
    if (part.action === "personal_email" && part.count > MAX_EMAIL_BATCH) {
      return invalid(`Personal email lookup accepts at most ${MAX_EMAIL_BATCH} people.`);
    }
    if (part.action === "people_search" && part.count > MAX_SEARCH_BATCH) {
      return invalid(`A people search asks for at most ${MAX_SEARCH_BATCH} people.`);
    }
    const inMonth = input.entries.filter((entry) => entry.provider === part.provider && monthKey(new Date(entry.at)) === month);
    const companyUsed = roundUsd(inMonth.filter((entry) => entry.spendScope === input.spendScope).reduce((sum, entry) => sum + entry.amountUsd, 0));
    const userUsed = roundUsd(inMonth.filter((entry) => entry.userId === input.userId).reduce((sum, entry) => sum + entry.amountUsd, 0));
    if (companyUsed + part.amountUsd > PROVIDER_MONTHLY_CAP_USD + 1e-9) {
      return {
        allowed: false,
        reason: "company_cap",
        provider: part.provider,
        usedUsd: companyUsed,
        limitUsd: PROVIDER_MONTHLY_CAP_USD,
        message: `Company spend cap reached for ${part.provider} (${formatUsd(companyUsed)} of ${formatUsd(PROVIDER_MONTHLY_CAP_USD)} this month). No provider was called.`,
      };
    }
    if (userUsed + part.amountUsd > PROVIDER_MONTHLY_CAP_USD + 1e-9) {
      return {
        allowed: false,
        reason: "user_cap",
        provider: part.provider,
        usedUsd: userUsed,
        limitUsd: PROVIDER_MONTHLY_CAP_USD,
        message: `Your spend cap for ${part.provider} is reached (${formatUsd(userUsed)} of ${formatUsd(PROVIDER_MONTHLY_CAP_USD)} this month). No provider was called.`,
      };
    }
  }
  return { allowed: true, message: "Within the monthly cap.", limitUsd: PROVIDER_MONTHLY_CAP_USD };
}

export function quoteError(value: SpendQuote | { error: string }): value is { error: string } {
  return "error" in value;
}
