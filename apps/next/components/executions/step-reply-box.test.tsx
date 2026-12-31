import { afterEach, describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import type { ConversationData } from "@/components/conversations/use-conversation";
import { installDom } from "@/tests/support/install-dom";
import {
  buildConversation,
  conversationId,
} from "./execution-detail-view-fixtures";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
} from "./execution-detail-view.test-helpers";

installDom();
Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

const { cleanup, fireEvent, render, within } =
  await import("@testing-library/react");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const { STEP_FOOTER_ID } = await import("./page-focus");
const { StepDraftsProvider, useStepDraft } = await import("./step-drafts");
const { StepReplyBox } = await import("./step-reply-box");

const OLD_ID = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa698");
const NEW_ID = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa752");
const LABEL = "Unsent reply from attempt #1";

const visit = buildVisit({
  id: NEW_ID,
  nodeId: "review",
  attemptNumber: 2,
  status: "waiting",
  conversationId: parseUuidV7(conversationId),
});
const run = buildRunExecution({
  id: "019e9a92-b432-73e8-9341-3519156fa696",
  runStatus: "waiting",
  attemptNumber: 2,
  attempts: [buildRunAttempt({ number: 1 }), buildRunAttempt({ number: 2 })],
  visits: [
    buildVisit({
      id: OLD_ID,
      nodeId: "review",
      status: "superseded",
      supersededInAttempt: 2,
      statusBeforeSuperseded: "waiting",
    }),
    visit,
  ],
});
const data = {
  conversation: buildConversation(),
  pending: null,
  localMessages: [],
} as unknown as ConversationData;

function WriteOnOldVisit() {
  const { setBody } = useStepDraft("reply", OLD_ID);
  return (
    <button
      type="button"
      onClick={() => {
        setBody("Both, please");
      }}
    >
      Write
    </button>
  );
}

const renderWithReplacedReply = () => {
  const view = render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId="019e709b-574f-742c-8fda-00a1bcc71b9d"
      isMember
      permissions={["comments:write"]}
    >
      <StepDraftsProvider>
        <WriteOnOldVisit />
        <div id={STEP_FOOTER_ID} tabIndex={-1}>
          <StepReplyBox
            run={run}
            visit={visit}
            data={data}
            agentName="Review"
          />
        </div>
      </StepDraftsProvider>
    </ProjectRouteProvider>,
  );
  expect(view.getByRole("status").textContent).toBe("");
  fireEvent.click(view.getByRole("button", { name: "Write" }));
  return view;
};

describe("a reply left on a visit a new attempt replaced", () => {
  afterEach(() => {
    cleanup();
  });

  test("is a named group that is announced, with text the keyboard can scroll", () => {
    const view = renderWithReplacedReply();
    expect(view.getByRole("status").textContent).toBe(LABEL);
    const group = within(view.getByRole("group", { name: LABEL }));
    expect(group.getByText("Both, please").tabIndex).toBe(0);
    for (const action of ["Continue writing", "Discard"]) {
      expect(
        group.getByRole("button", { name: `${action} ${LABEL}` }),
      ).toBeTruthy();
    }
  });

  test("continuing it moves the focus to the reply box", () => {
    const view = renderWithReplacedReply();
    fireEvent.click(view.getByRole("button", { name: /^Continue writing/ }));
    const input = view.getByLabelText("Message Review") as HTMLTextAreaElement;
    expect(input.value).toBe("Both, please");
    expect(document.activeElement).toBe(input);
  });

  test("discarding it keeps the focus at the end of the step", () => {
    const view = renderWithReplacedReply();
    const discard = view.getByRole("button", { name: /^Discard/ });
    discard.focus();
    fireEvent.click(discard);
    expect(view.queryByRole("group", { name: LABEL })).toBeNull();
    expect(document.activeElement?.id).toBe(STEP_FOOTER_ID);
  });
});
