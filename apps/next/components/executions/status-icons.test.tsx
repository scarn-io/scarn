import { afterEach, describe, expect, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

installDom();
const { cleanup, render } = await import("@testing-library/react");
const { createTheme, ThemeProvider } = await import("@mui/material/styles");
const { ExecutionStatusIcon, getExecutionStatusColor } = await import(
  "./execution-status-icon"
);
const { StepRunStatusIcon } = await import("./step-run-status-icon");

const theme = createTheme();

afterEach(cleanup);

for (const { name, Icon, ringSize } of [
  {
    name: "execution",
    Icon: ExecutionStatusIcon,
    ringSize: 18,
  },
  {
    name: "step run",
    Icon: StepRunStatusIcon,
    ringSize: 16,
  },
]) {
  describe(`${name} status icons`, () => {
    test("running uses an amber ring inside the existing wrapper", () => {
      const view = render(
        <ThemeProvider theme={theme}>
          <Icon status="running" />
        </ThemeProvider>,
      );
      const ring = view.getByRole("progressbar");

      expect(ring.classList.contains("MuiCircularProgress-colorWarning")).toBe(true);
      expect(ring.style.width).toBe(`${String(ringSize)}px`);
      expect(ring.parentElement?.getAttribute("aria-label")).toBe("Running");
      expect(ring.parentElement?.classList.contains("MuiBox-root")).toBe(true);
    });

    test("queued uses a disabled hourglass", () => {
      const view = render(
        <ThemeProvider theme={theme}>
          <Icon status="queued" />
        </ThemeProvider>,
      );
      const icon = view.getByTestId("HourglassEmptyIcon");
      expect(icon.parentElement?.getAttribute("aria-label")).toBe("Queued");
    });

    test("waiting uses an amber person without assuming viewer identity", () => {
      const view = render(
        <ThemeProvider theme={theme}>
          <Icon status="waiting" />
        </ThemeProvider>,
      );
      const icon = view.getByTestId("PersonOutlineIcon");
      expect(icon.parentElement?.getAttribute("aria-label")).toBe("Waiting");
      expect(view.queryByTestId("PanToolOutlinedIcon")).toBeNull();
    });
  });
}

test("execution text colors match running and waiting glyphs", () => {
  expect(getExecutionStatusColor("running")).toBe("warning.main");
  expect(getExecutionStatusColor("waiting")).toBe("warning.main");
  expect(getExecutionStatusColor("queued")).toBe("text.secondary");
  expect(getExecutionStatusColor("succeeded")).toBe("success.main");
  expect(getExecutionStatusColor("failed")).toBe("error.main");
  expect(getExecutionStatusColor("cancelled")).toBe("text.secondary");
});
