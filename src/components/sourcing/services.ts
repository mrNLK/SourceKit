import { DEFAULT_CAPS, emptyTotals, type SpendStatus } from "@/lib/sourcing-policy";
import type { SourceCandidatesResponse, SourceKey, SourcedCandidate } from "@/services/candidateSources";

export interface SourcingSearchInput {
  query: string;
  filters: { titles?: string[]; locations?: string[]; skills?: string[]; companies?: string[] };
  sources: SourceKey[];
  limit: number;
}

export interface SourcingServices {
  search: (input: SourcingSearchInput) => Promise<SourceCandidatesResponse>;
  enrich: (ids: string[]) => Promise<{ results: { id: string; status: string; email?: string | null }[]; found: number; est_credits: number }>;
  loadSaved: () => Promise<SourcedCandidate[]>;
  loadSpend: () => Promise<SpendStatus>;
}

const unavailableSpend = (message: string): SpendStatus => ({
  available: false,
  message,
  companyKey: "",
  user: emptyTotals(),
  company: null,
  caps: DEFAULT_CAPS,
});

export const liveServices: SourcingServices = {
  search: async (input) => {
    const { sourceCandidates } = await import("@/services/candidateSources");
    return sourceCandidates(input);
  },
  enrich: async (ids) => {
    const { enrichEmails } = await import("@/services/candidateSources");
    return enrichEmails(ids);
  },
  loadSaved: async () => {
    const { listSavedCandidates } = await import("@/services/candidateSources");
    return listSavedCandidates();
  },
  loadSpend: async () => {
    try {
      const { getSpendStatus } = await import("@/services/candidateSources");
      return (await getSpendStatus()) ?? unavailableSpend("Spend status did not load. Paid calls stay off until it does.");
    } catch (error) {
      return unavailableSpend(error instanceof Error ? error.message : "Spend status did not load.");
    }
  },
};
