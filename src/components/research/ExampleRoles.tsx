import { Sparkles } from "lucide-react";
import type { InputMode } from "@/components/ResearchTab";

interface ExampleRolesProps {
  inputMode: InputMode;
  onSelect: (title: string, company: string) => void;
}

const EXAMPLES = [
  { title: "Staff payments engineer", company: "" },
  { title: "Applied research engineer", company: "" },
  { title: "Platform engineer", company: "" },
];

const ExampleRoles = ({ inputMode, onSelect }: ExampleRolesProps) => (
  <div className="glass rounded-xl p-8 text-center border border-dashed border-border">
    <Sparkles className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
    <p className="font-display text-sm text-muted-foreground mb-1">
      {inputMode === "jd" ? "Paste a job description URL or text above" : "Enter a role and company above"}
    </p>
    <p className="text-xs text-muted-foreground font-body mb-4">Builds a sourcing strategy with repositories, companies, skills, and public evidence to check</p>
    {inputMode === "manual" && (
      <div className="space-y-2">
        <p className="text-[11px] font-display text-muted-foreground uppercase tracking-wider">Try an example</p>
        <div className="flex flex-wrap gap-2 justify-center">
          {EXAMPLES.map((ex) => (
            <button key={ex.title + ex.company} onClick={() => onSelect(ex.title, ex.company)}
              className="text-xs font-display px-3 py-1.5 rounded-full border border-border text-muted-foreground hover:text-primary hover:border-primary/30 transition-colors">
              {ex.company ? `${ex.title} at ${ex.company}` : ex.title}
            </button>
          ))}
        </div>
      </div>
    )}
  </div>
);

export default ExampleRoles;
