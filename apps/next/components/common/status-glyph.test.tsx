import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom();
let reducedMotion = false;

Object.defineProperty(dom.window, "matchMedia", {
  configurable: true,
  value: (query: string): MediaQueryList => ({
    matches: query === "(prefers-reduced-motion: reduce)" && reducedMotion,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  }),
});

const { cleanup, render } = await import("@testing-library/react");
const { createTheme, ThemeProvider } = await import("@mui/material/styles");
const { StatusGlyph, STATUS_GLYPH_COLOR } = await import("./status-glyph");

const theme = createTheme({
  palette: {
    warning: { main: "rgb(200, 100, 0)" },
    error: { main: "rgb(200, 0, 0)" },
    text: { disabled: "rgb(100, 100, 100)" },
  },
});

function renderGlyph(props: Parameters<typeof StatusGlyph>[0]) {
  return render(
    <ThemeProvider theme={theme}>
      <StatusGlyph {...props} />
    </ThemeProvider>,
  );
}

describe("StatusGlyph", () => {
  beforeEach(() => {
    reducedMotion = false;
  });

  afterEach(() => {
    cleanup();
  });

  test("in-progress work renders an amber spinning ring at the requested size", () => {
    const view = renderGlyph({ kind: "inProgress", size: 18 });
    const ring = view.getByRole("progressbar");

    expect(ring.classList.contains("MuiCircularProgress-indeterminate")).toBe(true);
    expect(ring.getAttribute("aria-valuenow")).toBeNull();
    expect(ring.style.width).toBe("18px");
    expect(ring.style.height).toBe("18px");
    expect(dom.window.getComputedStyle(ring).color).toBe(theme.palette.warning.main);
    expect(STATUS_GLYPH_COLOR.inProgress).toBe("warning.main");
  });

  test("reduced motion renders a still three-quarter ring", () => {
    reducedMotion = true;
    const view = renderGlyph({ kind: "inProgress", size: 20 });
    const ring = view.getByRole("progressbar");

    expect(ring.classList.contains("MuiCircularProgress-determinate")).toBe(true);
    expect(ring.classList.contains("MuiCircularProgress-indeterminate")).toBe(false);
    expect(ring.getAttribute("aria-valuenow")).toBe("75");
    expect(dom.window.getComputedStyle(ring).color).toBe(theme.palette.warning.main);
  });

  test("queued work renders a disabled hourglass at the requested size", () => {
    const view = renderGlyph({ kind: "queued", size: 22 });
    const icon = view.getByTestId("HourglassEmptyIcon");
    const style = dom.window.getComputedStyle(icon);

    expect(style.color).toBe(theme.palette.text.disabled);
    expect(style.fontSize).toBe("22px");
  });

  test("a person wait is amber unless it is waiting on the viewer", () => {
    const view = renderGlyph({ kind: "waitingOnPerson", size: 16 });
    const icon = view.getByTestId("PersonOutlineIcon");

    expect(dom.window.getComputedStyle(icon).color).toBe(theme.palette.warning.main);
    expect(dom.window.getComputedStyle(icon).fontSize).toBe("16px");

    view.rerender(
      <ThemeProvider theme={theme}>
        <StatusGlyph kind="waitingOnPerson" size={16} waitingOnYou />
      </ThemeProvider>,
    );

    expect(dom.window.getComputedStyle(icon).color).toBe(theme.palette.error.main);
  });
});
