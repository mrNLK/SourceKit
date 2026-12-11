import { spendScope } from "./email.ts";
import type { SpendPart } from "./spend.ts";

export interface RpcError {
  code?: string;
  message?: string;
}

export interface RpcResult {
  data: unknown;
  error: RpcError | null;
}

export interface ReserveInput {
  userId: string;
  email?: string | null;
  parts: SpendPart[];
  idempotencyKey: string;
  requireCap: boolean;
}

export interface ReserveDecision {
  ok: boolean;
  legacy: boolean;
  status: number;
  body: Record<string, unknown>;
}

export function isMissingSpendFunction(error: RpcError | null): boolean {
  if (!error) return false;
  const code = (error.code || "").toUpperCase();
  const message = (error.message || "").toLowerCase();
  return code === "PGRST202" || message.includes("sourcing_reserve_spend") || message.includes("could not find the function");
}

const MESSAGES: Record<string, string> = {
  company_cap: "Company spend cap reached for this provider. No provider was called.",
  user_cap: "Your spend cap for this provider is reached. No provider was called.",
  confirmation_used: "This confirmation was already used. Review the last result before a new paid call.",
  refused_action: "That action is not allowed. No provider was called.",
  invalid: "Spend check rejected the request. No provider was called.",
};

function statusFor(error: string): number {
  if (error === "company_cap" || error === "user_cap") return 402;
  if (error === "confirmation_used") return 409;
  return 400;
}

/**
 * Reserve the estimate before a paid provider call.
 * The database function is the hard stop. If it is not installed yet, a caller that
 * sets requireCap is refused. Older callers keep the existing daily caps.
 */
export async function reserveSpend(
  rpc: (args: Record<string, unknown>) => Promise<RpcResult>,
  input: ReserveInput,
): Promise<ReserveDecision> {
  if (!input.parts.length) {
    return { ok: true, legacy: false, status: 200, body: { allowed: true, skipped: true } };
  }
  const scope = spendScope(input.email, input.userId);
  const result = await rpc({
    p_user_id: input.userId,
    p_spend_scope: scope,
    p_idempotency_key: input.idempotencyKey,
    p_parts: input.parts,
  });
  if (result.error) {
    if (isMissingSpendFunction(result.error)) {
      if (input.requireCap) {
        return {
          ok: false,
          legacy: true,
          status: 503,
          body: {
            error: "spend_cap_unavailable",
            message: "Spend caps are not available yet. No provider was called.",
          },
        };
      }
      return { ok: true, legacy: true, status: 200, body: { allowed: true, legacy: true } };
    }
    return {
      ok: false,
      legacy: false,
      status: 503,
      body: { error: "spend_check_failed", message: "Spend check failed. No provider was called." },
    };
  }
  const data = (result.data ?? {}) as { allowed?: boolean; error?: string; provider?: string; used?: number; limit?: number };
  if (data.allowed === true) {
    return { ok: true, legacy: false, status: 200, body: data as Record<string, unknown> };
  }
  const code = data.error || "invalid";
  return {
    ok: false,
    legacy: false,
    status: statusFor(code),
    body: {
      error: code,
      provider: data.provider,
      used: data.used,
      limit: data.limit ?? 200,
      message: MESSAGES[code] || MESSAGES.invalid,
    },
  };
}
