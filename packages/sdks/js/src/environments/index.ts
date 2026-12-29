export * from "./define-environment";
export {
  Env,
  type EnvEntry,
  type EnvInherit,
  type EnvRecord,
  type EnvSecret,
  type EnvValue,
} from "../steps/env";
export {
  Runtime,
  type DevcontainerRuntimeSpec,
  type HostRuntimeSpec,
  type ImageRuntimeSpec,
  type ManagedRuntimeSpec,
  type RuntimeSpec,
} from "../steps/runtime";
export { isEnvironmentHandle } from "./is-environment-handle";
export type {
  EnvironmentInputsProxy,
  EnvironmentInputsSchema,
} from "./environment-inputs";
