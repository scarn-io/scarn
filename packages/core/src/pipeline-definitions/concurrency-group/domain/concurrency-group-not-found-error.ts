import { CoreValidationError } from "@scarn/core/lib/errors";

/** A step publish names a named concurrency group the project doesn't have, or has deleted (422). */
export class ConcurrencyGroupNotFoundError extends CoreValidationError {
  constructor(names: readonly string[]) {
    const quoted = names.map((name) => `"${name}"`).join(", ");
    super(
      `Concurrency group${names.length === 1 ? "" : "s"} ${quoted} ${names.length === 1 ? "does" : "do"} not exist in this project. Define ${names.length === 1 ? "it" : "them"} with defineConcurrencyGroup first.`,
      "CONCURRENCY_GROUP_NOT_FOUND",
      { names: [...names] },
    );
  }
}
