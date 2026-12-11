/**
 * The automation authoring SDK: rules that start steps or pipelines when
 * something happens to a work item, compiled to an automation JSON document
 * with `defineAutomation`. Conditions are the pipeline condition helpers.
 */
export { defineAutomation, onEvent, attach, skip } from "./define-automation";
export type {
  AutomationConfig,
  AutomationDefinition,
  AutomationTarget,
  BarePipeline,
  BareStep,
  ChildEvent,
  EventContext,
  EventOf,
  EventSchedule,
  EventSlackMention,
  EventSlackThread,
  EventWorkItem,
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
  SlackMentionRuleTarget,
} from "./types";
export type {
  AutomationDocument,
  AutomationEvent,
  AutomationScope,
  AutomationSubject,
  ProjectAutomationEvent,
  ScheduleConcurrency,
  WorkItemAutomationEvent,
} from "../contracts/automation-document";
