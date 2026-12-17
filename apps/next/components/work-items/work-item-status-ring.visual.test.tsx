import { afterEach, describe, expect, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";
import type { WorkItemRingStatus } from "./work-item-status-ring";

const dom = installDom();
const { cleanup, render } = await import("@testing-library/react");
const { createTheme, ThemeProvider } = await import("@mui/material/styles");
const { WorkItemStatusRing } = await import("./work-item-status-ring");

const theme = createTheme({
  palette: {
    warning: { main: "rgb(200, 100, 0)" },
    error: { main: "rgb(200, 0, 0)" },
    success: { main: "rgb(0, 100, 0)" },
    text: { disabled: "rgb(100, 100, 100)" },
  },
});

function renderRing(status: WorkItemRingStatus, size?: number) {
  return render(
    <ThemeProvider theme={theme}>
      <WorkItemStatusRing status={status} size={size} />
    </ThemeProvider>,
  );
}

describe("WorkItemStatusRing appearance", () => {
  afterEach(cleanup);

  test("in progress is a still, left-half-filled amber ring at the requested size", () => {
    const view = renderRing("in_progress", 20);
    const ring = view.getByRole("img", { name: "In progress" });
    const style = dom.window.getComputedStyle(ring);

    expect(ring.getAttribute("data-status")).toBe("in_progress");
    expect(style.backgroundImage).toBe(
      `linear-gradient(to right, ${theme.palette.warning.main} 50%, transparent 50%)`,
    );
    expect(style.borderColor).toBe(theme.palette.warning.main);
    expect(style.width).toBe("20px");
    expect(style.height).toBe("20px");
    expect(["", "none"]).toContain(style.animation);
    expect(view.queryByRole("progressbar")).toBeNull();
  });

  test.each([
    ["needs_you", "Needs your reply", theme.palette.error.main],
    ["open", "Open", theme.palette.text.disabled],
    ["closed", "Closed", theme.palette.success.main],
  ] as const)("%s keeps its existing ring treatment", (status, label, color) => {
    const view = renderRing(status);
    const ring = view.getByRole("img", { name: label });
    const style = dom.window.getComputedStyle(ring);

    expect(ring.getAttribute("data-status")).toBe(status);
    expect(style.borderColor).toBe(color);
    expect(["", "none"]).toContain(style.backgroundImage);
    expect(style.backgroundColor).toBe(
      status === "closed" ? color : "rgba(0, 0, 0, 0)",
    );
    expect(style.width).toBe("16px");
    expect(style.height).toBe("16px");
  });
});
