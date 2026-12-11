import { DEFAULT_CAPS, type SpendStatus } from "@/lib/sourcing-policy";
import type { SourcedCandidate } from "@/services/candidateSources";

export const SAMPLE_SPEND: SpendStatus = {
  available: true,
  companyKey: "harbor.example",
  user: { searchUsd: 0.04, emailCredits: 2, firecrawlCredits: 0 },
  company: { searchUsd: 12.4, emailCredits: 6, firecrawlCredits: 0 },
  caps: DEFAULT_CAPS,
};

export const SAMPLE_SAVED: SourcedCandidate[] = [
  {
    id: "saved-mina",
    full_name: "Mina Alvarez",
    current_title: "Staff engineer",
    current_company: "Northwind",
    location: "Austin",
    summary: "Shipped the payments ledger used by merchants. Repository: https://github.com/northwind-sample/ledger",
    linkedin_url: "https://www.linkedin.com/in/mina-alvarez-sample",
    github_login: "mina-sample",
    emails: [],
    profile_urls: ["https://github.com/northwind-sample/ledger"],
    providers: ["github"],
    sourcing_score: 0,
  },
];

export const SAMPLE_RESULTS: SourcedCandidate[] = [
  { ...SAMPLE_SAVED[0], id: "fresh-mina" },
  {
    id: "chris",
    full_name: "Chris Adeyemi",
    current_title: "Research engineer",
    current_company: "Lumen Lab",
    location: "Seattle",
    summary: "Author of a retrieval paper used in a support tool: https://arxiv.org/abs/2401.00001",
    linkedin_url: "https://www.linkedin.com/in/chris-adeyemi-sample",
    emails: [],
    profile_urls: ["https://arxiv.org/abs/2401.00001"],
    providers: ["exa"],
    sourcing_score: 0,
  },
  {
    id: "elena",
    full_name: "Elena Voss",
    current_title: "Chief executive officer",
    current_company: "Brightpath",
    location: "Denver",
    summary: "Founded Brightpath and shipped a clinic scheduling product before the company shut down in 2025. Patent US10123456: https://patents.google.com/patent/US10123456",
    linkedin_url: "https://www.linkedin.com/in/elena-voss-sample",
    emails: [],
    profile_urls: ["https://patents.google.com/patent/US10123456"],
    providers: ["exa"],
    sourcing_score: 0,
  },
  {
    id: "pat",
    full_name: "Pat Nguyen",
    current_title: "Senior software engineer",
    current_company: "Otherco",
    headline: "Senior software engineer at Otherco",
    summary: "12 years of experience across well known companies.",
    linkedin_url: "https://www.linkedin.com/in/pat-nguyen-sample",
    emails: [],
    profile_urls: ["https://www.linkedin.com/in/pat-nguyen-sample"],
    providers: ["harmonic"],
    sourcing_score: 0,
  },
];
