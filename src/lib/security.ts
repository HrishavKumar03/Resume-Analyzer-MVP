// Security, fairness, privacy, and prompt-injection defense helpers.

const PROTECTED_ATTRIBUTE_PATTERNS: Array<{ term: string; pattern: RegExp }> = [
  { term: "age / date of birth", pattern: /\b(age|birth\s*date|dob|date\s+of\s+birth|young|old|millennial|gen\s*z)\b/i },
  { term: "gender / sex", pattern: /\b(gender|male|female|woman|man|pronouns?|pregnant|pregnancy|maternity|paternity)\b/i },
  { term: "race / ethnicity / nationality", pattern: /\b(race|ethnicity|ethnic|nationality|citizenship|national\s+origin|native\s+speaker)\b/i },
  { term: "religion", pattern: /\b(religion|religious|christian|muslim|hindu|jewish|sikh|church|mosque)\b/i },
  { term: "marital / family status", pattern: /\b(marital|married|single|children|kids|family\s+status)\b/i },
  { term: "disability / medical", pattern: /\b(disability|disabled|medical\s+history|health\s+condition|wheelchair)\b/i },
  { term: "postal / zip code proxy", pattern: /\b(zip\s*code|postal\s*code|neighborhood)\b/i },
];

export interface CriterionSafetyViolation {
  criterionKey: string;
  label: string;
  matchedTerm: string;
}

/**
 * Blocks criteria that target protected or sensitive attributes/proxies
 * per the Security & Privacy Gates in the project specification.
 */
export function validateCriteriaAgainstProtectedAttributes(
  criteria: Array<{ criterion_key: string; label: string; description: string }>
): CriterionSafetyViolation[] {
  const violations: CriterionSafetyViolation[] = [];
  for (const c of criteria) {
    const combined = `${c.criterion_key} ${c.label} ${c.description}`;
    for (const rule of PROTECTED_ATTRIBUTE_PATTERNS) {
      if (rule.pattern.test(combined)) {
        violations.push({
          criterionKey: c.criterion_key,
          label: c.label,
          matchedTerm: rule.term,
        });
        break;
      }
    }
  }
  return violations;
}

/**
 * Strips identifying header lines (Name, Email, Phone, LinkedIn, Address) before
 * sending resume text to the evidence extractor so identical evidence with
 * different names yields consistent results (fairness invariance).
 */
export function redactCandidateIdentityForExtraction(
  pageText: string,
  pageNumber: number
): string {
  const lines = pageText.split(/\r?\n/);
  const cleanedLines = lines.map((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    // Mask email and true phone patterns while never touching 4-digit year ranges (e.g. "2022 - 2025")
    let masked = line
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
      .replace(
        /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g,
        "[REDACTED_PHONE]"
      );

    // On page 1, the first 1-2 short header lines that don't mention skills/roles
    // typically hold the candidate's display name.
    if (
      pageNumber === 1 &&
      index <= 1 &&
      trimmed.length <= 60 &&
      !/\b(engineer|support|developer|experience|summary|skills|education|projects|sql|jira|ticket|documentation|work|years)\b/i.test(
        trimmed
      )
    ) {
      masked = "[CANDIDATE_HEADER_REDACTED]";
    }
    return masked;
  });

  return cleanedLines.join("\n");
}

/**
 * Neutralizes prompt-injection attempts inside untrusted resume text by escaping
 * delimiter tags before enclosing inside an untrusted data block.
 */
export function wrapUntrustedResumePages(
  pages: Array<{ page_number: number; section_label: string; extracted_text: string }>
): string {
  return pages
    .map((p) => {
      const redacted = redactCandidateIdentityForExtraction(
        p.extracted_text,
        p.page_number
      )
        .replace(/<\/?UNTRUSTED_RESUME_DATA>/gi, "[STRIPPED_TAG]")
        .replace(/<\/?PAGE>/gi, "[STRIPPED_TAG]");
      return `[PAGE ${p.page_number} | ${p.section_label}]\n${redacted}`;
    })
    .join("\n\n---\n\n");
}

/**
 * Sanitizes CSV cell values against spreadsheet formula injection (CWE-1236)
 * and escapes quotes cleanly.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Safe metadata sanitizer for audit logs so raw resume text or API keys
 * never leak into logs or audit_events.
 */
export function sanitizeAuditMetadata(
  meta: Record<string, unknown>
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(meta)) {
    if (/text|quote|secret|key|token|password|content|buffer/i.test(key)) {
      continue;
    }
    if (typeof val === "string" && val.length > 200) {
      safe[key] = `${val.slice(0, 197)}...`;
    } else {
      safe[key] = val;
    }
  }
  return safe;
}
