/** Finds likely secrets and personal data. Reports where, never the value. */
import { stripVTControlCharacters } from "node:util";
import { CONTROL_CHARACTERS } from "./html.mjs";

const SECRETS = [
  {
    kind: "private key",
    pattern: /-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----/gu,
  },
  {
    kind: "GitHub token",
    pattern: /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}/gu,
  },
  { kind: "GitLab token", pattern: /glpat-[A-Za-z0-9_-]{20,}/gu },
  {
    kind: "AWS access key",
    pattern: /(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/gu,
    ignore: ([key]) => key.endsWith("EXAMPLE"),
  },
  {
    kind: "AWS secret key",
    pattern:
      /secret_?access_?key["']?\s{0,5}[=:]\s{0,5}["']?[A-Za-z0-9/+]{40}/giu,
  },
  {
    kind: "Slack token",
    pattern:
      /xox[abeoprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{20,}|hooks\.slack\.com\/services\/T\w+\/B\w+\/\w+/gu,
  },
  { kind: "Anthropic API key", pattern: /sk-ant-[A-Za-z0-9_-]{20,}/gu },
  {
    kind: "OpenAI-style API key",
    pattern:
      /(?<![A-Za-z0-9])sk-(?:(?:proj|svcacct|admin|or-v1)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})/gu,
  },
  { kind: "Stripe key", pattern: /[rs]k_live_[A-Za-z0-9]{16,}/gu },
  { kind: "Google API key", pattern: /AIza[A-Za-z0-9_-]{35}/gu },
  { kind: "npm token", pattern: /npm_[A-Za-z0-9]{36}/gu },
  {
    kind: "JSON web token",
    pattern:
      /eyJ[A-Za-z0-9_-]{8,20000}\.eyJ[A-Za-z0-9_-]{8,20000}\.[A-Za-z0-9_-]{8,}/gu,
  },
  {
    kind: "Bearer credential",
    pattern: /\bbearer\s{1,5}([A-Za-z0-9._~+/=-]{16,})/giu,
    ignore: ([, value]) => !/\d/u.test(value),
  },
  {
    kind: "Basic credential",
    pattern:
      /authorization["']?\s{0,5}[=:]\s{0,5}["']?basic\s{1,5}[A-Za-z0-9+/=]{8,}/giu,
  },
  {
    kind: "password in a URL",
    pattern:
      /[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/?#:@]{0,200}:([^\s/?#@]{1,500})@/giu,
    ignore: ([, password]) => /^(?:[*•x]+|[$<{[%].*)$/iu.test(password),
  },
];

const PLACEHOLDER_USERS =
  /^(?:shared|runner|node|user|username|you|yourname|your-name|name|me|vscode|ubuntu|app|circleci|[.*…$<{[%].*)$/iu;
const PLACEHOLDER_DOMAINS =
  /(?:^|\.)(?:example\.(?:com|org|net)|example|test|invalid|localhost|local)$/iu;

const PERSONAL = [
  {
    kind: "email address",
    pattern:
      /([A-Za-z0-9._%+-]{1,64})@((?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24})(?![A-Za-z0-9-])/gu,
    ignore: ([, user, domain]) =>
      user === "git" ||
      PLACEHOLDER_DOMAINS.test(domain) ||
      /^\d+\.\d/u.test(domain) ||
      /\.(?:png|jpe?g|gif|svg|webp)$/iu.test(domain),
  },
  {
    kind: "home folder path with a user name",
    pattern:
      /(?:(?<![\w.])\/(?:Users|home)\/|[A-Za-z]:\\{1,2}Users\\{1,2})([^/\\\s"'<>:]{1,100})/gu,
    ignore: ([, user]) => PLACEHOLDER_USERS.test(user),
  },
  {
    kind: "setting that is named like a secret",
    pattern:
      /(?<![A-Za-z0-9])[A-Z0-9_]{0,60}(?:PASSWORD|SECRET|TOKEN|API_KEY)=["']?([^\s"']{8,})/gu,
    ignore: ([, value]) => /^(?:[*•x]+|[$<{[%].*)$/iu.test(value),
  },
];

function hasMatch({ pattern, ignore }, text) {
  if (!ignore) return text.search(pattern) !== -1;
  return text.matchAll(pattern).some((match) => !ignore(match));
}

function scan(text, detectors) {
  return text.split("\n").flatMap((raw, index) => {
    // Control characters can split a value that the page then shows whole.
    const visible = stripVTControlCharacters(raw).replace(
      CONTROL_CHARACTERS,
      "",
    );
    return detectors
      .filter(
        (detector) =>
          hasMatch(detector, raw) ||
          (visible !== raw && hasMatch(detector, visible)),
      )
      .map(({ kind }) => ({ line: index + 1, kind }));
  });
}

export function findSecrets(text) {
  return scan(text, SECRETS);
}

export function findPersonalData(text) {
  return scan(text, PERSONAL);
}
