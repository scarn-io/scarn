import { CoreError } from "@scarn/core/lib/errors";
import type {
  ConcurrencyGroupKind,
  ConcurrencyGroupPer,
} from "./concurrency-group-entity";

/**
 * A group's `per` can't change while live Tasks hold it (409): their
 * memberships are keyed in the old scope and wouldn't count in the new one.
 */
export class ConcurrencyGroupScopeChangedError extends CoreError {
  constructor(input: {
    kind: ConcurrencyGroupKind;
    name: string;
    from: ConcurrencyGroupPer;
    to: ConcurrencyGroupPer;
    liveTasks: number;
  }) {
    const tasks =
      input.liveTasks === 1
        ? "1 live Task holds"
        : `${String(input.liveTasks)} live Tasks hold`;
    super({
      code: "CONCURRENCY_GROUP_SCOPE_CHANGED",
      message: `Concurrency group ${input.kind}:${input.name} can't change per from "${input.from}" to "${input.to}" while ${tasks} it. Wait for them to end or cancel them first.`,
      status: 409,
      meta: { ...input },
    });
  }
}
