type FlashMessage = {
  severity: "success" | "info" | "warning" | "error";
  text: string;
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
