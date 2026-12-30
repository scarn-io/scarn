import { CoreError } from "@scarn/core/lib/errors";

/** Sharing is disabled because the content origin or share secret is unset. */
export class ArtifactSharingDisabledError extends CoreError {
  constructor() {
    super({
      code: "ARTIFACT_SHARING_DISABLED",
      message:
        "Artifact sharing is disabled: SCARN_ARTIFACT_CONTENT_URL and ARTIFACT_SHARE_SECRET must both be set",
      status: 409,
    });
  }
}

/** Only a `ready`, unexpired bundle can be shared. */
export class ArtifactBundleNotShareableError extends CoreError {
  constructor(
    bundleId: string,
    reason: "not_ready" | "expired",
    meta?: Record<string, unknown>,
  ) {
    super({
      code:
        reason === "expired"
          ? "ARTIFACT_BUNDLE_EXPIRED"
          : "ARTIFACT_BUNDLE_NOT_READY",
      message:
        reason === "expired"
          ? `Artifact bundle ${bundleId} has expired and cannot be shared`
          : `Artifact bundle ${bundleId} is not ready and cannot be shared`,
      status: 409,
      meta: { bundleId, ...meta },
    });
  }
}
