/**
 * `automationFromDocument`: an automation given as its compiled JSON document
 * rather than as `defineAutomation` code. Build and push treat the result
 * like a `defineAutomation` result and compile the document as-is. Rendered
 * custom setups use it, since there is no compiler from a document back to
 * `defineAutomation` code.
 */
import type { AutomationDocument } from "../contracts/automation-document";
import { AuthoringError } from "../pipelines/errors";
import { captureSite } from "../pipelines/source";
import type { AutomationDefinition } from "./types";

export function automationFromDocument(
  document: AutomationDocument,
): AutomationDefinition {
  const { key, scope } = document as { key?: unknown; scope?: unknown };
  if (typeof key !== "string") {
    throw new AuthoringError("automationFromDocument: the document has no key");
  }
  if (scope !== "workItem" && scope !== "project") {
    throw new AuthoringError(
      `automationFromDocument "${key}": scope must be "workItem" or "project"`,
    );
  }
  const site = captureSite();
  return {
    _tag: "automation_document",
    key,
    scope,
    document: structuredClone(document),
    sourceMap: { "": site ?? { file: "<unknown>", line: 0, column: 0 } },
  };
}
