export type EvidenceKind =
  | "publication"
  | "patent"
  | "shipped_system"
  | "open_source"
  | "competition"
  | "fellowship"
  | "founder_track";

/** artifact: a public page, paper, patent, repo, or competition result. profile: a person's own headline or bio. */
export type EvidenceOrigin = "artifact" | "profile";

export interface EvidenceItem {
  id: string;
  kind: EvidenceKind;
  summary: string;
  quote: string;
  sourceUrl: string;
  origin: EvidenceOrigin;
}

export interface SourcingPerson {
  id: string;
  fullName: string;
  linkedinUrl?: string | null;
  githubLogin?: string | null;
  email?: string | null;
  currentTitle?: string | null;
  currentCompany?: string | null;
  location?: string | null;
  headline?: string | null;
  evidence: EvidenceItem[];
}

export type BriefExclusion = "current_students" | "current_founders";

export interface RoleBrief {
  roleTitle: string;
  companyName: string;
  location: string;
  mustHaves: string[];
  exclusions: BriefExclusion[];
}

export type DuplicateLabel = "new" | "possible_match" | "already_known";

export type FitLabel = "sourced_evidence" | "thin_evidence" | "insufficient_data" | "excluded";

export interface Qualification {
  personId: string;
  label: FitLabel;
  duplicate: DuplicateLabel;
  matchedId?: string;
  strongest: { summary: string; quote: string; sourceUrl: string; kind: EvidenceKind } | null;
  gap: string;
  availabilityConcern: string | null;
  dataGaps: string[];
  /** Internal order only. Do not render this number. */
  sortKey: number;
}

export const FIT_LABELS: Record<FitLabel, string> = {
  sourced_evidence: "Sourced evidence",
  thin_evidence: "Thin evidence",
  insufficient_data: "Insufficient data",
  excluded: "Excluded by the brief",
};

export const DUPLICATE_LABELS: Record<DuplicateLabel, string> = {
  new: "New",
  possible_match: "Possible match",
  already_known: "Already in your workspace",
};

export const EMPTY_BRIEF: RoleBrief = {
  roleTitle: "",
  companyName: "",
  location: "",
  mustHaves: [],
  exclusions: [],
};
