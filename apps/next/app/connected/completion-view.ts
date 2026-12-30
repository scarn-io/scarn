import { connectorById } from "@scarn/sdk/connectors";

type CompletionQuery = Record<string, string | string[] | undefined>;

const hasControlCharacter = (value: string): boolean =>
  Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });

const safeBackLink = (value: string | undefined, service: string): string => {
  if (
    !value ||
    value.length > 2048 ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  )
    return "/dashboard";
  try {
    const url = new URL(value, "https://scarn.invalid");
    if (
      url.origin !== "https://scarn.invalid" ||
      !/^\/(?:[^/]+\/[^/]+\/)?settings\/connections$/.test(url.pathname)
    )
      return "/dashboard";
    return `${url.pathname}?${new URLSearchParams({ service })}`;
  } catch {
    return "/dashboard";
  }
};

/** A receipt only: provider approval is not confirmation of a managed connection. */
export function completionView(query: CompletionQuery) {
  const raw = typeof query["service"] === "string" ? query["service"] : "";
  const custom =
    /^custom-[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      raw,
    );
  const connector = connectorById(raw);
  const service =
    raw === "atlassian"
      ? "jira"
      : connector || custom || ["jira", "bitbucket", "mcp"].includes(raw)
        ? raw
        : "mcp";
  const name =
    raw === "jira"
      ? "Jira & Confluence"
      : raw === "bitbucket"
        ? "Bitbucket"
        : (connector?.label ??
          (custom ? "Your custom MCP server" : "The service"));
  const message =
    query["reason"] === "no_repositories" && service === "github-app"
      ? "GitHub was installed, but no repositories were selected. Return to Connections to choose repositories before connecting this project."
      : query["reason"] === "cancelled"
        ? `${name} sign-in was cancelled. Return to Connections if you want to try again.`
        : query["status"] === "ok"
          ? `${name} sign-in completed. Return to Connections to check its current status and finish any setup.`
          : query["status"] === "pending"
            ? `${name} sign-in was submitted. Return to Connections to check its status and confirm the connection if it is awaiting confirmation.`
            : `We couldn't complete this connection. Return to Scarn and try again from Connections.`;
  return {
    message,
    backTo: safeBackLink(
      typeof query["backTo"] === "string" ? query["backTo"] : undefined,
      service,
    ),
  };
}
