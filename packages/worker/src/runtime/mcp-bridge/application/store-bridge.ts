import type {
  StepBridgeStoreApplyRequest,
  StepBridgeStoreApplyResponse,
  StepBridgeStoreGetRequest,
  StepBridgeStoreGetResponse,
  StepBridgeStoreListRequest,
  StepBridgeStoreListResponse,
} from "@scarn/sdk/contracts/step-bridge";
import type {
  ProjectWorkLogger,
  TaskRunStoreApi,
  TaskRunWorkItemsApiResponse,
} from "../../../work/task-run/contracts/process-project-work-types";
import { relayToApi, type StepBridgeRelayResult } from "./step-bridge-relay";

/**
 * Answers a code step's `context.store` calls for one run (ADR 0036): each
 * call goes to the API's `/task-runs/:taskRunId/store-*` routes with the
 * run's claim token, which the step never sees. The API checks the step's
 * grants, the claiming user's permissions, the claim and the run's call
 * count; this only relays, with the API's status, `code`, `failures` and
 * `meta` on a refusal (see `step-bridge-relay.ts`). Each `apply` has
 * committed by the time it answers.
 *
 * Every call logs one task-log line, e.g.
 * `store: apply cache (2 written, 1 deleted) in 0.1s`. Lines carry the
 * namespace but never keys or values.
 */

const LOG_SCOPE = "step";

export type StoreBridgeResult = StepBridgeRelayResult;

export type StoreBridgeOptions = {
  taskRunId: string;
  claimToken: string;
  api: TaskRunStoreApi;
  logger?: ProjectWorkLogger | undefined;
  now?: (() => number) | undefined;
};

export class StoreBridge {
  private readonly taskRunId: string;
  private readonly claimToken: string;
  private readonly api: TaskRunStoreApi;
  private readonly logger: ProjectWorkLogger | undefined;
  private readonly now: () => number;

  constructor(options: StoreBridgeOptions) {
    this.taskRunId = options.taskRunId;
    this.claimToken = options.claimToken;
    this.api = options.api;
    this.logger = options.logger;
    this.now = options.now ?? Date.now;
  }

  async get(request: StepBridgeStoreGetRequest): Promise<StoreBridgeResult> {
    return await this.forward(
      `get ${request.namespace}`,
      () => this.api.getTaskRunStoreEntry({ ...request, ...this.claim() }),
      (body) =>
        (body as StepBridgeStoreGetResponse).entry === null
          ? "(missing)"
          : "(found)",
    );
  }

  async list(request: StepBridgeStoreListRequest): Promise<StoreBridgeResult> {
    return await this.forward(
      `list ${request.namespace}`,
      () => this.api.listTaskRunStoreEntries({ ...request, ...this.claim() }),
      (body) =>
        `(${String((body as StepBridgeStoreListResponse).items.length)} entries)`,
    );
  }

  async apply(
    request: StepBridgeStoreApplyRequest,
  ): Promise<StoreBridgeResult> {
    return await this.forward(
      `apply ${request.namespace}`,
      () => this.api.applyTaskRunStoreWrites({ ...request, ...this.claim() }),
      (body) => {
        const { written, deleted } = body as StepBridgeStoreApplyResponse;
        return `(${String(written.length)} written, ${String(deleted.length)} deleted)`;
      },
    );
  }

  private claim() {
    return { taskRunId: this.taskRunId, claimToken: this.claimToken };
  }

  private async forward(
    label: string,
    call: () => Promise<TaskRunWorkItemsApiResponse>,
    describe: (body: object) => string,
  ): Promise<StoreBridgeResult> {
    return await relayToApi({
      label: `store: ${label}`,
      call,
      describe,
      log: (message) =>
        this.logger?.log(LOG_SCOPE, message, { taskRunId: this.taskRunId }),
      now: this.now,
    });
  }
}
