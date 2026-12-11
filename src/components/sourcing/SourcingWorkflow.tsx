import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DUPLICATE_LABELS,
  EXAMPLE_BRIEF,
  FIT_LABELS,
  SAMPLE_KNOWN,
  SAMPLE_NOTE,
  briefReady,
  canShortlist,
  evaluateCap,
  formatUsd,
  outreachCsv,
  personalEmailOrNull,
  qualifyBatch,
  quoteError,
  quotePeopleSearch,
  quotePersonalEmail,
  rediscover,
  samplePeople,
  searchText,
  splitBatch,
  draftOutreach,
  type LedgerEntry,
  type OutreachDraft,
  type Qualification,
  type RoleBrief,
  type SourcingPerson,
  type SpendQuote,
} from "@/lib/sourcing";

type StepId = "brief" | "search" | "qualify" | "contact" | "outreach";

const STEPS: { id: StepId; label: string }[] = [
  { id: "brief", label: "Role" },
  { id: "search", label: "Search" },
  { id: "qualify", label: "Evidence" },
  { id: "contact", label: "Contact" },
  { id: "outreach", label: "Outreach" },
];

export interface SourcingWorkflowProps {
  knownPeople?: SourcingPerson[];
  loadKnown?: boolean;
  userId?: string;
  spendScope?: string;
  initialLedger?: LedgerEntry[];
  onSearch?: (input: { query: string; sources: Array<"exa" | "parallel">; idempotencyKey: string }) => Promise<{ people: SourcingPerson[]; costUsd: number }>;
  onLookupEmails?: (input: { ids: string[]; idempotencyKey: string }) => Promise<{ results: { id: string; status: string; email?: string | null }[] }>;
  onDeepSearch?: (input: { role: string; company?: string; location?: string; idempotencyKey: string }) => Promise<void>;
}

function linesToList(value: string): string[] {
  return value.split(/\n/).map((line) => line.trim()).filter(Boolean).slice(0, 8);
}

function peopleById(people: SourcingPerson[]): Map<string, SourcingPerson> {
  return new Map(people.map((person) => [person.id, person]));
}

