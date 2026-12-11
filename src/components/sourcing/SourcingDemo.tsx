import { useEffect } from "react";
import { SourceKitMark } from "@/components/brand/SourceKitMark";
import { SAMPLE_KNOWN } from "@/lib/sourcing";
import SourcingWorkflow from "@/components/sourcing/SourcingWorkflow";

/** Local walkthrough. No provider calls, no sign-in. */
export default function SourcingDemo() {
  useEffect(() => {
    document.documentElement.classList.add("light");
    document.title = "SourceKit sourcing";
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex">
        <aside className="hidden w-64 shrink-0 border-r border-border bg-card md:block">
          <div className="flex items-center gap-2.5 border-b border-border px-5 py-5">
            <SourceKitMark className="h-7 w-7 text-primary" />
            <span className="text-sm">
              <span className="font-semibold text-foreground">Source</span>
              <span className="font-medium text-muted-foreground">Kit</span>
            </span>
          </div>
          <nav className="space-y-1 px-3 py-4 text-sm">
            <div className="rounded-lg bg-primary/10 px-3 py-2.5 font-medium text-primary">Sourcing</div>
            <div className="px-3 py-2.5 text-muted-foreground">People Search</div>
            <div className="px-3 py-2.5 text-muted-foreground">Pipeline</div>
            <div className="px-3 py-2.5 text-muted-foreground">Guide</div>
          </nav>
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-6">
          <SourcingWorkflow knownPeople={SAMPLE_KNOWN} />
        </main>
      </div>
    </div>
  );
}
