import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  buildChat,
  chatApi,
  chatTaskPage,
  failWith,
  resetChatPage,
  serve,
  setHidden,
} from "./task-page-chat-test-support";

const { act, cleanup, render, waitFor } =
  await import("@testing-library/react");

describe("TaskPage polling a chat", () => {
  beforeEach(() => {
    resetChatPage();
  });

  afterEach(() => {
    jest.useRealTimers();
    cleanup();
  });

  const flush = async () => {
    await act(async () => {
      for (let index = 0; index < 5; index += 1) await Promise.resolve();
    });
  };

  const advance = async (ms: number) => {
    act(() => {
      jest.advanceTimersByTime(ms);
    });
    await flush();
  };

  const renderPolled = async () => {
    jest.useFakeTimers();
    render(await chatTaskPage(["comments:write"]));
    await flush();
    await flush();
    expect(chatApi.getCalls).toBe(1);
  };

  test("every 5s while queued or running", async () => {
    serve(buildChat({ state: "running" }));
    await renderPolled();

    await advance(4_999);
    expect(chatApi.getCalls).toBe(1);
    await advance(1);
    expect(chatApi.getCalls).toBe(2);

    serve(buildChat({ state: "queued" }));
    await advance(5_000);
    expect(chatApi.getCalls).toBe(3);
    await advance(5_000);
    expect(chatApi.getCalls).toBe(4);
  });

  for (const state of ["waiting", "failed", "ended"] as const) {
    test(`every 30s while ${state}`, async () => {
      serve(buildChat({ state }));
      await renderPolled();

      await advance(29_999);
      expect(chatApi.getCalls).toBe(1);
      await advance(1);
      expect(chatApi.getCalls).toBe(2);
    });
  }

  test("pauses while hidden and re-reads when visible again or on focus", async () => {
    serve(buildChat({ state: "running" }));
    await renderPolled();

    setHidden(true);
    await advance(20_000);
    expect(chatApi.getCalls).toBe(1);

    setHidden(false);
    act(() => {
      document.dispatchEvent(new window.Event("visibilitychange"));
    });
    await flush();
    expect(chatApi.getCalls).toBe(2);

    act(() => {
      window.dispatchEvent(new window.Event("focus"));
    });
    await flush();
    expect(chatApi.getCalls).toBe(3);
  });

  for (const status of [403, 404]) {
    test(`a ${String(status)} clears the chat and its reply box, and says why`, async () => {
      const view = await act(async () => render(await chatTaskPage()));
      await view.findAllByText("Where is auth handled?");

      chatApi.get = () => failWith(status, "NOPE");
      act(() => {
        window.dispatchEvent(new window.Event("focus"));
      });
      await waitFor(() => {
        expect(view.queryByText("Where is auth handled?")).toBeNull();
      });
      expect(view.queryByLabelText("Message Scarn")).toBeNull();
      expect(view.queryByTestId("task-chat-extras")).toBeNull();
      expect(view.getByTestId("chat-unavailable").textContent).toBe(
        status === 404
          ? "This conversation doesn't exist, or it was deleted."
          : "You don't have access to this conversation.",
      );
    });
  }
});
