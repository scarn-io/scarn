/**
 * The message for the Slack install callback's redirect back to settings
 * (`slack=connected|cancelled|error`, `slack_error=<reason>`).
 */
import type { FlashMessage } from "./project-integrations-panel";

const SLACK_ERROR_MESSAGES: Record<string, string> = {
  missing_params:
    "Slack redirected back without the expected parameters. Try again.",
  malformed: "The install link was malformed. Start again from settings.",
  signature_mismatch:
    "The install couldn't be verified. Start again from your project settings.",
  expired: "The install link expired before you finished. Start again.",
  invalid_payload: "The install link was invalid. Start again.",
  actor_mismatch:
    "The install was started by someone else. Start again from your own session.",
  replayed: "That install link was already used. Start again.",
  enterprise_install_unsupported:
    "Scarn can't be installed across an Enterprise Grid organization yet. Add it to a single workspace.",
  exchange_failed: "Slack didn't accept the install. Try again.",
  slack_error: "Slack reported an error during the install. Try again.",
};

export const slackInstallFlash = (
  params: Record<string, string | string[] | undefined>,
): FlashMessage | null => {
  const outcome = params["slack"];
  if (outcome === "connected") {
    return {
      severity: "success",
      text: "Slack connected. Choose the channels @scarn should answer in.",
    };
  }
  if (outcome === "cancelled") {
    return { severity: "info", text: "Slack install cancelled." };
  }
  if (outcome === "error") {
    const reason = params["slack_error"];
    return {
      severity: "error",
      text:
        typeof reason === "string"
          ? (SLACK_ERROR_MESSAGES[reason] ??
            `Could not connect Slack: ${reason}`)
          : "Could not connect Slack. Try again.",
    };
  }
  return null;
};

/**
 * The message after removing a project's Slack integration: when it was the
 * workspace's last one, Scarn also asked Slack to remove the app.
 */
export const slackUninstallFlash = (
  outcome: "confirmed" | "unconfirmed" | null,
): FlashMessage | null => {
  if (outcome === "confirmed") {
    return {
      severity: "success",
      text: "Slack disconnected. No other project used this workspace, so Scarn was removed from it.",
    };
  }
  if (outcome === "unconfirmed") {
    return {
      severity: "warning",
      text: "Slack disconnected, but Slack didn't confirm that Scarn was removed from the workspace. A workspace admin can remove it under Settings & administration › Manage apps.",
    };
  }
  return null;
};
