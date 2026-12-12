/** A queued chat says whether a machine can pick it up; a running one doesn't ask. */
import { afterEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom({ url: "https://app.scarn.io/" });
Object.defineProperty(dom.window.document, "hidden", {
  configurable: true,
  get: () => false,
});

const state = {
  presence: "offline" as "online" | "offline" | "unknown",
  reads: 0,
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        "setup-status": {
          get: () => {
            state.reads += 1;
            return Promise.resolve({
              data: {
                project: { createdAt: null, origin: null },
                presence: state.presence,
                mine: [],
                others: { online: 0 },
                firstPipelinePublished: false,
              },
              error: null,
            });
          },
        },
      }),
    },
  }),
}));

const { cleanup, render } = await import("@testing-library/react");
const { ChatStatusLine } = await import("./chat-status");

const conversation = (state: string) =>
  ({
    projectId: "019e9a92-b432-73e8-9341-3519156fa900",
    state,
  }) as unknown as Parameters<typeof ChatStatusLine>[0]["conversation"];

describe("ChatStatusLine", () => {
  afterEach(() => {
    cleanup();
    state.reads = 0;
  });

  test("a queued chat on an offline project says to run scarn work", async () => {
    state.presence = "offline";
    const view = render(
      <ChatStatusLine
        conversation={conversation("queued")}
        agentName="Scarn"
      />,
    );
    expect(
      await view.findByText(/No machine is online for this project/),
    ).toBeTruthy();
  });

  test("a running chat doesn't read presence", () => {
    render(
      <ChatStatusLine
        conversation={conversation("running")}
        agentName="Scarn"
      />,
    );
    expect(state.reads).toBe(0);
  });
});
