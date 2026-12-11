import { personFromProvider, type ProviderHit, type SourcingPerson } from "@/lib/sourcing";
import { enrichEmails, sourceCandidates, startDeepSearch, type SourceKey } from "@/services/candidateSources";

export interface ConfirmedSearchInput {
  query: string;
  sources: SourceKey[];
  idempotencyKey: string;
  locations?: string[];
}

export async function runConfirmedSearch(input: ConfirmedSearchInput): Promise<{ people: SourcingPerson[]; costUsd: number }> {
  const res = await sourceCandidates({
    query: input.query,
    filters: input.locations?.length ? { locations: input.locations } : undefined,
    sources: input.sources,
    limit: 50,
    require_spend_cap: true,
    idempotency_key: input.idempotencyKey,
    read_known_pages: false,
  });
  return {
    people: res.candidates.map((row, index) => personFromProvider(row as ProviderHit, index)),
    costUsd: res.est_cost_usd,
  };
}

export async function runConfirmedEmailLookup(ids: string[], idempotencyKey: string) {
  return enrichEmails(ids, { idempotency_key: idempotencyKey, require_spend_cap: true });
}

export async function runConfirmedDeepSearch(input: { role: string; company?: string; location?: string; idempotencyKey: string }) {
  return startDeepSearch({
    role: input.role,
    company: input.company,
    location: input.location,
    require_spend_cap: true,
    idempotency_key: input.idempotencyKey,
  });
}

interface WorkspaceRow {
  id: string;
  full_name: string;
  headline?: string | null;
  current_title?: string | null;
  current_company?: string | null;
  location?: string | null;
  linkedin_url?: string | null;
  github_login?: string | null;
  emails?: string[] | null;
  summary?: string | null;
  profile_urls?: string[] | null;
}

type WorkspaceQuery = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        order: (column: string, options: { ascending: boolean }) => {
          limit: (count: number) => Promise<{ data: WorkspaceRow[] | null; error: { message: string } | null }>;
        };
      };
    };
  };
  auth: { getSession: () => Promise<{ data: { session: { user: { id: string } } | null } }> };
};

/** People already saved for the signed-in user. Row level security also restricts the read. */
export async function loadWorkspacePeople(): Promise<SourcingPerson[]> {
  const { supabase } = await import("@/integrations/supabase/client");
  const client = supabase as unknown as WorkspaceQuery;
  const { data: { session } } = await client.auth.getSession();
  if (!session?.user?.id) return [];
  const { data, error } = await client
    .from("sourced_candidates")
    .select("id, full_name, headline, current_title, current_company, location, linkedin_url, github_login, emails, summary, profile_urls")
    .eq("user_id", session.user.id)
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error || !data) return [];
  return data.map((row, index) => personFromProvider(row, index));
}
