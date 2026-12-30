import { GITHUB_AUTOMATION_EVENTS } from "../../automations/events";
import { Auth } from "../auth";
import { Http } from "../backend";
import { defineConnector } from "../define-connector";
import { githubAppTools } from "../tools/github-app.tools";
import { operations } from "./github-app.operations";

type GitHubEventShortName<E extends string> =
  E extends `integrations.github.${infer Name}` ? Name : never;

type GitHubAppEvents = {
  readonly [E in (typeof GITHUB_AUTOMATION_EVENTS)[number] as GitHubEventShortName<E>]: E;
};

const events = Object.fromEntries(
  GITHUB_AUTOMATION_EVENTS.map((event) => [
    event.slice("integrations.github.".length),
    event,
  ]),
) as GitHubAppEvents;

/**
 * GitHub's REST API (https://docs.github.com/en/rest) as the project's
 * GitHub App installation (ADR 0043), served as MCP by the relay. There's
 * nothing to connect beyond installing the App: the relay signs each call
 * with an installation token narrowed to the call's repo and to the one
 * permission the operation needs. It also offers the GitHub webhook events
 * the App delivers, e.g. `githubApp.events.issues`.
 */
export const githubAppConnector = defineConnector({
  id: "github-app",
  label: "GitHub App",
  description:
    "Act as the project's GitHub App: check runs, commit statuses, pull requests, issues and Actions runs, and start automations on GitHub webhook events.",
  backend: Http.api({ baseUrl: "https://api.github.com", operations }),
  auth: { app: Auth.githubApp() },
  events,
  tools: githubAppTools,
});
