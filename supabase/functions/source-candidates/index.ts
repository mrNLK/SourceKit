/* eslint-disable @typescript-eslint/no-explicit-any -- mixed row shapes */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { getCorsHeaders } from "../_shared/cors.ts";
import { githubFetch } from "../_shared/github.ts";
import { classifyPerson } from "../_shared/talent-flags.ts";
import { chooseSummary } from "../_shared/providers/bio.ts";
import { requireAuth, authErrorResponse } from "../_shared/auth.ts";
import { checkPilotAccess } from "../_shared/pilot.ts";
import { reserveSpend } from "../_shared/sourcing/guard.ts";
import { quotePeopleSearch } from "../_shared/sourcing/spend.ts";
import { sanitizeUntrusted } from "../_shared/sourcing/injection.ts";
import {
  exaPeopleSearch, githubContributorSearch, githubHandleByNameCompany, harmonicCompanyFirstPeople, harmonicPeopleByName, harmonicPersonByLinkedin,
  parallelEntitySearchPeople, type HarmonicConfig,
} from "../_shared/providers/clients.ts";
import {
  buildGithubRepoQueries, buildHarmonicCompanyQueries, buildPeopleQuery, extractSearchTerms, hasFilters, harmonicEmployeeGroup, sanitizeFilters,
} from "../_shared/providers/requests.ts";
import { clamp, exaMaxResults, harmonicBaseUrl, isHarmonicEnabled, isParallelPeopleEnabled } from "../_shared/providers/flags.ts";
import { COST } from "../_shared/providers/persist.ts";
import { persistCandidates } from "../_shared/providers/store.ts";
import type { UnifiedCandidate } from "../_shared/providers/candidate.ts";
import { evidenceBoost, firecrawlScrapeEvidence, isFirecrawlEnabled, isPersonalSiteUrl, FIRECRAWL_LIMITS } from "../_shared/providers/firecrawl.ts";

/**
 * source-candidates: one query -> fan out to all enabled people sources -> normalize -> dedup -> persist.
 *
 * Body: { query: string, filters?: { titles, seniorities, locations, skills, company_domains, companies, keywords },
 *         sources?: ("exa"|"parallel"|"harmonic"|"github")[], limit?: number, persist?: boolean,
 *         person_name?: string (Harmonic typeahead PERSON lookup), harmonic_enrich?: boolean }
 * Consumes one pilot "search" unit per call (same as other search functions).
 */
type SourceName = "exa" | "parallel" | "harmonic" | "github" | "firecrawl";
const HARMONIC_ENRICH_TOP = 10;
const GITHUB_FLAG_LOOKUPS = 25;
const GITHUB_NAME_LOOKUPS = 10; // free name+company -> GitHub handle lookups for top Exa results // free GitHub /users lookups for follower counts (hidden gem / ungettable)

/** Attach hidden_gem / ungettable flags (and GitHub follower counts) and drop bot accounts. */
async function addTalentFlags(rows: any[]): Promise<any[]> {
  const login = (c: any) => c.github_login ?? c.githubLogin ?? null;
  const logins = [...new Set(rows.map(login).filter(Boolean))].slice(0, GITHUB_FLAG_LOOKUPS) as string[];
  const gh = new Map<string, any>();
  await Promise.allSettled(logins.map(async (l) => {
    const u = await withTimeout(githubFetch(`https://api.github.com/users/${encodeURIComponent(l)}`), POST_STEP_TIMEOUT_MS, "github user lookup timed out");
    if (u?.login) gh.set(l.toLowerCase(), u);
  }));
  return rows.map((c) => {
    const l = login(c);
    const u = l ? gh.get(String(l).toLowerCase()) : undefined;
    const f = classifyPerson({
      currentTitle: c.current_title ?? c.currentTitle, headline: c.headline, githubLogin: l,
      githubFollowers: u?.followers ?? null, githubPublicRepos: u?.public_repos ?? null, githubType: u?.type ?? null,
      sourcingScore: c.sourcing_score,
    });
    const providers: string[] = Array.isArray(c.providers) ? c.providers : Array.isArray(c.sources) ? c.sources.map((h: any) => h?.provider).filter(Boolean) : [];
    const summary = u ? chooseSummary(c.summary, u.bio, providers) : c.summary;
    return { ...c, summary, gh_type: u?.type ?? null, blog_url: u?.blog || null, github_followers: u?.followers ?? null, is_bot: f.isBot, hidden_gem: f.hiddenGem, ungettable: f.ungettable, ungettable_reason: f.ungettableReason };
  }).filter((c) => !c.is_bot && c.gh_type !== "Organization"); // orgs (e.g. README owners) are not people
}

