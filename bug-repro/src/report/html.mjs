import { stripVTControlCharacters } from "node:util";

const ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
// eslint-disable-next-line no-control-regex
export const CONTROL_CHARACTERS = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/gu;
const COLLAPSE_AFTER_LINES = 40;
const MAX_LINES = 2000;
const MAX_CHARACTERS = 200_000;

export function escapeHtml(text) {
  return text
    .replace(CONTROL_CHARACTERS, "")
    .replace(/[&<>"']/gu, (character) => ENTITIES[character]);
}

/** Escaped text, with `backticks` shown as code. */
export function prose(text) {
  return escapeHtml(text).replace(/`([^`\n]+)`/gu, "<code>$1</code>");
}

function visibleLine(raw) {
  const line = stripVTControlCharacters(raw).replace(/\r+$/u, "");
  // A lone carriage return redraws the line, as progress bars do.
  return line.slice(line.lastIndexOf("\r") + 1);
}

function terminalLine(line) {
  const text = escapeHtml(line);
  if (/^\$ /u.test(line)) return `<b>${text}</b>`;
  const exit = /^\[?exit (\d+)\]?$/u.exec(line);
  if (!exit) return text;
  return `<span class="${exit[1] === "0" ? "exit" : "exit failed"}">${text}</span>`;
}

/** Terminal text as HTML, shortened when a page couldn't show it all. */
export function terminal(text) {
  const all = text.trimEnd().split("\n");
  const lines = [];
  let characters = 0;
  let cut = false;
  for (const raw of all) {
    if (lines.length === MAX_LINES || characters >= MAX_CHARACTERS) break;
    const line = visibleLine(raw);
    const visible = line.slice(0, MAX_CHARACTERS - characters);
    cut ||= visible.length < line.length;
    characters += visible.length + 1;
    lines.push(terminalLine(visible));
  }
  return {
    html: lines.join("\n"),
    lineCount: all.length,
    cut: cut || lines.length < all.length,
    long: all.length > COLLAPSE_AFTER_LINES || characters > 8000,
  };
}
