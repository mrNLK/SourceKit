/**
 * Recruiting contact lookup is personal email only.
 * Any other domain is withheld. There is no fallback to a work address.
 */

export const CONSUMER_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "fastmail.com",
  "hey.com",
  "aol.com",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "tutanota.com",
  "tuta.com",
  "duck.com",
] as const;

const CONSUMER = new Set<string>(CONSUMER_EMAIL_DOMAINS);

export type EmailClass = "personal" | "work" | "invalid";

export function emailDomain(address: string | null | undefined): string | null {
  if (!address) return null;
  const trimmed = address.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at !== trimmed.indexOf("@") || at === trimmed.length - 1) return null;
  const domain = trimmed.slice(at + 1);
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return null;
  return domain;
}

export function isConsumerDomain(domain: string | null | undefined): boolean {
  return !!domain && CONSUMER.has(domain.toLowerCase());
}

export function classifyEmail(address: string | null | undefined): EmailClass {
  const domain = emailDomain(address);
  if (!domain) return "invalid";
  return isConsumerDomain(domain) ? "personal" : "work";
}

/** Personal addresses only. Work and invalid addresses become null. */
export function personalEmailOrNull(address: string | null | undefined): string | null {
  if (!address || classifyEmail(address) !== "personal") return null;
  return address.trim().toLowerCase();
}

/**
 * Company mailboxes share a spend scope. Consumer mailboxes do not,
 * so one gmail.com user cannot see or consume another person's cap.
 */
export function spendScope(email: string | null | undefined, userId?: string | null): string {
  const domain = emailDomain(email);
  if (!domain) return userId ? `user:${userId}` : "user:unknown";
  if (isConsumerDomain(domain)) return `user:${email!.trim().toLowerCase()}`;
  return `company:${domain}`;
}
