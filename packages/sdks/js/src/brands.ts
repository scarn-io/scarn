/**
 * The symbol keys that brand SDK values. Each is a registered symbol
 * (`Symbol.for`), so values built by another copy of `@scarn/sdk` carry the
 * same key and shape checks still recognise them. Being symbols, they stay
 * out of autocomplete and object literals can't forge them by accident.
 *
 * This module imports nothing, so shape checks can use it without pulling in
 * the rest of the SDK.
 */

/** What kind of SDK value this is: `"pipeline_document"`, `"pipeline_target"`, ... */
export const TAG: unique symbol = Symbol.for("scarn.tag");

/** The grant a step feature gives the step's Tasks. */
export const GRANT: unique symbol = Symbol.for("scarn.grant");

/** Marks `Features.grantRequests()`. */
export const GRANT_REQUESTS: unique symbol = Symbol.for("scarn.grantRequests");
