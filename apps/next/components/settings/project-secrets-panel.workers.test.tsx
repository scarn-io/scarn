import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ProjectSecretContract } from "@scarn/core/secrets/secret/contracts/project-secret-contracts";
import {
  parseUuidV7,
  type ProjectSecretUsageContract,
} from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";
import {
  apiState,
  buildSecret,
  installProjectSecretsApiMock,
  PROJECT_ID,
  resetApiState,
} from "./project-secrets-panel-test-support";

/**
 * The "Workers" and "Last sent" columns and the worker access dialogs of
 * `ProjectSecretsPanel`, split from `project-secrets-panel.test.tsx` to keep
 * each file under the `max-lines` limit.
 */
installDom();
installProjectSecretsApiMock();

const { act, cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");

/** Lets the member list request (made when a secret has been sent) finish. */
const settleMembers = () => act(() => Promise.resolve());
const { ProjectSecretsPanel } = await import("./project-secrets-panel");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const ADMIN = ["secrets:read", "secrets:write"];
const SECOND_ID = "0198f2c4-0000-7000-8000-000000000002";
const SENDER_ID = parseUuidV7("0198f2c4-0000-7000-8000-0000000000bb");
const WORKER_WARNING = /Workers of anyone with the Write or Admin role/;
const RELAY_NOTE = /already uses this secret through the relay/;

const DATADOG_USAGE: ProjectSecretUsageContract = {
  secretName: "DATADOG_API_KEY",
  usedBy: [
    {
      kind: "connection",
      connectionId: parseUuidV7("0198f2c4-0000-7000-8000-0000000000cc"),
      name: "datadog",
      label: "Datadog",
      connectorId: "datadog",
      url: "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp",
      fields: ["apiKey"],
    },
  ],
};

const renderPanel = (
  secrets: ProjectSecretContract[],
  permissions: string[] = ADMIN,
  usages: ProjectSecretUsageContract[] = [],
) =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={permissions}
    >
      <ProjectSecretsPanel
        projectId={PROJECT_ID}
        initialSecrets={secrets}
        usages={usages}
      />
    </ProjectRouteProvider>,
  );

const dialog = (view: ReturnType<typeof render>) =>
  within(view.getByRole("dialog"));

const row = (view: ReturnType<typeof render>, name: string) =>
  within(view.getByRole("row", { name: `Secret ${name}` }));

const sentSecret = () =>
  buildSecret({
    id: SECOND_ID,
    name: "DATABASE_URI",
    lastFour: "5432",
    sendToWorkers: true,
    lastSent: {
      at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      userId: SENDER_ID,
      machineId: "machine-1",
      machineName: "alice-mbp",
    },
  });

describe("ProjectSecretsPanel worker access", () => {
  beforeEach(resetApiState);

  afterEach(() => {
    cleanup();
  });

  test("shows Workers and Last sent, naming the sender and machine", async () => {
    apiState.members = [
      {
        userId: SENDER_ID,
        username: "alice",
        image: null,
        role: "write",
        permissions: [],
      },
    ];
    const view = renderPanel([sentSecret(), buildSecret()]);

    expect(view.getByRole("columnheader", { name: "Workers" })).toBeTruthy();
    expect(view.getByRole("columnheader", { name: "Last sent" })).toBeTruthy();
    const sent = row(view, "DATABASE_URI");
    expect(sent.getByText("Can be sent")).toBeTruthy();
    expect(
      await sent.findByText((_, element) =>
        element?.tagName === "P"
          ? /2 hours ago · alice · alice-mbp/.test(element.textContent)
          : false,
      ),
    ).toBeTruthy();
    const never = row(view, "DATADOG_API_KEY");
    expect(never.getByText("Relay only")).toBeTruthy();
    expect(never.getAllByText("—").length).toBeGreaterThan(0);
  });

  test("an unknown sender or machine still shows the delivery", async () => {
    const secret = sentSecret();
    const lastSent = secret.lastSent && {
      ...secret.lastSent,
      machineName: null,
    };
    const view = renderPanel([{ ...secret, lastSent }]);
    await settleMembers();

    expect(
      row(view, "DATABASE_URI").getByText(/Someone · unknown machine/),
    ).toBeTruthy();
  });

  test("members without secrets:write see the columns read-only", async () => {
    const view = renderPanel([sentSecret()], ["secrets:read"]);
    await settleMembers();

    expect(row(view, "DATABASE_URI").getByText("Can be sent")).toBeTruthy();
    expect(
      view.queryByRole("button", {
        name: "Change worker access for DATABASE_URI",
      }),
    ).toBeNull();
  });

  test("the add dialog sends sendToWorkers only when checked", async () => {
    apiState.createResult = {
      data: buildSecret({ id: SECOND_ID, name: "NPM_TOKEN" }),
      error: null,
    };
    const view = renderPanel([]);

    fireEvent.click(view.getByRole("button", { name: "Add secret" }));
    const checkbox = dialog(view).getByRole<HTMLInputElement>("checkbox", {
      name: "Can be sent to workers",
    });
    expect(checkbox.checked).toBe(false);
    expect(dialog(view).queryByText(WORKER_WARNING)).toBeNull();
    fireEvent.click(checkbox);
    expect(dialog(view).getByText(WORKER_WARNING)).toBeTruthy();
    fireEvent.change(dialog(view).getByLabelText("Name"), {
      target: { value: "NPM_TOKEN" },
    });
    fireEvent.change(dialog(view).getByLabelText("Value"), {
      target: { value: "npm-9f2a" },
    });
    fireEvent.click(dialog(view).getByRole("button", { name: "Save secret" }));

    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    expect(apiState.createCalls[0]?.body).toEqual({
      name: "NPM_TOKEN",
      value: "npm-9f2a",
      sendToWorkers: true,
    });
  });

  test("turns worker access on with the warning and the relay note", async () => {
    apiState.updateResult = {
      data: buildSecret({ sendToWorkers: true }),
      error: null,
    };
    const view = renderPanel([buildSecret()], ADMIN, [DATADOG_USAGE]);

    fireEvent.click(
      view.getByRole("button", {
        name: "Change worker access for DATADOG_API_KEY",
      }),
    );
    expect(dialog(view).getByText(RELAY_NOTE).textContent).toContain(
      "The Datadog connection already uses",
    );
    const save = dialog(view).getByRole<HTMLButtonElement>("button", {
      name: "Save",
    });
    expect(save.disabled).toBe(true);
    fireEvent.click(
      dialog(view).getByRole("checkbox", { name: "Can be sent to workers" }),
    );
    expect(dialog(view).getByText(WORKER_WARNING)).toBeTruthy();
    fireEvent.click(save);

    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    expect(apiState.updateCalls).toEqual([
      {
        secretId: "0198f2c4-0000-7000-8000-000000000001",
        body: { sendToWorkers: true },
      },
    ]);
    const updated = within(
      view.getByRole("row", { name: "Secret DATADOG_API_KEY", hidden: true }),
    );
    expect(updated.getByText("Can be sent")).toBeTruthy();
    expect(
      view.getByText("DATADOG_API_KEY can now be sent to workers."),
    ).toBeTruthy();
  });

  test("a secret no connection uses has no relay note", () => {
    const view = renderPanel([buildSecret()]);

    fireEvent.click(
      view.getByRole("button", {
        name: "Change worker access for DATADOG_API_KEY",
      }),
    );
    expect(dialog(view).queryByText(RELAY_NOTE)).toBeNull();
  });
});
