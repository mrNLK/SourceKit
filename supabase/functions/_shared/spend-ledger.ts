// Monthly spend reads and writes. The service role is the only writer.
// Callers pass a Supabase client so this file stays free of a Deno import.
import {
  capsFromEnv,
  companyKeyFromEmail,
  emptyTotals,
  monthStartIso,
  totalsFromRows,
  type SpendStatus,
} from "./sourcing-policy.ts";

interface LedgerRow {
  kind?: string;
  amount_usd?: number | string | null;
  units?: number | string | null;
}

type QueryResult = { data: LedgerRow[] | null; error: { message?: string } | null };

export interface SpendClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        gte: (column: string, value: string) => Promise<QueryResult>;
      };
    };
    insert: (row: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>;
  };
}

export async function readSpendStatus(
  supabase: SpendClient,
  userId: string,
  email: string | undefined,
  getEnv: (name: string) => string | undefined,
  now = new Date(),
): Promise<SpendStatus> {
  const companyKey = companyKeyFromEmail(email);
  const caps = capsFromEnv(getEnv);
  const start = monthStartIso(now);
  const blocked = (message: string): SpendStatus => ({
    available: false,
    message,
    companyKey,
    user: emptyTotals(),
    company: null,
    caps,
  });

  const userResult = await supabase.from("provider_spend_ledger").select("kind, amount_usd, units").eq("user_id", userId).gte("created_at", start);
  if (userResult.error) return blocked("Spend ledger is not available. Paid calls are stopped until it is.");

  let company: SpendStatus["company"] = null;
  if (companyKey) {
    const companyResult = await supabase.from("provider_spend_ledger").select("kind, amount_usd, units").eq("company_key", companyKey).gte("created_at", start);
    if (companyResult.error) return blocked("Spend ledger is not available. Paid calls are stopped until it is.");
    company = totalsFromRows(companyResult.data || []);
  }

  return {
    available: true,
    companyKey,
    user: totalsFromRows(userResult.data || []),
    company,
    caps,
  };
}

export async function recordSpend(supabase: SpendClient, row: Record<string, unknown>): Promise<{ ok: boolean; message?: string }> {
  const { error } = await supabase.from("provider_spend_ledger").insert(row);
  if (error) return { ok: false, message: error.message || "Could not record spend." };
  return { ok: true };
}
