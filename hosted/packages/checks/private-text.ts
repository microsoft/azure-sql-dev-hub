// Check for a few common accidental pastes. Return only an editor
// position. Never keep a matching string in a report, diagnostic or exception.
export type TextKind = "source" | "prose";
const original = [
  /\bgh[pousr]_[a-z0-9]{20,}|\bgithub_pat_[a-z0-9_]{20,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
  /(?:;|\b)(?:password|pwd|accountkey|sharedaccesssignature)\s*=\s*[^;\s]{4,}/i,
  /[?&]sig=[^&\s]{10,}/i,
];
// Earlier snapshots must still pass all checks enforced when they were made.
export function originalContentAllowed(text: string) {
  return !original.some((pattern) => pattern.test(text));
}
const common = [
  ...original,
  /\bbearer[ \t]+[a-z0-9._~-]{12,}/i,
  // Match literal values in TS, shell examples and JSON. A variable reference
  // or a type declaration alone is not a pasted value.
  /\b(?:password|pwd|account[_-]?key|sharedaccesssignature|api[_-]?key|client[_-]?secret|secret|(?:access[_-]?|refresh[_-]?)?token)\b["'`]?\s*[:=]\s*["'`][^"'`\r\n]{4,}/i,
  // Raw URL parameters, and literal assignments at the start of a comment or shell line.
  /(?:^[ \t]*|[?&;]|(?:\/\/|\/\*|#)[ \t]*)(?:api[_-]?key|client[_-]?secret|secret|(?:access[_-]?|refresh[_-]?)?token)=[^&;\s"'`]{6,}/im,
];
// Briefs and model labels have no declarations. Include unquoted credentials written
// inline, even when they follow explanatory text.
const prose =
  /\b(?:password|pwd|account[_-]?key|sharedaccesssignature|secret|(?:access[_-]?|refresh[_-]?)?token|api[_-]?key|client[_-]?secret)\s*[:=]\s*\S{6,}/i;

export function possibleCredential(text: string, kind: TextKind = "source") {
  let index = kind === "prose" ? text.search(prose) : -1;
  for (const pattern of common) {
    const start = text.search(pattern);
    if (start >= 0 && (index < 0 || start < index)) index = start;
  }
  if (index < 0) return;
  let line = 1;
  let beginning = 0;
  for (let i = 0; i < index; i++) {
    const c = text[i];
    if (c === "\r" || c === "\n") {
      if (c !== "\n" || text[i - 1] !== "\r") line++;
      beginning = i + 1;
    }
  }
  return { line, column: index - beginning + 1 };
}
