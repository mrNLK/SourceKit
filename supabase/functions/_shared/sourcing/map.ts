import { personalEmailOrNull } from "./email.ts";
import type { EvidenceItem, SourcingPerson } from "./types.ts";

export interface ProviderHit {
  id?: string;
  full_name: string;
  headline?: string | null;
  current_title?: string | null;
  current_company?: string | null;
  location?: string | null;
  linkedin_url?: string | null;
  github_login?: string | null;
  emails?: string[] | null;
  summary?: string | null;
  profile_urls?: string[] | null;
}

function httpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function isLinkedIn(url: string): boolean {
  return /linkedin\.com/i.test(url);
}

/**
 * A profile link or headline is not an artifact.
 * Only a non-LinkedIn page with a written note becomes profile-origin evidence, which cannot rank as sourced evidence on its own.
 */
export function personFromProvider(hit: ProviderHit, index = 0): SourcingPerson {
  const urls = (hit.profile_urls || []).map(httpUrl).filter((url): url is string => !!url);
  const github = hit.github_login?.trim().toLowerCase() || null;
  if (github) urls.push(`https://github.com/${github}`);
  const artifactUrl = urls.find((url) => !isLinkedIn(url)) || null;
  const evidence: EvidenceItem[] = [];
  const note = (hit.summary || "").trim();
  if (artifactUrl && note) {
    evidence.push({
      id: `${hit.id || "hit"}-profile`,
      kind: github ? "open_source" : "shipped_system",
      summary: note,
      quote: note,
      sourceUrl: artifactUrl,
      origin: "profile",
    });
  }
  const personal = (hit.emails || []).map(personalEmailOrNull).find((email): email is string => !!email) || null;
  return {
    id: hit.id || `provider-${index}`,
    fullName: hit.full_name,
    headline: hit.headline,
    currentTitle: hit.current_title,
    currentCompany: hit.current_company,
    location: hit.location,
    linkedinUrl: hit.linkedin_url,
    githubLogin: github,
    email: personal,
    evidence,
  };
}
