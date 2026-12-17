import { afterEach, describe, expect, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom();
const { cleanup, render } = await import("@testing-library/react");
const { createTheme, ThemeProvider } = await import("@mui/material/styles");
const { TaskStatusChip, TASK_STATUS_LABELS } = await import("./task-labels");

const theme = createTheme({
  palette: {
    warning: { main: "rgb(200, 100, 0)" },
    info: { main: "rgb(0, 100, 200)" },
    text: { disabled: "rgb(100, 100, 100)" },
  },
});

function renderChip(status: Parameters<typeof TaskStatusChip>[0]["status"]) {
  return render(
    <ThemeProvider theme={theme}>
      <TaskStatusChip status={status} />
    </ThemeProvider>,
  );
}

afterEach(cleanup);

describe("TaskStatusChip", () => {
  for (const status of [
    "queued",
    "waiting_for_concurrency_slot",
    "waiting_for_work",
    "waiting_for_turn",
  ] as const) {
    test(`${status} has a disabled 16px hourglass`, () => {
      const view = renderChip(status);
      const icon = view.getByTestId("HourglassEmptyIcon");
      const style = dom.window.getComputedStyle(icon);

      expect(view.getByText(TASK_STATUS_LABELS[status])).toBeDefined();
      expect(icon.parentElement?.classList.contains("MuiChip-icon")).toBe(true);
      expect(style.color).toBe(theme.palette.text.disabled);
      expect(style.fontSize).toBe("16px");
    });
  }

  test("running keeps an amber 16px spinner inside its info-colored chip", () => {
    const view = renderChip("running");
    const ring = view.getByRole("progressbar");

    expect(view.getByText("Running")).toBeDefined();
    expect(view.container.querySelector(".MuiChip-colorInfo")).not.toBeNull();
    expect(ring.parentElement?.classList.contains("MuiChip-icon")).toBe(true);
    expect(ring.classList.contains("MuiCircularProgress-indeterminate")).toBe(true);
    expect(dom.window.getComputedStyle(ring).color).toBe(theme.palette.warning.main);
    expect(ring.style.width).toBe("16px");
    expect(ring.style.height).toBe("16px");
  });

  test("waiting for a person is amber without assuming viewer identity", () => {
    const view = renderChip("waiting_for_person");
    const icon = view.getByTestId("PersonOutlineIcon");
    const style = dom.window.getComputedStyle(icon);

    expect(view.getByText("Waiting for person")).toBeDefined();
    expect(view.container.querySelector(".MuiChip-colorWarning")).not.toBeNull();
    expect(style.color).toBe(theme.palette.warning.main);
    expect(style.fontSize).toBe("16px");
  });

  for (const [status, color] of [
    ["succeeded", "Success"],
    ["failed", "Error"],
    ["cancelled", "Default"],
  ] as const) {
    test(`${status} retains its label and color without an icon`, () => {
      const view = renderChip(status);

      expect(view.getByText(TASK_STATUS_LABELS[status])).toBeDefined();
      expect(
        view.container.querySelector(`.MuiChip-color${color}`),
      ).not.toBeNull();
      expect(view.container.querySelector(".MuiChip-icon")).toBeNull();
      expect(view.queryByRole("progressbar")).toBeNull();
      expect(view.container.querySelector("svg")).toBeNull();
    });
  }
});
