import { useEffect } from "react";
import SourcingDesk from "@/components/sourcing/SourcingDesk";
import { SAMPLE_RESULTS, SAMPLE_SAVED, SAMPLE_SPEND } from "@/components/sourcing/sample-data";
import type { SourcingServices } from "@/components/sourcing/services";
import type { RoleBrief } from "@/lib/sourcing-policy";
import { SourceKitMark } from "@/components/brand/SourceKitMark";

const demoBrief: RoleBrief = {
  role: "Staff payments engineer",
  company: "Harbor",
  mustHaves: ["payments"],
  location: "",
  excludeStudents: true,
  excludeFounders: false,
  excludedEmployers: [],
};

const demoServices: SourcingServices = {
  search: async () => ({
    candidates: SAMPLE_RESULTS,
    sources: { exa: { count: 3, est_cost_usd: 0.02 }, github: { count: 1, est_cost_usd: 0 } },
    enabled: { exa: true, parallel: false, harmonic: true, github: true, firecrawl: false },
    raw_count: SAMPLE_RESULTS.length,
    est_cost_usd: 0.02,
  }),
  enrich: async (ids) => ({
    results: ids.map((id) => id === "chris"
      ? { id, status: "success", email: "chris.adeyemi@gmail.com" }
      : { id, status: "work_email_withheld", email: null }),
    found: ids.includes("chris") ? 1 : 0,
    est_credits: ids.includes("chris") ? 2 : 0,
  }),
  loadSaved: async () => SAMPLE_SAVED,
  loadSpend: async () => SAMPLE_SPEND,
};

export default function Demo() {
  useEffect(() => {
    document.documentElement.classList.add("light");
    return () => { document.documentElement.classList.remove("light"); };
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-6 py-4">
          <SourceKitMark className="h-7 w-7 text-primary" />
          <span className="text-sm font-semibold">SourceKit</span>
          <span className="text-sm text-muted-foreground">Sample workspace</span>
        </div>
      </header>
      <main className="px-6 py-8">
        <SourcingDesk mode="demo" services={demoServices} initialBrief={demoBrief} />
      </main>
    </div>
  );
}
