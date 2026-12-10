import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  agentTaskId,
  api,
  conversationId,
  postMessageMock,
  resetApi,
} from "./conversation-panel-test-support";

const { cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { ConversationMessageBox } = await import("./conversation-panel");
const { useConversation } = await import("./use-conversation");
const { groupFullText, readGroupFull } =
  await import("./concurrency-group-full");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const grillingId = "019e9a92-b432-73e8-9341-3519156fa412";
const planId = "019e9a92-b432-73e8-9341-3519156fa415";

const groupFullError = {
  value: {
    status: 409,
    code: "Scarn.ConcurrencyGroupFull",
    detail: "The concurrency group is full",
    meta: {
      group: { kind: "named", name: "_plan", scope: "work_item" },
      heldBy: grillingId,
      holders: [
        {
          taskId: grillingId,
          name: "Grilling #412",
          state: "running",
          href: `runs/tasks/${grillingId}`,
        },
        {
          taskId: planId,
          name: "Plan #415",
          state: "waiting",
          href: `runs/tasks/${planId}`,
        },
      ],
    },
  },
};

function Harness() {
  const data = useConversation(conversationId, { taskId: agentTaskId });
  return (
    <ConversationMessageBox
      data={data}
      agentName="Grill"
      alwaysOpen
      workItemLabel="SCARN-88"
    />
  );
}

const renderBox = () =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId="019e709b-574f-742c-8fda-00a1bcc71b9d"
      isMember
      permissions={["comments:write", "executions:write"]}
    >
      <Harness />
    </ProjectRouteProvider>,
  );

describe("groupFullText", () => {
  test("names every holder, its state and the group's place (decision 18)", () => {
    const full = readGroupFull(groupFullError);
    if (full === null) throw new Error("Not a full group");
    expect(groupFullText(full, "SCARN-88")).toBe(
      "Grilling #412 is running and Plan #415 is waiting in _plan on SCARN-88. Try again when one of them ends.",
    );
  });

  test("one holder: try again when it ends", () => {
    expect(
      groupFullText(
        {
          group: { kind: "named", name: "deploys", scope: null },
          holders: [
            {
              taskId: grillingId,
              name: null,
              state: "running",
              href: `runs/tasks/${grillingId}`,
            },
          ],
        },
        null,
      ),
    ).toBe("A Task is running in deploys. Try again when it ends.");
  });

  test("any other error isn't a full group", () => {
    expect(
      readGroupFull({ value: { status: 409, code: "Scarn.Conflict" } }),
    ).toBeNull();
  });
});

describe("the 409 above the composer", () => {
  beforeEach(() => {
    resetApi();
    api.status = "closed";
  });

  afterEach(() => {
    cleanup();
  });

  test("shows the group, its holders with links, and keeps the text", async () => {
    api.messageResponse = () => ({ data: null, error: groupFullError });
    const view = renderBox();
    const input = (await view.findByLabelText(
      "Message Grill",
    )) as HTMLTextAreaElement;

    fireEvent.change(input, { target: { value: "Also cover SSO" } });
    fireEvent.click(view.getByRole("button", { name: "Send reply" }));

    const notice = await view.findByTestId("group-full-notice");
    expect(notice.textContent).toContain(
      "Grilling #412 is running and Plan #415 is waiting in _plan on SCARN-88. Try again when one of them ends.",
    );
    expect(
      view.getByRole("link", { name: "Grilling #412" }).getAttribute("href"),
    ).toBe(`/tester/demo/runs/tasks/${grillingId}`);
    expect(
      view.getByRole("link", { name: "Plan #415" }).getAttribute("href"),
    ).toBe(`/tester/demo/runs/tasks/${planId}`);
    await waitFor(() => {
      expect(input.value).toBe("Also cover SSO");
    });
    expect(view.queryByTestId("conversation-local-message")).toBeNull();
    expect(
      notice.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(postMessageMock).toHaveBeenCalledTimes(1);
  });
});