/** Per-source wall-clock budget: a slow provider becomes a per-source error instead of hanging the search. */
const SOURCE_TIMEOUT_MS = 30_000;
/** Budget for each optional post-processing call (enrich, GitHub handle lookup, site scrape). */
const POST_STEP_TIMEOUT_MS = 8_000;

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: getCorsHeaders(req) });
  const headers = { ...getCorsHeaders(req), "Content-Type": "application/json" };
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });

  try {
    // Lightweight capability probe (no usage charge): which sources are enabled server-side.
    const probe = await req.clone().json().catch(() => ({}));
    if (probe && probe.probe === true) {
      await requireAuth(req);
      const ge = (n: string) => Deno.env.get(n);
      return new Response(JSON.stringify({ enabled: {
        exa: !!ge("EXA_API_KEY"),
        parallel: isParallelPeopleEnabled(ge) && !!ge("PARALLEL_API_KEY"),
        harmonic: isHarmonicEnabled(ge),
        github: true,
        firecrawl: isFirecrawlEnabled(ge),
      } }), { headers });
    }
    const { user } = await requireAuth(req);
    const body = await req.json().catch(() => ({}));
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 500) : "";
    const filters = sanitizeFilters(body.filters);
    const personName = typeof body.person_name === "string" ? body.person_name.trim().slice(0, 120) : "";
    if (!query && !hasFilters(filters) && !personName) {
      return new Response(JSON.stringify({ error: "query or filters required" }), { status: 400, headers });
    }
    const getEnv = (n: string) => Deno.env.get(n);
    const limit = clamp(body.limit, 5, 200, 50);
    const requested = new Set<SourceName>(Array.isArray(body.sources) && body.sources.length ? body.sources : ["exa", "parallel", "harmonic", "github", "firecrawl"]);

    const enabled: Record<SourceName, boolean> = {
      exa: !!getEnv("EXA_API_KEY"),
      parallel: isParallelPeopleEnabled(getEnv) && !!getEnv("PARALLEL_API_KEY"),
      harmonic: isHarmonicEnabled(getEnv),
      github: !!query,
      firecrawl: isFirecrawlEnabled(getEnv) && !!(query || filters.skills?.length),
    };

    const nl = buildPeopleQuery(query, filters);
    const tasks: { source: SourceName; run: () => Promise<{ candidates: UnifiedCandidate[]; cost: number; total?: number | null; detail?: Record<string, unknown> }> }[] = [];
    if (requested.has("exa") && enabled.exa) {
      const n = Math.min(exaMaxResults(getEnv), limit);
      tasks.push({ source: "exa", run: async () => ({ candidates: await exaPeopleSearch(getEnv("EXA_API_KEY")!, nl, { numResults: n }), cost: COST.exaSearch(n) }) });
    }
    if (requested.has("parallel") && enabled.parallel) {
      const n = Math.max(limit, 100); // first 100 results are included in the per-request price
      tasks.push({ source: "parallel", run: async () => ({ candidates: await parallelEntitySearchPeople(getEnv("PARALLEL_API_KEY")!, nl, n), cost: COST.parallelEntitySearch(n) }) });
    }
    const harmonicCfg: HarmonicConfig | null = enabled.harmonic ? { apiKey: getEnv("HARMONIC_API_KEY")!, baseUrl: harmonicBaseUrl(getEnv) } : null;
    if (requested.has("harmonic") && harmonicCfg) {
      tasks.push({ source: "harmonic", run: async () => {
        const found: UnifiedCandidate[] = [];
        if (personName) found.push(...await harmonicPeopleByName(harmonicCfg, personName, 10));
        if (query || hasFilters(filters)) {
          const r = await harmonicCompanyFirstPeople(harmonicCfg, buildHarmonicCompanyQueries(query, filters), {
            companies: 5, perCompany: Math.max(5, Math.min(20, Math.ceil(limit / 5))), group: harmonicEmployeeGroup(filters, query),
          });
          found.push(...r.candidates);
          return { candidates: found, cost: 0, detail: { company_query: r.queryUsed, companies: r.companyUrns.length, attempts: r.attempts } };
        }
        return { candidates: found, cost: 0 };
      } });
    }
    if (requested.has("github") && enabled.github) {
      tasks.push({ source: "github", run: async () => {
        const r = await githubContributorSearch(getEnv("GITHUB_TOKEN"), buildGithubRepoQueries(query, filters), { repos: 3, perRepo: 10, maxUsers: Math.min(30, limit), keywords: extractSearchTerms(query, filters).keywords });
        return { candidates: r.candidates, cost: 0, detail: { repos: r.repos, rejected: r.rejected } };
      } });
    }

    if (!tasks.length) {
      const message = requested.has("firecrawl")
        ? "Firecrawl reads known pages. It does not discover people."
        : "No enabled people sources for this request";
      return new Response(JSON.stringify({ error: message, enabled }), { status: 422, headers });
    }

    const quote = quotePeopleSearch([...requested].filter((source) => source !== "firecrawl" && enabled[source]));
    if (quote.parts.length) {
      const spendClient = createClient(getEnv("SUPABASE_URL")!, getEnv("SUPABASE_SERVICE_ROLE_KEY")!);
      const idempotencyKey = typeof body.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key.trim().slice(0, 80)
        : crypto.randomUUID();
      const reserved = await reserveSpend((args) => spendClient.rpc("sourcing_reserve_spend", args), {
        userId: user.id,
        email: user.email,
        parts: quote.parts,
        idempotencyKey,
        requireCap: body.require_spend_cap === true,
      });
      if (!reserved.ok) return new Response(JSON.stringify(reserved.body), { status: reserved.status, headers });
    }
    const pilot = await checkPilotAccess(user.id, "search");
    if (!pilot.allowed) throw { status: pilot.status, body: pilot.body };

    const timings: Record<string, number> = {};
    const settled = await Promise.allSettled(tasks.map(async (t) => {
      const t0 = Date.now();
      try {
        return await withTimeout(t.run(), SOURCE_TIMEOUT_MS, `${t.source} timed out after ${SOURCE_TIMEOUT_MS / 1000}s`);
      } finally {
        timings[t.source] = Date.now() - t0;
      }
    }));
    const sources: Record<string, { count: number; est_cost_usd: number; total?: number | null; ms?: number; error?: string; detail?: Record<string, unknown> }> = {};
    // Order = merge priority for field conflicts: structured sources first.
    const priority: SourceName[] = ["harmonic", "github", "exa", "parallel", "firecrawl"];
    const bySource = new Map<SourceName, UnifiedCandidate[]>();
    settled.forEach((r, i) => {
      const s = tasks[i].source;
      if (r.status === "fulfilled") {
        sources[s] = { count: r.value.candidates.length, est_cost_usd: Number(r.value.cost.toFixed(4)), total: r.value.total, ms: timings[s], ...(r.value.detail ? { detail: r.value.detail } : {}) };
        bySource.set(s, r.value.candidates);
      } else {
        const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
        console.error(`source ${s} failed:`, msg);
        sources[s] = { count: 0, est_cost_usd: 0, ms: timings[s], error: msg.slice(0, 200) };
      }
    });
    const all = priority.flatMap((s) => bySource.get(s) || []);

    // Optional: resolve top LinkedIn candidates to Harmonic people so they dedup by Harmonic URN.
    if (harmonicCfg && body.harmonic_enrich === true) {
      const targets = all.filter((c) => c.linkedinUrl && !c.harmonicUrn).slice(0, HARMONIC_ENRICH_TOP);
      const enriched = await Promise.allSettled(targets.map((c) => withTimeout(harmonicPersonByLinkedin(harmonicCfg, c.linkedinUrl!), POST_STEP_TIMEOUT_MS, "harmonic enrich timed out")));
      for (const r of enriched) if (r.status === "fulfilled" && r.value) all.push(r.value);
    }

    // Free GitHub handle lookup (name + company) for top web-profile results without one.
    const nameTargets = all.filter((c) => !c.githubLogin && c.currentCompany && c.sources.some((h) => h.provider === "exa"))
      .sort((a, b) => (a.sources[0]?.rank ?? 99) - (b.sources[0]?.rank ?? 99)).slice(0, GITHUB_NAME_LOOKUPS);
    const tNames = Date.now();
    const handles = await Promise.allSettled(nameTargets.map((c) => withTimeout(githubHandleByNameCompany(getEnv("GITHUB_TOKEN"), c.fullName, c.currentCompany!, fetch, c.location), POST_STEP_TIMEOUT_MS, "github lookup timed out")));
    handles.forEach((r, i) => {
      if (r.status === "fulfilled" && r.value) {
        nameTargets[i].githubLogin = r.value.login.toLowerCase();
        nameTargets[i].profileUrls.push(`https://github.com/${r.value.login}`);
      }
    });
    timings.github_name_lookup = Date.now() - tNames;
    const githubMatched = handles.filter((r) => r.status === "fulfilled" && r.value).length;

    const supabase = createClient(getEnv("SUPABASE_URL")!, getEnv("SUPABASE_SERVICE_ROLE_KEY")!);
    const persist = body.persist !== false;
    let candidates: unknown[];
    const tPersist = Date.now();
    if (persist) {
      candidates = (await persistCandidates(supabase, user.id, all, { query: query || nl })).slice(0, limit);
    } else {
      const { dedupCandidates, sourcingScore } = await import("../_shared/providers/dedup.ts");
      candidates = dedupCandidates(all).map((c) => ({ ...c, sourcing_score: sourcingScore(c) }))
        .sort((a, b) => b.sourcing_score - a.sourcing_score).slice(0, limit);
    }

    timings.persist = Date.now() - tPersist;
    const tFlags = Date.now();
    candidates = await addTalentFlags(candidates as any[]);
    timings.talent_flags = Date.now() - tFlags;

    if (requested.has("firecrawl")) {
      sources.firecrawl = {
        ...(sources.firecrawl || { count: 0, est_cost_usd: 0 }),
        error: "Firecrawl reads known pages. It does not discover people, so it was not called.",
      };
    }

    // Known-page reads are explicit. They do not run as part of discovery.
    if (body.read_known_pages === true && enabled.firecrawl) {
      const kw = extractSearchTerms(query, filters).keywords;
      const targets = (candidates as any[]).filter((c) => isPersonalSiteUrl(c.blog_url)).slice(0, FIRECRAWL_LIMITS.scrapes);
      const ev = await Promise.allSettled(targets.map((c) => withTimeout(firecrawlScrapeEvidence(getEnv("FIRECRAWL_API_KEY")!, String(c.blog_url).startsWith("http") ? c.blog_url : `https://${c.blog_url}`), POST_STEP_TIMEOUT_MS, "firecrawl scrape timed out")));
      let scraped = 0;
      ev.forEach((r, i) => {
        const raw = r.status === "fulfilled" ? r.value : null;
        const text = raw ? sanitizeUntrusted(raw, 2000) : "";
        if (!text) return;
        scraped++;
        const c = targets[i];
        c.web_evidence = text;
        c.sourcing_score = (c.sourcing_score || 0) + evidenceBoost(text, kw);
        if (!c.summary) c.summary = text.slice(0, 280);
        if (persist && c.id) {
          supabase.from("candidate_source_hits").insert({ candidate_id: c.id, user_id: user.id, provider: "firecrawl", snippet: text.slice(0, 500) }).then(() => {}, () => {});
        }
      });
      sources.firecrawl = { ...(sources.firecrawl || { count: 0, est_cost_usd: 0 }), detail: { ...(sources.firecrawl?.detail || {}), scraped } };
      (candidates as any[]).sort((a, b) => (b.sourcing_score || 0) - (a.sourcing_score || 0));
    }

    return new Response(JSON.stringify({
      candidates,
      sources,
      enabled,
      raw_count: all.length,
      timings_ms: timings,
      keywords: extractSearchTerms(query, filters).keywords,
      github_name_matches: githubMatched,
      est_cost_usd: Number(Object.values(sources).reduce((a, s) => a + s.est_cost_usd, 0).toFixed(4)),
    }), { headers });
  } catch (e) {
    const authResp = authErrorResponse(e, getCorsHeaders(req));
    if (authResp) return authResp;
    console.error("source-candidates error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "source-candidates failed" }), { status: 500, headers });
  }
});
