/**
 * Key redaction for HTTP connections (ADR 0040, decision 7): every key
 * value, as sent and in its URL-encoded forms, is replaced before any text
 * reaches a tool result, an error or an echoed URL.
 */

export const REDACTED = "[redacted]";

export type Redactor = (text: string) => string;

const formsOf = (value: string): string[] => [
  value,
  encodeURIComponent(value),
  new URLSearchParams({ v: value }).toString().slice(2),
  JSON.stringify(value).slice(1, -1),
];

export const createRedactor = (secrets: readonly string[]): Redactor => {
  const forms = [
    ...new Set(secrets.filter((value) => value !== "").flatMap(formsOf)),
  ].sort((a, b) => b.length - a.length);
  if (forms.length === 0) return (text) => text;
  return (text) => {
    let redacted = text;
    for (const form of forms) {
      redacted = redacted.split(form).join(REDACTED);
    }
    return redacted;
  };
};
