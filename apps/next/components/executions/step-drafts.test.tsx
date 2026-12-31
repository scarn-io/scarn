import { afterEach, describe, expect, test } from "bun:test";
import { useState } from "react";
import { installDom } from "@/tests/support/install-dom";

installDom();

const { act, cleanup, fireEvent, render, renderHook } =
  await import("@testing-library/react");
const { StepDraftsProvider, useQuoteInDraft, useStepDraft } =
  await import("./step-drafts");

type Outcome = { ok: true } | { ok: false; error: string };

const VISIT_ID = "019e9a92-b432-73e8-9341-3519156fa698";

const renderDraft = () => {
  const { result } = renderHook(
    () => ({
      steer: useStepDraft("steer", VISIT_ID),
      quote: useQuoteInDraft(VISIT_ID),
    }),
    { wrapper: StepDraftsProvider },
  );
  act(() => {
    result.current.steer.setBody("Use the v2 API");
  });
  return result;
};

const startSend = (result: ReturnType<typeof renderDraft>) => {
  let settle: (outcome: Outcome) => void = () => {};
  act(() => {
    void result.current.steer.send(
      () =>
        new Promise<Outcome>((resolve) => {
          settle = resolve;
        }),
    );
  });
  return (outcome: Outcome) =>
    act(async () => {
      settle(outcome);
      await Promise.resolve();
    });
};

describe("sending a step draft", () => {
  afterEach(() => {
    cleanup();
  });

  test("runs one request at a time, and drops the draft once it succeeds", async () => {
    const result = renderDraft();
    const settle = startSend(result);
    expect(result.current.steer.draft.sending).toBe(true);

    let second = 0;
    act(() => {
      void result.current.steer.send(() => {
        second += 1;
        return Promise.resolve({ ok: true });
      });
    });
    expect(second).toBe(0);

    await settle({ ok: true });
    expect(result.current.steer.draft).toMatchObject({
      open: false,
      body: "",
      sending: false,
    });
  });

  test("keeps text that changed while it was being sent", async () => {
    const result = renderDraft();
    const settle = startSend(result);
    act(() => {
      result.current.steer.setBody("Use the v3 API");
    });
    await settle({ ok: true });
    expect(result.current.steer.draft).toMatchObject({
      body: "Use the v3 API",
      sending: false,
    });
  });

  test("offers no quoting until the send has settled", async () => {
    const result = renderDraft();
    const settle = startSend(result);
    expect(result.current.quote).toBeUndefined();

    await settle({ ok: false, error: "Not now" });
    expect(result.current.steer.draft.error).toBe("Not now");
    act(() => {
      result.current.quote?.("v1 client");
    });
    expect(result.current.steer.draft).toMatchObject({
      quote: "v1 client",
      error: "",
    });
  });
});

test("text typed as soon as the composer appears shows at once", async () => {
  function Composer() {
    const { draft, setBody } = useStepDraft("reply", VISIT_ID);
    return (
      <input
        aria-label="Reply"
        value={draft.body}
        onChange={(event) => {
          setBody(event.target.value);
        }}
      />
    );
  }
  let show = () => {};
  function Page() {
    const [shown, setShown] = useState(false);
    show = () => {
      setShown(true);
    };
    return shown ? <Composer /> : null;
  }
  const view = render(<Page />, { wrapper: StepDraftsProvider });
  const appeared = new Promise<void>((resolve) => {
    new MutationObserver((_, observer) => {
      observer.disconnect();
      resolve();
    }).observe(view.container, { childList: true, subtree: true });
  });
  const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  show();
  await appeared;
  environment.IS_REACT_ACT_ENVIRONMENT = true;

  const input = view.getByLabelText("Reply") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Both, please" } });
  expect(input.value).toBe("Both, please");
});
