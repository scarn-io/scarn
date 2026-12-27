/**
 * Healthchecks.io's Management API v3, written by hand from its docs
 * (https://healthchecks.io/docs/api/). Healthchecks.io publishes no MCP
 * server, so the relay serves these operations as MCP (ADR 0040).
 *
 * A read-only API key works for `list_checks`, `get_check`,
 * `list_check_flips` and `list_badges`; the rest need a read-write key.
 */
import type { HttpOperation } from "../http-operations";

const checkId = {
  type: "string",
  description:
    "The check's UUID, or its `unique_key` when the connection uses a read-only API key.",
} as const;

const checkUuid = {
  type: "string",
  description: "The check's UUID (needs a read-write API key).",
} as const;

export const operations: readonly HttpOperation[] = [
  {
    name: "list_checks",
    description:
      "Lists the project's checks with their status (new, up, grace, down or paused), schedule and last ping. Filter by slug or by one or more tags.",
    method: "GET",
    path: "/checks/",
    params: {
      query: {
        slug: {
          type: "string",
          description: "Only checks with this slug.",
        },
        tag: {
          type: "array",
          items: { type: "string" },
          description: "Only checks carrying every one of these tags.",
        },
      },
    },
  },
  {
    name: "get_check",
    description:
      "Gets one check: its name, tags, description, status, schedule or timeout, grace period and last and next expected ping.",
    method: "GET",
    path: "/checks/{checkId}",
    params: { path: { checkId } },
  },
  {
    name: "list_check_pings",
    description:
      "Lists the pings a check has received, newest first: each ping's type (start, success, fail, log), time, duration and number `n`.",
    method: "GET",
    path: "/checks/{checkId}/pings/",
    params: { path: { checkId: checkUuid } },
  },
  {
    name: "get_ping_body",
    description:
      "Gets the logged body of one ping (for example a job's output), as plain text. `n` is the ping's number from list_check_pings.",
    method: "GET",
    path: "/checks/{checkId}/pings/{n}/body",
    params: {
      path: {
        checkId: checkUuid,
        n: { type: "integer", description: "The ping's number." },
      },
    },
  },
  {
    name: "list_check_flips",
    description:
      "Lists a check's status changes (flips between up and down), newest first. Filter by the last N seconds, or by a start and end UNIX time.",
    method: "GET",
    path: "/checks/{checkId}/flips/",
    params: {
      path: { checkId },
      query: {
        seconds: {
          type: "integer",
          description: "Only flips from the last this many seconds.",
        },
        start: {
          type: "integer",
          description: "Only flips newer than this UNIX timestamp.",
        },
        end: {
          type: "integer",
          description: "Only flips older than this UNIX timestamp.",
        },
      },
    },
  },
  {
    name: "list_channels",
    description:
      "Lists the project's notification integrations (email, Slack, SMS and so on), with each one's id, name and kind.",
    method: "GET",
    path: "/channels/",
  },
  {
    name: "list_badges",
    description:
      "Lists the project's status badge URLs per tag, plus the `*` entry for the status of every check in the project.",
    method: "GET",
    path: "/badges/",
  },
  {
    name: "pause_check",
    description:
      "Pauses monitoring of a check without deleting it, so it sends no alerts until it is pinged or resumed.",
    method: "POST",
    path: "/checks/{checkId}/pause",
    params: { path: { checkId: checkUuid } },
  },
  {
    name: "resume_check",
    description:
      "Resumes monitoring of a paused check, which then goes into the `new` state. Fails with 409 when the check isn't paused.",
    method: "POST",
    path: "/checks/{checkId}/resume",
    params: { path: { checkId: checkUuid } },
  },
];
