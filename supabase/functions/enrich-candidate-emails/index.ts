import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { getCorsHeaders } from "../_shared/cors.ts";
import { requireAuth, authErrorResponse } from "../_shared/auth.ts";
import { airscaleFindEmail } from "../_shared/providers/clients.ts";
import { buildAirscaleEmailInput } from "../_shared/providers/requests.ts";
import { AIRSCALE_MAX_BATCH, isAirscaleEnabled } from "../_shared/providers/flags.ts";
import { checkPilotAccess } from "../_shared/pilot.ts";
import { classifyEmail, personalEmailOrNull } from "../_shared/sourcing/email.ts";
import { reserveSpend } from "../_shared/sourcing/guard.ts";
import { quoteError, quotePersonalEmail } from "../_shared/sourcing/spend.ts";

/**
 * Shortlist-only personal email enrichment via Airscale.
 * Body: { candidate_ids: string[], idempotency_key?: string, require_spend_cap?: boolean }
 * Work addresses are withheld and are not stored or returned. There is no work-email fallback.
 * Off unless AIRSCALE_API_KEY is set. Consumes one pilot "enrich" unit only after the spend reserve succeeds.
 */
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCorsHeaders(req) });
  const headers = { ...getCorsHeaders(req), "Content-Type": "application/json" };
  const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  try {
    const getEnv = (n: string) => Deno.env.get(n);
    if (!isAirscaleEnabled(getEnv)) return reply({ error: "Email enrichment is not configured (AIRSCALE_API_KEY unset)" }, 422);
    const { user } = await requireAuth(req);
    const body = await req.json().catch(() => ({}));
    const ids: string[] = Array.isArray(body.candidate_ids) ? body.candidate_ids.filter((x: unknown) => typeof x === "string") : [];
    if (!ids.length) return reply({ error: "candidate_ids required" }, 400);
    if (ids.length > AIRSCALE_MAX_BATCH) return reply({ error: `At most ${AIRSCALE_MAX_BATCH} candidates per call (shortlist only)` }, 400);

    const supabase = createClient(getEnv("SUPABASE_URL")!, getEnv("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: rows, error } = await supabase.from("sourced_candidates").select("*").eq("user_id", user.id).in("id", ids);
    if (error) throw new Error(error.message);

    const needsLookup = (rows || []).filter((row) => !personalEmailOrNull((row.emails || [])[0])).length;
    if (needsLookup) {
      const quoted = quotePersonalEmail(needsLookup);
      if (quoteError(quoted)) return reply({ error: quoted.error }, 400);
      const idempotencyKey = typeof body.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key.trim().slice(0, 80)
        : crypto.randomUUID();
      const reserved = await reserveSpend((args) => supabase.rpc("sourcing_reserve_spend", args), {
        userId: user.id,
        email: user.email,
        parts: quoted.parts,
        idempotencyKey,
        requireCap: body.require_spend_cap === true,
      });
      if (!reserved.ok) return reply(reserved.body, reserved.status);
      const pilot = await checkPilotAccess(user.id, "enrich");
      if (!pilot.allowed) throw { status: pilot.status, body: pilot.body };
    }

    const apiKey = getEnv("AIRSCALE_API_KEY")!;
    let found = 0;
    const lookup = async (r: any): Promise<{ id: string; status: string; email?: string | null }> => {
      const existing = personalEmailOrNull((r.emails || [])[0]);
      if (existing) return { id: r.id, status: "already_has_email", email: existing };
      if ((r.emails || []).length && classifyEmail((r.emails || [])[0]) === "work") {
        await supabase.from("sourced_candidates").update({
          emails: [], email_status: "work_email_withheld", email_checked_at: new Date().toISOString(),
        }).eq("id", r.id).eq("user_id", user.id);
      }
      const input = buildAirscaleEmailInput({ fullName: r.full_name, linkedinUrl: r.linkedin_url, companyDomain: r.company_domain, currentCompany: r.current_company });
      if (!input) return { id: r.id, status: "insufficient_input" };
      try {
        const res = await airscaleFindEmail(apiKey, input);
        const now = new Date().toISOString();
        const personal = personalEmailOrNull(res.email);
        if (res.status === "success" && res.email && !personal) {
          await supabase.from("sourced_candidates").update({ email_status: "work_email_withheld", email_checked_at: now }).eq("id", r.id).eq("user_id", user.id);
          return { id: r.id, status: "work_email_withheld" };
        }
        if (personal) {
          found++;
          await Promise.all([
            supabase.from("sourced_candidates").update({
              emails: [personal], email_provider: "airscale", email_status: "personal", email_checked_at: now, updated_at: now,
            }).eq("id", r.id).eq("user_id", user.id),
            supabase.from("candidate_source_hits").insert({ candidate_id: r.id, user_id: user.id, provider: "airscale", snippet: "personal" }),
          ]);
          return { id: r.id, status: "success", email: personal };
        }
        await supabase.from("sourced_candidates").update({ email_status: res.status, email_checked_at: now }).eq("id", r.id).eq("user_id", user.id);
        return { id: r.id, status: res.status };
      } catch (e) {
        console.error("airscale error:", e instanceof Error ? e.message : e);
        return { id: r.id, status: "error" };
      }
    };
    const list = rows || [];
    const results: { id: string; status: string; email?: string | null }[] = new Array(list.length);
    const CONCURRENCY = 8;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, async () => {
      while (next < list.length) { const i = next++; results[i] = await lookup(list[i]); }
    }));
    return reply({ results, found, est_credits: found * 2 });
  } catch (e) {
    const authResp = authErrorResponse(e, getCorsHeaders(req));
    if (authResp) return authResp;
    console.error("enrich-candidate-emails error:", e);
    return reply({ error: e instanceof Error ? e.message : "enrichment failed" }, 500);
  }
});
