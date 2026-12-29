/**
 * The automation language: what an automation document is (`./document`),
 * its cron and timezone rules, the publish-time validator and the `event.*`
 * reference types.
 */
export * from "./document";
export {
  validateAutomation,
  type AutomationCatalog,
  type AutomationValidationResult,
} from "./validate";
export { resolveEventReference } from "./event-refs";
