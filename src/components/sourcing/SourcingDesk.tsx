import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Loader2, Mail, Search } from "lucide-react";
import {
  classifyContactEmail,
  describeQuote,
  draftOutreach,
  estimateEmailCredits,
  estimatePeopleSearch,
  evaluateSpend,
  exclusionReason,
  personKey,
  qualifyPerson,
  type QualifiablePerson,
  type Qualification,
  type RoleBrief,
  type SpendStatus,
} from "@/lib/sourcing-policy";
import type { SourceKey, SourcedCandidate } from "@/services/candidateSources";
import { liveServices, type SourcingServices } from "./services";

const STEPS = [
  { id: "brief", label: "Brief" },
  { id: "search", label: "Search" },
  { id: "qualify", label: "Qualify" },
  { id: "contact", label: "Contact" },
  { id: "outreach", label: "Outreach" },
] as const;

type StepId = (typeof STEPS)[number]["id"];

const EXAMPLES: { role: string; mustHaves: string }[] = [
  { role: "Staff payments engineer", mustHaves: "payments, ledgers" },
  { role: "Applied research engineer", mustHaves: "papers, production systems" },
  { role: "Platform engineer", mustHaves: "distributed systems" },
];

const EMPTY_BRIEF: RoleBrief = {
  role: "",
  company: "",
  mustHaves: [],
  location: "",
  excludeStudents: true,
  excludeFounders: false,
  excludedEmployers: [],
};

function toPerson(row: SourcedCandidate): QualifiablePerson {
  return {
    id: row.id,
    fullName: row.full_name,
    headline: row.headline,
    currentTitle: row.current_title,
    currentCompany: row.current_company,
    companyDomain: row.company_domain,
    location: row.location,
    summary: row.summary,
    linkedinUrl: row.linkedin_url,
    githubLogin: row.github_login,
    profileUrls: row.profile_urls,
    emails: row.emails,
  };
}

function splitList(value: string): string[] {
  return value.split(/[,\n]/).map((part) => part.trim()).filter(Boolean);
}

function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

interface Qualified {
  person: QualifiablePerson;
  qualification: Qualification;
  removed: string | null;
}

function qualifyList(rows: SourcedCandidate[], brief: RoleBrief, saved: QualifiablePerson[]): Qualified[] {
  return rows.map((row) => {
    const person = toPerson(row);
    return {
      person,
      qualification: qualifyPerson(person, brief, saved),
      removed: exclusionReason(person, brief),
    };
  });
}

