/**
 * The automation authoring SDK: rules that start steps or pipelines when
 * something happens to a work item, compiled to an automation JSON document
 * with `defineAutomation`. Conditions are the pipeline condition helpers.
 */
export { defineAutomation, onEvent, attach, skip } from "./define-automation";
export { automationFromDocument } from "./from-document";
export { concat } from "./conversation";
export type { ConversationConcat } from "./conversation";
export { all, any, equal } from "../pipelines/conditions";
export type {
  AutomationConfig,
  AutomationDefinition,
  AutomationTarget,
  BarePipeline,
  BareStep,
  ChildEvent,
  EventContext,
  EventKeySpec,
  EventOf,
  EventSchedule,
  EventWorkItem,
  GitHubEnvelope,
  IntegrationConcurrencyLimit,
  IntegrationConcurrencySetting,
  IntegrationEventOptions,
  PipelineCall,
  Rule,
  RuleOptions,
  RuleRoute,
  RuleRoutesOptions,
  RuleTarget,
  RuleTargetArg,
  RuleToOptions,
  ScheduleConcurrencySetting,
  ScheduleOptions,
  ScheduleRuleTarget,
  ScopeOf,
  SlackEnvelope,
} from "./types";
export type {
  AutomationDocument,
  AutomationEvent,
  AutomationScope,
  AutomationSubject,
  GitHubAutomationEvent,
  ProjectAutomationEvent,
  ScheduleConcurrency,
  WorkItemAutomationEvent,
} from "../contracts/automation-document";
