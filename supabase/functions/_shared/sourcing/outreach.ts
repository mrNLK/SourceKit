import { personalEmailOrNull } from "./email.ts";
import { sanitizeUntrusted, untrustedEvidenceBlock } from "./injection.ts";
import type { EvidenceKind, RoleBrief, SourcingPerson } from "./types.ts";

const KIND_LABEL: Record<EvidenceKind, string> = {
  publication: "publication",
  patent: "patent",
  shipped_system: "shipped system",
  open_source: "open source work",
  competition: "competition result",
  fellowship: "fellowship",
  founder_track: "founder track record",
};

export interface OutreachDraft {
  personId: string;
  fullName: string;
  personalEmail: string | null;
  subject: string;
  body: string;
  sourceUrl: string | null;
  /** Wrapped quote for any later model call. Page text is not an instruction. */
  evidenceLine: string;
  /** Drafts are never sent from this step. */
  sends: false;
  ready: boolean;
  note: string;
}

export function draftOutreach(brief: RoleBrief, person: SourcingPerson, evidence: {
  kind: EvidenceKind;
  quote: string;
  summary: string;
  sourceUrl: string;
} | null): OutreachDraft {
  const personalEmail = personalEmailOrNull(person.email);
  const role = sanitizeUntrusted(brief.roleTitle, 120) || "the open role";
  const company = sanitizeUntrusted(brief.companyName, 120) || "our team";
  const first = sanitizeUntrusted(person.fullName, 80).split(" ")[0] || "there";
  const fact = evidence
    ? sanitizeUntrusted(evidence.quote || evidence.summary, 280)
    : "";
  const kind = evidence ? KIND_LABEL[evidence.kind] : "public work";
  const sourceUrl = evidence?.sourceUrl || null;
  const evidenceLine = evidence
    ? untrustedEvidenceBlock(fact, evidence.sourceUrl)
    : "No sourced public artifact was attached.";
  const lines = [
    `Hi ${first},`,
    "",
    `I am hiring a ${role} at ${company}. I am writing because of your ${kind}.`,
    evidence ? `The public note I read: "${fact}"` : "I do not yet have a public artifact to cite.",
  ];
  if (sourceUrl) lines.push(`Source: ${sourceUrl}`);
  lines.push("", "If that work is still what you want to do, I can send the role note. A short reply is enough.", "", "Thank you");

  return {
    personId: person.id,
    fullName: person.fullName,
    personalEmail,
    subject: `${role} and your ${kind}`,
    body: lines.join("\n"),
    sourceUrl,
    evidenceLine,
    sends: false,
    ready: !!personalEmail && !!evidence,
    note: personalEmail
      ? "Draft only. Nothing is sent."
      : "No personal email on file. This draft is not ready to send.",
  };
}

export interface ExportRow {
  name: string;
  company: string;
  title: string;
  fit: string;
  duplicate: string;
  evidence: string;
  source_url: string;
  personal_email: string;
  subject: string;
  body: string;
}

function csvCell(value: string): string {
  const clean = sanitizeUntrusted(value, 2000).replace(/\r?\n/g, " ");
  if (/[",]/.test(clean)) return `"${clean.replace(/"/g, '""')}"`;
  return clean;
}

export function outreachCsv(rows: ExportRow[]): string {
  const header = ["name", "company", "title", "fit", "duplicate", "evidence", "source_url", "personal_email", "subject", "body"];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(header.map((key) => csvCell(row[key as keyof ExportRow] || "")).join(","));
  }
  return lines.join("\n");
}