export default function SourcingDesk({
  mode = "live",
  services = liveServices,
  initialBrief,
}: {
  mode?: "live" | "demo";
  services?: SourcingServices;
  initialBrief?: RoleBrief;
}) {
  const [step, setStep] = useState<StepId>("brief");
  const [brief, setBrief] = useState<RoleBrief>(initialBrief ?? EMPTY_BRIEF);
  const [mustHaveText, setMustHaveText] = useState((initialBrief?.mustHaves || []).join(", "));
  const [employerText, setEmployerText] = useState((initialBrief?.excludedEmployers || []).join(", "));
  const [sources, setSources] = useState<Set<SourceKey>>(new Set(["exa", "harmonic", "github"]));
  const [savedRows, setSavedRows] = useState<SourcedCandidate[]>([]);
  const [resultRows, setResultRows] = useState<SourcedCandidate[]>([]);
  const [spend, setSpend] = useState<SpendStatus | null>(null);
  const [searching, setSearching] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [searched, setSearched] = useState(false);
  const [shortlist, setShortlist] = useState<Set<string>>(new Set());
  const [contacts, setContacts] = useState<Record<string, { status: string; email?: string | null }>>({});
  const servicesRef = useRef(services);
  servicesRef.current = services;

  useEffect(() => {
    let alive = true;
    servicesRef.current.loadSaved()
      .then((rows) => { if (alive) setSavedRows(rows); })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : "Could not load saved people."); });
    servicesRef.current.loadSpend()
      .then((status) => { if (alive) setSpend(status); })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : "Could not load spend."); });
    return () => { alive = false; };
  }, []);

  const readyBrief = useMemo<RoleBrief>(() => ({
    ...brief,
    mustHaves: splitList(mustHaveText),
    excludedEmployers: splitList(employerText),
  }), [brief, mustHaveText, employerText]);

  const savedPeople = useMemo(() => savedRows.map(toPerson), [savedRows]);
  const rediscovery = useMemo(
    () => qualifyList(savedRows, readyBrief, []).filter((item) => !item.removed).sort((a, b) => b.qualification.internalRank - a.qualification.internalRank),
    [savedRows, readyBrief],
  );
  const qualified = useMemo(() => {
    const items = qualifyList(resultRows, readyBrief, savedPeople);
    const kept = items.filter((item) => !item.removed);
    kept.sort((a, b) => b.qualification.internalRank - a.qualification.internalRank);
    return { items, kept, removed: items.filter((item) => item.removed) };
  }, [resultRows, readyBrief, savedPeople]);

  const netNew = qualified.kept.filter((item) => item.qualification.duplicateLabel === "new");
  const possible = qualified.kept.filter((item) => item.qualification.duplicateLabel === "possible_match");
  const already = qualified.kept.filter((item) => item.qualification.duplicateLabel === "already_saved");
  const shortlisted = netNew.filter((item) => shortlist.has(personKey(item.person)));
  const quote = estimatePeopleSearch([...sources], 50);
  const searchDecision = spend ? evaluateSpend({ status: spend, quote, confirmed: true }) : null;
  const emailQuote = { searchUsd: 0, emailCredits: estimateEmailCredits(shortlisted.length), firecrawlCredits: 0 };
  const emailDecision = spend ? evaluateSpend({ status: spend, quote: emailQuote, confirmed: true }) : null;

  const runSearch = async () => {
    setError("");
    setNotice("");
    if (!readyBrief.role.trim()) {
      setError("Add a role before searching.");
      setStep("brief");
      return;
    }
    if (!searchDecision?.allowed) {
      setError(searchDecision?.message || "Spend status is still loading.");
      return;
    }
    setSearching(true);
    try {
      const response = await servicesRef.current.search({
        query: [readyBrief.role, ...readyBrief.mustHaves].filter(Boolean).join(", "),
        filters: {
          titles: [readyBrief.role],
          locations: readyBrief.location ? [readyBrief.location] : [],
          skills: readyBrief.mustHaves,
          companies: [],
        },
        sources: [...sources],
        limit: 50,
      });
      setResultRows(response.candidates);
      setSearched(true);
      setShortlist(new Set());
      setStep("qualify");
      const failed = Object.entries(response.sources || {}).filter(([, source]) => source.error);
      setNotice(failed.length
        ? `Search finished with source errors: ${failed.map(([name, source]) => `${name}: ${source.error}`).join(" ")}`
        : `Search finished. ${describeQuote({ ...quote, searchUsd: response.est_cost_usd ?? quote.searchUsd })}. Cost this run: $${Number(response.est_cost_usd || 0).toFixed(2)}.`);
      const nextSpend = await servicesRef.current.loadSpend();
      setSpend(nextSpend);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setSearching(false);
    }
  };

  const runEnrich = async () => {
    const ids = shortlisted.map((item) => item.person.id).filter((id): id is string => !!id);
    setError("");
    if (!ids.length) {
      setError("Shortlist a new person with a saved id before looking up email.");
      return;
    }
    if (!emailDecision?.allowed) {
      setError(emailDecision?.message || "Spend status is still loading.");
      return;
    }
    setEnriching(true);
    try {
      const response = await servicesRef.current.enrich(ids);
      const next: Record<string, { status: string; email?: string | null }> = {};
      for (const item of shortlisted) {
        const row = response.results.find((result) => result.id === item.person.id);
        if (!row) continue;
        const verdict = row.email
          ? classifyContactEmail(row.email, { companyDomain: item.person.companyDomain, companyName: item.person.currentCompany })
          : null;
        if (verdict?.disposition === "personal") next[row.id] = { status: "success", email: verdict.email };
        else if (verdict) next[row.id] = { status: verdict.status, email: null };
        else next[row.id] = { status: row.status, email: null };
      }
      setContacts((current) => ({ ...current, ...next }));
      setNotice(`Email lookup finished. ${describeQuote(emailQuote)}. Personal addresses only.`);
      setSpend(await servicesRef.current.loadSpend());
      setStep("outreach");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Email lookup failed.");
    } finally {
      setEnriching(false);
    }
  };

  const exportCsv = () => {
    const header = ["Name", "Title", "Company", "Location", "Fit", "Evidence", "Source", "Gap", "Availability", "Workspace", "Personal email", "Draft"];
    const lines = shortlisted.map((item) => {
      const key = personKey(item.person);
      const contact = contacts[item.person.id || ""];
      const email = contact?.email || "";
      return [
        item.person.fullName,
        item.person.currentTitle || "",
        item.person.currentCompany || "",
        item.person.location || "",
        item.qualification.fitLabel,
        item.qualification.strongest?.quote || "",
        item.qualification.strongest?.sourceUrl || "",
        item.qualification.gap,
        item.qualification.availabilityNote || "",
        item.qualification.duplicateLabel,
        email,
        draftOutreach(item.person, item.qualification, readyBrief),
      ].map(csvCell).join(",");
    });
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sourcekit-shortlist.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6" data-testid="sourcing-desk">
      {mode === "demo" && (
        <div className="rounded-lg border border-border bg-secondary px-4 py-3 text-sm text-secondary-foreground">
          Sample workspace. These people are fictional, and no provider is called.
        </div>
      )}
      <header className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">Sourcing</p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">From a role brief to a shortlist</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">
          Check people you already saved, then search. Qualification uses public evidence with a source link. Personal email lookup runs only for the shortlist you pick, after you confirm the cost.
        </p>
      </header>

      <SpendBar
        spend={spend}
        detail={
          step === "outreach"
            ? "Outreach does not call a provider."
            : step === "contact"
              ? `${describeQuote(emailQuote)}. The lookup button confirms it.`
              : `${describeQuote(quote)}. The search button confirms it.`
        }
      />

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {STEPS.map((item, index) => {
          const active = step === item.id;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => setStep(item.id)}
                className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm ${active ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground"}`}
                aria-current={active ? "step" : undefined}
              >
                <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{index + 1}</span>
                {item.label}
              </button>
            </li>
          );
        })}
      </ol>

      {error && <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">{notice}</p>}

      {step === "brief" && (
        <section className="space-y-4 rounded-xl border border-border bg-card p-5" aria-label="Role brief">
          <div>
            <h2 className="text-lg font-semibold">Role brief</h2>
            <p className="text-sm text-muted-foreground">Write the role in your company's words. Examples are generic and do not set a company for you.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((example) => (
              <button
                key={example.role}
                type="button"
                className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:border-primary hover:text-foreground"
                onClick={() => { setBrief((current) => ({ ...current, role: example.role })); setMustHaveText(example.mustHaves); }}
              >
                {example.role}
              </button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Role</span>
              <input aria-label="role" className="w-full rounded-md border border-border bg-background px-3 py-2" value={brief.role} onChange={(event) => setBrief({ ...brief, role: event.target.value })} placeholder="Staff payments engineer" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Your company</span>
              <input aria-label="your company" className="w-full rounded-md border border-border bg-background px-3 py-2" value={brief.company} onChange={(event) => setBrief({ ...brief, company: event.target.value })} placeholder="Your company" />
            </label>
            <label className="space-y-1 text-sm md:col-span-2">
              <span className="font-medium">Must-haves</span>
              <input aria-label="must-haves" className="w-full rounded-md border border-border bg-background px-3 py-2" value={mustHaveText} onChange={(event) => setMustHaveText(event.target.value)} placeholder="payments, ledgers" />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Location</span>
              <input aria-label="location" className="w-full rounded-md border border-border bg-background px-3 py-2" value={brief.location} onChange={(event) => setBrief({ ...brief, location: event.target.value })} placeholder="Optional city or region" />
              <span className="block text-xs text-muted-foreground">Sent as search text only. SourceKit does not run a paid location sweep.</span>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Excluded employers</span>
              <input aria-label="excluded employers" className="w-full rounded-md border border-border bg-background px-3 py-2" value={employerText} onChange={(event) => setEmployerText(event.target.value)} placeholder="Optional, comma-separated" />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="inline-flex items-center gap-2"><input type="checkbox" aria-label="exclude students" checked={brief.excludeStudents} onChange={(event) => setBrief({ ...brief, excludeStudents: event.target.checked })} />Exclude current students and interns</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" aria-label="exclude founders" checked={brief.excludeFounders} onChange={(event) => setBrief({ ...brief, excludeFounders: event.target.checked })} />Exclude current founders</label>
          </div>
          <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => { if (!brief.role.trim()) setError("Add a role to continue."); else { setError(""); setStep("search"); } }}>Continue to search</button>
        </section>
      )}

      {step === "search" && (
        <section className="space-y-4" aria-label="Search and rediscovery">
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-lg font-semibold">Already in your workspace</h2>
            <p className="text-sm text-muted-foreground">This read is free. It does not call Exa, Parallel, Firecrawl, or email lookup.</p>
            {rediscovery.length === 0 ? <Empty text="No saved people match this brief yet." /> : rediscovery.slice(0, 8).map((item) => <PersonCard key={personKey(item.person)} item={item} />)}
          </div>
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <h2 className="text-lg font-semibold">Paid search</h2>
            <p className="text-sm text-muted-foreground">Estimate: {quote.label}. Clicking the button confirms this search and nothing else.</p>
            <div className="flex flex-wrap gap-3 text-sm">
              {(["exa", "harmonic", "github", "firecrawl", "parallel"] as SourceKey[]).map((source) => (
                <label key={source} className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`source ${source}`}
                    checked={sources.has(source)}
                    onChange={() => setSources((current) => {
                      const next = new Set(current);
                      if (next.has(source)) next.delete(source);
                      else next.add(source);
                      return next;
                    })}
                  />
                  {source}
                </label>
              ))}
            </div>
            {searchDecision && !searchDecision.allowed && <p className="text-sm text-destructive">{searchDecision.message}</p>}
            <button type="button" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50" disabled={searching || !searchDecision?.allowed} onClick={runSearch}>
              {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {searching ? "Searching" : "Run search"}
            </button>
          </div>
        </section>
      )}

      {step === "qualify" && (
        <section className="space-y-4" aria-label="Qualification">
          {!searched ? <Empty text="Run a search to qualify new people. Saved people stay on the Search step." /> : (
            <>
              <ListBlock title="New people" items={netNew} empty="No new people with public evidence yet." onToggle={(key) => setShortlist((current) => {
                const next = new Set(current);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                return next;
              })} selected={shortlist} selectable />
              <ListBlock title="Possible name matches" items={possible} empty="No name-only matches." />
              <ListBlock title="Already in your workspace" items={already} empty="None of these results were already saved." />
              {qualified.removed.length > 0 && <p className="text-sm text-muted-foreground">Left out by the brief: {qualified.removed.map((item) => `${item.person.fullName} (${item.removed})`).join("; ")}.</p>}
              <button type="button" className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground" onClick={() => setStep("contact")}>Continue to contact</button>
            </>
          )}
        </section>
      )}

      {step === "contact" && (
        <section className="space-y-4 rounded-xl border border-border bg-card p-5" aria-label="Contact lookup">
          <h2 className="text-lg font-semibold">Personal email</h2>
          <p className="text-sm text-muted-foreground">Only the shortlist is looked up. A found address costs 2 credits. A miss is free. Work addresses are discarded and not shown. This does not run on its own.</p>
          {shortlisted.length === 0 ? <Empty text="Shortlist at least one new person first." /> : shortlisted.map((item) => <PersonCard key={personKey(item.person)} item={item} contact={contacts[item.person.id || ""]} />)}
          <p className="text-sm text-muted-foreground">Estimate: {describeQuote(emailQuote)}.</p>
          {emailDecision && !emailDecision.allowed && <p className="text-sm text-destructive">{emailDecision.message}</p>}
          <button type="button" className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50" disabled={enriching || shortlisted.length === 0 || !emailDecision?.allowed} onClick={runEnrich}>
            {enriching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            {enriching ? "Looking up" : "Look up personal email"}
          </button>
        </section>
      )}

      {step === "outreach" && (
        <section className="space-y-4" aria-label="Outreach prep">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Outreach prep</h2>
              <p className="text-sm text-muted-foreground">Drafts quote the public source. Nothing is sent from SourceKit.</p>
            </div>
            <button type="button" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm" onClick={exportCsv} disabled={shortlisted.length === 0}>
              <Download className="h-4 w-4" />Export CSV
            </button>
          </div>
          {shortlisted.length === 0 ? <Empty text="Shortlist someone before writing outreach." /> : shortlisted.map((item) => {
            const draft = draftOutreach(item.person, item.qualification, readyBrief);
            const email = contacts[item.person.id || ""]?.email;
            return (
              <article key={personKey(item.person)} className="space-y-3 rounded-xl border border-border bg-card p-4">
                <h3 className="font-medium">{item.person.fullName}</h3>
                {email ? <p className="text-sm">Personal email: {email}</p> : <p className="text-sm text-muted-foreground">No personal email on file.</p>}
                <pre className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm text-foreground">{draft}</pre>
                <button type="button" className="inline-flex items-center gap-2 text-sm text-primary" onClick={() => navigator.clipboard?.writeText(draft)}>
                  <Check className="h-4 w-4" />Copy draft
                </button>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

function SpendBar({ spend, detail }: { spend: SpendStatus | null; detail: string }) {
  if (!spend) return <p className="text-sm text-muted-foreground">Checking this month's spend...</p>;
  if (!spend.available) return <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{spend.message}</p>;
  const company = spend.company;
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-card p-4 text-sm md:grid-cols-3" data-testid="spend-bar">
      <p><span className="block text-xs uppercase tracking-wide text-muted-foreground">You this month</span>${spend.user.searchUsd.toFixed(2)} of ${spend.caps.userSearchUsd} search · {spend.user.emailCredits} of {spend.caps.userEmailCredits} email credits</p>
      <p><span className="block text-xs uppercase tracking-wide text-muted-foreground">{company && spend.companyKey ? `Company ${spend.companyKey}` : "Company cap"}</span>{company ? `$${company.searchUsd.toFixed(2)} of $${spend.caps.companySearchUsd} shared` : "No shared company cap on a free mailbox."}</p>
      <p><span className="block text-xs uppercase tracking-wide text-muted-foreground">This step</span>{detail}</p>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">{text}</p>;
}

function ListBlock({
  title, items, empty, selectable, selected, onToggle,
}: {
  title: string;
  items: Qualified[];
  empty: string;
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (key: string) => void;
}) {
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {items.length === 0 ? <Empty text={empty} /> : items.map((item) => (
        <PersonCard key={personKey(item.person)} item={item} selectable={selectable} selected={selected?.has(personKey(item.person))} onToggle={onToggle ? () => onToggle(personKey(item.person)) : undefined} />
      ))}
    </div>
  );
}

function PersonCard({
  item, selectable, selected, onToggle, contact,
}: {
  item: Qualified;
  selectable?: boolean;
  selected?: boolean;
  onToggle?: () => void;
  contact?: { status: string; email?: string | null };
}) {
  const { person, qualification } = item;
  const evidence = qualification.strongest;
  return (
    <article className="rounded-xl border border-border bg-card p-4" data-testid="qualified-person">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-medium text-foreground">{person.fullName}</h3>
          <p className="text-sm text-muted-foreground">{[person.currentTitle, person.currentCompany].filter(Boolean).join(" at ") || "Title and company not in the profile"}{person.location ? ` · ${person.location}` : ""}</p>
        </div>
        <span className="rounded-full border border-border px-2 py-1 text-xs text-muted-foreground">{qualification.fitLabel}</span>
      </div>
      <dl className="mt-3 space-y-2 text-sm">
        <div>
          <dt className="text-xs uppercase tracking-wide text-muted-foreground">Strongest evidence</dt>
          <dd>{evidence ? evidence.quote : "No public evidence beyond title or employer."}</dd>
          {evidence?.sourceUrl && <dd><a className="text-primary break-all" href={evidence.sourceUrl} target="_blank" rel="noreferrer">{evidence.sourceUrl}</a></dd>}
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-muted-foreground">Gap</dt>
          <dd>{qualification.gap}</dd>
        </div>
        {qualification.availabilityNote && <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">Availability</dt><dd>{qualification.availabilityNote}</dd></div>}
        {qualification.dataGaps.length > 0 && <div><dt className="text-xs uppercase tracking-wide text-muted-foreground">Data gaps</dt><dd>{qualification.dataGaps.join(" ")}</dd></div>}
      </dl>
      {contact?.email && <p className="mt-3 text-sm">Personal email: {contact.email}</p>}
      {contact && !contact.email && contact.status !== "success" && <p className="mt-3 text-sm text-muted-foreground">{contact.status === "work_email_withheld" ? "Work address withheld." : "No personal email found."}</p>}
      {selectable && onToggle && (
        <label className="mt-3 inline-flex items-center gap-2 text-sm">
          <input type="checkbox" aria-label={`shortlist ${person.fullName}`} checked={!!selected} onChange={onToggle} />
          Shortlist
        </label>
      )}
    </article>
  );
}