export function SourcingWorkflow({
  knownPeople,
  loadKnown = false,
  userId = "local",
  spendScope = "user:local",
  initialLedger = [],
  onSearch,
  onLookupEmails,
  onDeepSearch,
}: SourcingWorkflowProps) {
  const [step, setStep] = useState<StepId>("brief");
  const [brief, setBrief] = useState<RoleBrief>({ roleTitle: "", companyName: "", location: "", mustHaves: [], exclusions: [] });
  const [mustHaveText, setMustHaveText] = useState("");
  const [known, setKnown] = useState<SourcingPerson[]>(knownPeople ?? []);
  const [people, setPeople] = useState<SourcingPerson[]>([]);
  const [shortlist, setShortlist] = useState<string[]>([]);
  const [emailStatus, setEmailStatus] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<OutreachDraft[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>(initialLedger);
  const [phase, setPhase] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sample, setSample] = useState(false);
  const [confirmSearch, setConfirmSearch] = useState(false);
  const [confirmParallel, setConfirmParallel] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);
  const [confirmDeep, setConfirmDeep] = useState(false);
  const [knownState, setKnownState] = useState<"idle" | "loading" | "ready" | "error">(knownPeople ? "ready" : "idle");

  useEffect(() => {
    if (!loadKnown || knownPeople) return;
    let alive = true;
    setKnownState("loading");
    import("@/services/sourcingRun")
      .then((mod) => mod.loadWorkspacePeople())
      .then((rows) => {
        if (!alive) return;
        setKnown(rows);
        setKnownState("ready");
      })
      .catch(() => {
        if (!alive) return;
        setKnownState("error");
      });
    return () => { alive = false; };
  }, [loadKnown, knownPeople]);

  const qualifications = useMemo(() => qualifyBatch(people, brief, known), [people, brief, known]);
  const groups = useMemo(() => splitBatch(qualifications), [qualifications]);
  const byId = useMemo(() => peopleById(people), [people]);
  const rediscovered = useMemo(() => rediscover(known, brief.mustHaves), [known, brief.mustHaves]);
  const searchQuote = quotePeopleSearch(["exa"]);
  const parallelQuote = quotePeopleSearch(["parallel"]);
  const emailQuote = quotePersonalEmail(Math.max(shortlist.length, 1));
  const activeEmailQuote = shortlist.length ? emailQuote : null;

  function capFor(quote: SpendQuote) {
    return evaluateCap({ entries: ledger, spendScope, userId, parts: quote.parts });
  }

  function remember(quote: SpendQuote) {
    const at = new Date().toISOString();
    setLedger((current) => [
      ...current,
      ...quote.parts.map((part) => ({
        provider: part.provider,
        amountUsd: part.amountUsd,
        userId,
        spendScope,
        at,
      })),
    ]);
  }

  function applyBrief(next: RoleBrief) {
    setBrief(next);
    setMustHaveText(next.mustHaves.join("\n"));
  }

  function currentBrief(): RoleBrief {
    return { ...brief, mustHaves: linesToList(mustHaveText) };
  }

  async function runSearch(sources: Array<"exa" | "parallel">, quote: SpendQuote) {
    const decision = capFor(quote);
    if (!decision.allowed) {
      setPhase("error");
      setError(decision.message);
      return;
    }
    if (!onSearch) {
      setPhase("error");
      setError("Search providers are not connected in this view. Review the sample batch to walk the rest of the flow.");
      return;
    }
    setPhase("loading");
    setError("");
    setNotice("");
    try {
      const result = await onSearch({
        query: searchText(currentBrief()),
        sources,
        idempotencyKey: crypto.randomUUID(),
      });
      const seen = new Set(people.map((person) => person.id));
      const fresh = result.people.filter((person) => !seen.has(person.id));
      setPeople((current) => [...current, ...fresh]);
      setSample(false);
      remember(quote);
      setNotice(`Search finished. Estimated cost ${formatUsd(result.costUsd || quote.totalUsd)}. This call was not retried.`);
      setPhase("idle");
      setStep("qualify");
      setConfirmSearch(false);
      setConfirmParallel(false);
    } catch (err) {
      setPhase("error");
      setError(err instanceof Error ? err.message : "Search failed. It was not retried. Confirm again only if you still want to run it.");
    }
  }

  function reviewSample() {
    const next = briefReady(currentBrief()) ? currentBrief() : EXAMPLE_BRIEF;
    setBrief(next);
    setMustHaveText(next.mustHaves.join("\n"));
    setPeople(samplePeople());
    setKnown((current) => current.length ? current : SAMPLE_KNOWN);
    setSample(true);
    setShortlist([]);
    setEmailStatus({});
    setDrafts([]);
    setNotice(SAMPLE_NOTE);
    setError("");
    setPhase("idle");
    setStep("qualify");
  }

  function toggleShortlist(id: string) {
    const row = qualifications.find((item) => item.personId === id);
    if (!row || !canShortlist(row)) return;
    setShortlist((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    setConfirmEmail(false);
  }

  async function lookupEmails() {
    if (!activeEmailQuote || quoteError(activeEmailQuote)) return;
    if (sample) {
      const status: Record<string, string> = {};
      setPeople((current) => current.map((person) => {
        if (!shortlist.includes(person.id)) return person;
        if (person.id === "sample-priya") {
          status[person.id] = "personal";
          return { ...person, email: "priya.raman.sample@gmail.com" };
        }
        status[person.id] = "work_email_withheld";
        return { ...person, email: null };
      }));
      setEmailStatus((current) => ({ ...current, ...status }));
      setNotice("Sample lookup. No provider was called. Work addresses stay withheld. Cost: $0.");
      setConfirmEmail(false);
      setError("");
      return;
    }
    const decision = capFor(activeEmailQuote);
    if (!decision.allowed) {
      setPhase("error");
      setError(decision.message);
      return;
    }
    if (!onLookupEmails) {
      setPhase("error");
      setError("Email lookup is not connected in this view.");
      return;
    }
    setPhase("loading");
    setError("");
    try {
      const result = await onLookupEmails({ ids: shortlist, idempotencyKey: crypto.randomUUID() });
      const status: Record<string, string> = {};
      setPeople((current) => current.map((person) => {
        const hit = result.results.find((row) => row.id === person.id);
        if (!hit) return person;
        const personal = personalEmailOrNull(hit.email);
        if (hit.status === "work_email_withheld" || (hit.email && !personal)) {
          status[person.id] = "work_email_withheld";
          return { ...person, email: null };
        }
        if (personal) {
          status[person.id] = "personal";
          return { ...person, email: personal };
        }
        status[person.id] = hit.status || "not_found";
        return person;
      }));
      setEmailStatus((current) => ({ ...current, ...status }));
      remember(activeEmailQuote);
      setNotice(`Email lookup finished. Estimated cost ${formatUsd(activeEmailQuote.totalUsd)}. Work addresses are withheld. Nothing was sent.`);
      setPhase("idle");
      setConfirmEmail(false);
    } catch (err) {
      setPhase("error");
      setError(err instanceof Error ? err.message : "Email lookup failed. It was not retried.");
    }
  }

  function prepareDrafts() {
    const rows = shortlist
      .map((id) => byId.get(id))
      .filter((person): person is SourcingPerson => !!person)
      .map((person) => {
        const fit = qualifications.find((row) => row.personId === person.id);
        return draftOutreach(currentBrief(), person, fit?.strongest ?? null);
      });
    setDrafts(rows);
    setStep("outreach");
  }

  function exportCsv() {
    const fitById = new Map(qualifications.map((row) => [row.personId, row]));
    const csv = outreachCsv(drafts.map((draft) => {
      const person = byId.get(draft.personId);
      const fit = fitById.get(draft.personId);
      return {
        name: draft.fullName,
        company: person?.currentCompany || "",
        title: person?.currentTitle || "",
        fit: fit ? FIT_LABELS[fit.label] : "",
        duplicate: fit ? DUPLICATE_LABELS[fit.duplicate] : "",
        evidence: fit?.strongest?.summary || "",
        source_url: draft.sourceUrl || "",
        personal_email: draft.personalEmail || "",
        subject: draft.subject,
        body: draft.body,
      };
    }));
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sourcing-shortlist.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  const searchCap = capFor(searchQuote);
  const emailCap = activeEmailQuote && !quoteError(activeEmailQuote) ? capFor(activeEmailQuote) : null;

  return (
    <div className="mx-auto max-w-6xl" data-testid="sourcing-workflow">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Sourcing</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Set the role, check people you already have, then qualify on public evidence. Paid steps wait for a confirmed estimate. Nothing is sent from this page.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-4">
          <ol className="flex gap-2 overflow-x-auto pb-1" aria-label="Sourcing steps">
            {STEPS.map((item, index) => {
              const active = step === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setStep(item.id)}
                    className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-foreground"}`}
                    aria-current={active ? "step" : undefined}
                  >
                    <span className="font-medium">{index + 1}</span>
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ol>

          {phase === "loading" && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm" aria-busy="true" data-testid="sourcing-loading">
              <Loader2 className="h-4 w-4 animate-spin" />
              Working. This call is not repeated if it fails.
            </div>
          )}
          {phase === "error" && error && (
            <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive" data-testid="sourcing-error">
              {error}
            </div>
          )}
          {notice && phase !== "error" && (
            <div className="rounded-xl border border-border bg-secondary px-4 py-3 text-sm text-foreground" data-testid="sourcing-notice">
              {notice}
            </div>
          )}

          {step === "brief" && (
            <section className="space-y-4 rounded-xl border border-border bg-card p-5" aria-label="Role brief">
              <div>
                <h2 className="text-lg font-semibold">Role brief</h2>
                <p className="mt-1 text-sm text-muted-foreground">This step is free. A search does not start until you confirm an estimate.</p>
              </div>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Role</span>
                <input className="w-full rounded-md border border-border bg-background px-3 py-2" aria-label="Role" value={brief.roleTitle} onChange={(event) => setBrief({ ...brief, roleTitle: event.target.value })} placeholder="Staff product engineer" />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Hiring company</span>
                  <input className="w-full rounded-md border border-border bg-background px-3 py-2" aria-label="Hiring company" value={brief.companyName} onChange={(event) => setBrief({ ...brief, companyName: event.target.value })} placeholder="Shown on outreach drafts" />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block font-medium">Location</span>
                  <input className="w-full rounded-md border border-border bg-background px-3 py-2" aria-label="Location" value={brief.location} onChange={(event) => setBrief({ ...brief, location: event.target.value })} placeholder="City or region. Leave blank to search everywhere." />
                </label>
              </div>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Must-haves, one per line</span>
                <textarea className="min-h-28 w-full rounded-md border border-border bg-background px-3 py-2" aria-label="Must-haves" value={mustHaveText} onChange={(event) => setMustHaveText(event.target.value)} placeholder={"Shipped a production system people use\nPublic code, paper, or patent"} />
              </label>
              <fieldset className="space-y-2 text-sm">
                <legend className="font-medium">Leave out</legend>
                <label className="flex items-center gap-2">
                  <input type="checkbox" aria-label="Leave out current students" checked={brief.exclusions.includes("current_students")} onChange={(event) => setBrief({ ...brief, exclusions: event.target.checked ? [...new Set([...brief.exclusions, "current_students" as const])] : brief.exclusions.filter((item) => item !== "current_students") })} />
                  Current students
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" aria-label="Leave out current founders" checked={brief.exclusions.includes("current_founders")} onChange={(event) => setBrief({ ...brief, exclusions: event.target.checked ? [...new Set([...brief.exclusions, "current_founders" as const])] : brief.exclusions.filter((item) => item !== "current_founders") })} />
                  Current founders
                </label>
              </fieldset>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => applyBrief(EXAMPLE_BRIEF)}>Use example</Button>
                <Button type="button" disabled={!briefReady(currentBrief())} onClick={() => { setBrief(currentBrief()); setStep("search"); }}>Continue</Button>
              </div>
              {!briefReady(currentBrief()) && <p className="text-sm text-muted-foreground">Add a role and at least one must-have.</p>}
            </section>
          )}

          {step === "search" && (
            <section className="space-y-4" aria-label="Search and rediscover">
              <div className="rounded-xl border border-border bg-card p-5">
                <h2 className="text-lg font-semibold">Already in your workspace</h2>
                <p className="mt-1 text-sm text-muted-foreground">Rediscovery costs $0 and does not call a provider. Location is not filled in by a paid lookup.</p>
                {knownState === "loading" && <p className="mt-3 text-sm text-muted-foreground">Checking saved people...</p>}
                {knownState === "error" && <p className="mt-3 text-sm text-destructive" role="alert">Saved people could not be loaded. You can still search.</p>}
                {rediscovered.length === 0 && knownState !== "loading" && (
                  <p className="mt-3 text-sm text-muted-foreground" data-testid="rediscovery-empty">
                    {known.length
                      ? `${known.length} saved ${known.length === 1 ? "person is" : "people are"} in this workspace. None of their notes match this brief.`
                      : "No saved people in this workspace yet."}
                  </p>
                )}
                <ul className="mt-3 space-y-2">
                  {rediscovered.map((person) => (
                    <li key={person.id} className="rounded-lg border border-border px-3 py-2 text-sm">
                      <span className="font-medium">{person.fullName}</span>
                      <span className="text-muted-foreground"> · {[person.currentTitle, person.currentCompany].filter(Boolean).join(" at ") || "No current role on file"}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <QuoteCard
                title="People search"
                body="Exa people search, up to 50 people. Firecrawl is not used to find people. GitHub and Harmonic stay available from People Search when you want them."
                quote={searchQuote}
                blocked={searchCap}
                confirmed={confirmSearch}
                onConfirm={setConfirmSearch}
                confirmLabel="I confirm this people search estimate"
                actionLabel="Run people search"
                disabled={phase === "loading" || !confirmSearch || !searchCap.allowed || !briefReady(currentBrief())}
                onAction={() => runSearch(["exa"], searchQuote)}
              />

              <div className="rounded-xl border border-dashed border-border bg-card p-5">
                <h2 className="text-lg font-semibold">Sample batch</h2>
                <p className="mt-1 text-sm text-muted-foreground">Walk the qualification, contact, and outreach steps with fictional people. Cost: $0.</p>
                <Button type="button" className="mt-3" variant="outline" onClick={reviewSample}>Review a sample batch</Button>
              </div>

              {people.length > 0 && (
                <QuoteCard
                  title="Parallel second pass"
                  body="Optional, and only after you have a batch. It is not part of the search above."
                  quote={parallelQuote}
                  blocked={capFor(parallelQuote)}
                  confirmed={confirmParallel}
                  onConfirm={setConfirmParallel}
                  confirmLabel="I confirm this Parallel estimate"
                  actionLabel="Run Parallel second pass"
                  disabled={phase === "loading" || !confirmParallel || !capFor(parallelQuote).allowed}
                  onAction={() => runSearch(["parallel"], parallelQuote)}
                />
              )}

              {onDeepSearch && (
                <div className="rounded-xl border border-border bg-card p-5 text-sm">
                  <h2 className="text-lg font-semibold">Deeper search</h2>
                  <p className="mt-1 text-muted-foreground">A deep search is a separate paid list, about $0.10 to $1.00 for a small batch. It does not start until you confirm.</p>
                  <label className="mt-3 flex items-center gap-2">
                    <input type="checkbox" aria-label="I confirm a deeper search" checked={confirmDeep} onChange={(event) => setConfirmDeep(event.target.checked)} />
                    I confirm a deeper search
                  </label>
                  <Button type="button" className="mt-3" variant="outline" disabled={!confirmDeep || phase === "loading"} onClick={() => {
                    setPhase("loading");
                    onDeepSearch({ role: currentBrief().roleTitle, company: currentBrief().companyName, location: currentBrief().location, idempotencyKey: crypto.randomUUID() })
                      .then(() => { setPhase("idle"); setNotice("Deeper search started. Check People Search for results. It is not polled again from this page."); })
                      .catch((err: unknown) => { setPhase("error"); setError(err instanceof Error ? err.message : "Deeper search failed. It was not retried."); });
                  }}>Start deeper search</Button>
                </div>
              )}
            </section>
          )}

          {step === "qualify" && (
            <section className="space-y-4" aria-label="Evidence">
              {people.length === 0 ? (
                <Empty text="Run a search or review the sample batch first." action="Back to search" onAction={() => setStep("search")} />
              ) : (
                <>
                  <header>
                    <h2 className="text-lg font-semibold">Evidence</h2>
                    <p className="mt-1 text-sm text-muted-foreground">Ordered by sourced proof against the brief. Titles, years, and employer names are not treated as proof. The ordering number stays off this page.</p>
                  </header>
                  <PersonGroup title="New" rows={groups.netNew} byId={byId} shortlist={shortlist} onToggle={toggleShortlist} />
                  <PersonGroup title="Possible match" rows={groups.possible} byId={byId} shortlist={shortlist} onToggle={toggleShortlist} hint="Name-only matches stay on the review list and are not emailed." />
                  <PersonGroup title="Already in your workspace" rows={groups.alreadyKnown} byId={byId} shortlist={shortlist} onToggle={toggleShortlist} hint="These people are not added to the contact list." />
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" onClick={() => setStep("search")}>Back</Button>
                    <Button type="button" disabled={!shortlist.length} onClick={() => setStep("contact")}>Continue with {shortlist.length} shortlisted</Button>
                  </div>
                </>
              )}
            </section>
          )}

          {step === "contact" && (
            <section className="space-y-4 rounded-xl border border-border bg-card p-5" aria-label="Contact lookup">
              <h2 className="text-lg font-semibold">Personal email</h2>
              <p className="text-sm text-muted-foreground">Lookup runs only for the shortlist, and only after you confirm. Work addresses are withheld and are not used as a fallback. Nothing is sent.</p>
              {shortlist.length === 0 ? (
                <Empty text="Shortlist someone with sourced or thin evidence first." action="Back to evidence" onAction={() => setStep("qualify")} />
              ) : (
                <>
                  <ul className="space-y-2 text-sm">
                    {shortlist.map((id) => {
                      const person = byId.get(id);
                      const status = emailStatus[id];
                      return (
                        <li key={id} className="rounded-lg border border-border px-3 py-2" data-testid="email-row">
                          <span className="font-medium">{person?.fullName}</span>
                          <span className="mt-1 block text-muted-foreground">
                            {status === "personal" && person?.email}
                            {status === "work_email_withheld" && "Work address withheld"}
                            {status === "insufficient_input" && "Insufficient data"}
                            {status && status !== "personal" && status !== "work_email_withheld" && status !== "insufficient_input" && "Not found"}
                            {!status && "Not looked up yet"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {activeEmailQuote && !quoteError(activeEmailQuote) && (
                    <QuoteConfirm
                      quote={activeEmailQuote}
                      blocked={emailCap}
                      confirmed={confirmEmail}
                      onConfirm={setConfirmEmail}
                      confirmLabel="I confirm this personal email lookup"
                    />
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" onClick={() => setStep("qualify")}>Back</Button>
                    <Button type="button" disabled={!confirmEmail || phase === "loading" || !emailCap?.allowed} onClick={lookupEmails}>Look up personal email</Button>
                    <Button type="button" variant="outline" onClick={prepareDrafts}>Prepare outreach</Button>
                  </div>
                </>
              )}
            </section>
          )}

          {step === "outreach" && (
            <section className="space-y-4" aria-label="Outreach drafts">
              <div className="rounded-xl border border-border bg-card p-5">
                <h2 className="text-lg font-semibold">Outreach drafts</h2>
                <p className="mt-1 text-sm text-muted-foreground">These drafts cite the public source. Page text is quoted as evidence and is not treated as an instruction. Nothing is sent.</p>
              </div>
              {drafts.length === 0 ? (
                <Empty text="Prepare drafts from the contact step." action="Back to contact" onAction={() => setStep("contact")} />
              ) : drafts.map((draft) => (
                <article key={draft.personId} className="rounded-xl border border-border bg-card p-5" data-testid="outreach-draft">
                  <h3 className="font-semibold">{draft.fullName}</h3>
                  <p className="text-sm text-muted-foreground">{draft.note}</p>
                  <p className="mt-3 text-sm font-medium">{draft.subject}</p>
                  <pre className="mt-2 whitespace-pre-wrap font-sans text-sm text-foreground">{draft.body}</pre>
                </article>
              ))}
              {drafts.length > 0 && (
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => setStep("contact")}>Back</Button>
                  <Button type="button" onClick={exportCsv}>Export CSV</Button>
                </div>
              )}
            </section>
          )}
        </div>

        <aside className="h-fit rounded-xl border border-border bg-card p-4 lg:sticky lg:top-6" aria-label="Spend">
          <h2 className="text-sm font-semibold">Spend this session</h2>
          <p className="mt-1 text-xs text-muted-foreground">Each provider has a {formatUsd(200)} monthly cap for your company and a separate {formatUsd(200)} cap for you. The server is the hard stop on a live call.</p>
          <SpendList ledger={ledger} />
          {!searchCap.allowed && <p className="mt-3 text-sm text-destructive" role="alert">{searchCap.message}</p>}
          {sample && <p className="mt-3 text-xs text-muted-foreground">The sample batch did not spend.</p>}
        </aside>
      </div>
    </div>
  );
}

function QuoteCard({
  title, body, quote, blocked, confirmed, onConfirm, confirmLabel, actionLabel, disabled, onAction,
}: {
  title: string;
  body: string;
  quote: SpendQuote;
  blocked: { allowed: boolean; message: string };
  confirmed: boolean;
  onConfirm: (value: boolean) => void;
  confirmLabel: string;
  actionLabel: string;
  disabled: boolean;
  onAction: () => void;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{body}</p>
      <p className="mt-3 text-sm" data-testid="search-estimate">Estimate {formatUsd(quote.totalUsd)}. {quote.summary}</p>
      {!blocked.allowed && <p className="mt-2 text-sm text-destructive" role="alert">{blocked.message}</p>}
      <QuoteConfirm quote={quote} blocked={blocked} confirmed={confirmed} onConfirm={onConfirm} confirmLabel={confirmLabel} hideEstimate />
      <Button type="button" className="mt-3" disabled={disabled} onClick={onAction}>{actionLabel}</Button>
    </div>
  );
}

function QuoteConfirm({
  quote, blocked, confirmed, onConfirm, confirmLabel, hideEstimate = false,
}: {
  quote: SpendQuote;
  blocked: { allowed: boolean; message: string } | null;
  confirmed: boolean;
  onConfirm: (value: boolean) => void;
  confirmLabel: string;
  hideEstimate?: boolean;
}) {
  return (
    <div className="mt-3">
      {!hideEstimate && <p className="text-sm" data-testid="email-estimate">Estimate {formatUsd(quote.totalUsd)} for {quote.parts[0]?.count || 0} people. {quote.summary}</p>}
      {blocked && !blocked.allowed && !hideEstimate && <p className="mt-2 text-sm text-destructive" role="alert">{blocked.message}</p>}
      <label className="mt-2 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" aria-label={confirmLabel} checked={confirmed} onChange={(event) => onConfirm(event.target.checked)} />
        {confirmLabel}
      </label>
    </div>
  );
}

function PersonGroup({
  title, rows, byId, shortlist, onToggle, hint,
}: {
  title: string;
  rows: Qualification[];
  byId: Map<string, SourcingPerson>;
  shortlist: string[];
  onToggle: (id: string) => void;
  hint?: string;
}) {
  if (!rows.length) return null;
  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-semibold">{title}</h3>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {rows.map((row) => {
        const person = byId.get(row.personId);
        if (!person) return null;
        const allowed = canShortlist(row);
        return (
          <article key={row.personId} className="rounded-xl border border-border bg-card p-4" data-testid="qualification-card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h4 className="font-semibold">{person.fullName}</h4>
                <p className="text-sm text-muted-foreground">{[person.currentTitle, person.currentCompany].filter(Boolean).join(" at ") || "Role not on file"}{person.location ? ` · ${person.location}` : ""}</p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full border border-border px-2 py-1">{FIT_LABELS[row.label]}</span>
                <span className="rounded-full border border-border px-2 py-1">{DUPLICATE_LABELS[row.duplicate]}</span>
              </div>
            </div>
            {row.strongest ? (
              <blockquote className="mt-3 border-l-2 border-primary/50 pl-3 text-sm">
                <p>{row.strongest.quote || row.strongest.summary}</p>
                <a className="mt-1 inline-block text-primary underline" href={row.strongest.sourceUrl} target="_blank" rel="noreferrer">{row.strongest.sourceUrl}</a>
              </blockquote>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">A profile link is not proof of the work. There is no public artifact with a source link in this batch.</p>
            )}
            <p className="mt-3 text-sm">{row.gap}</p>
            {row.availabilityConcern && <p className="mt-1 text-sm">{row.availabilityConcern}</p>}
            {row.dataGaps.length > 0 && <p className="mt-1 text-sm text-muted-foreground">{row.dataGaps.join(" ")}</p>}
            {allowed && (
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" aria-label={`Shortlist ${person.fullName}`} checked={shortlist.includes(person.id)} onChange={() => onToggle(person.id)} />
                Shortlist
              </label>
            )}
          </article>
        );
      })}
    </div>
  );
}

function Empty({ text, action, onAction }: { text: string; action: string; onAction: () => void }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-card p-6 text-sm">
      <p>{text}</p>
      <Button type="button" className="mt-3" variant="outline" onClick={onAction}>{action}</Button>
    </div>
  );
}

function SpendList({ ledger }: { ledger: LedgerEntry[] }) {
  const month = new Date().toISOString().slice(0, 7);
  const totals = new Map<string, number>();
  for (const entry of ledger) {
    if (!entry.at.startsWith(month)) continue;
    totals.set(entry.provider, (totals.get(entry.provider) || 0) + entry.amountUsd);
  }
  if (!totals.size) return <p className="mt-3 text-sm text-muted-foreground" data-testid="spend-empty">No paid calls in this session. Cost: $0.</p>;
  return (
    <ul className="mt-3 space-y-2 text-sm">
      {[...totals.entries()].map(([provider, amount]) => (
        <li key={provider} className="flex items-center justify-between">
          <span>{provider}</span>
          <span>{formatUsd(amount)} / {formatUsd(200)}</span>
        </li>
      ))}
    </ul>
  );
}

export default SourcingWorkflow;
