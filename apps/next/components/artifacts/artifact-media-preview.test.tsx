import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

installDom();

const { cleanup, render, waitFor } = await import("@testing-library/react");
const { ArtifactMediaPreview, EXPIRED_MESSAGE, NO_PREVIEW_MESSAGE } =
  await import("./artifact-media-preview");
const { previewTypeOf, TEXT_PREVIEW_MAX_BYTES } =
  await import("./artifact-preview-type");

const URL = "https://store.example.test/object?sig=1";
const bodies = new Map<string, string>();
const realFetch = globalThis.fetch;

beforeEach(() => {
  bodies.clear();
  globalThis.fetch = ((input: string) => {
    const body = bodies.get(input);
    return Promise.resolve(
      body === undefined
        ? new Response("missing", { status: 404 })
        : new Response(body, { status: 200 }),
    );
  }) as typeof fetch;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

const ready = { status: "ready", url: URL } as const;

describe("previewTypeOf", () => {
  test("chooses by kind, then content type, then extension", () => {
    expect(previewTypeOf({ kind: "image", name: "a.bin" })).toBe("image");
    expect(previewTypeOf({ kind: "video", name: "a.mp4" })).toBe("video");
    expect(
      previewTypeOf({ kind: "playwright-trace", name: "trace.json" }),
    ).toBe("none");
    expect(
      previewTypeOf({
        kind: "generic",
        name: "notes",
        contentType: "text/markdown; charset=utf-8",
      }),
    ).toBe("markdown");
    expect(previewTypeOf({ kind: "generic", name: "README.md" })).toBe(
      "markdown",
    );
    expect(
      previewTypeOf({
        kind: "generic",
        name: "x",
        contentType: "application/vnd.api+json",
      }),
    ).toBe("json");
    expect(previewTypeOf({ kind: "generic", name: "main.py" })).toBe("code");
    expect(previewTypeOf({ kind: "generic", name: "archive.zip" })).toBe(
      "none",
    );
  });

  test("text over 1 MiB has no preview", () => {
    expect(
      previewTypeOf({
        kind: "generic",
        name: "big.json",
        sizeBytes: TEXT_PREVIEW_MAX_BYTES + 1,
      }),
    ).toBe("none");
  });
});

describe("ArtifactMediaPreview", () => {
  test("shows an image", () => {
    const view = render(
      <ArtifactMediaPreview kind="image" name="shot.png" state={ready} />,
    );
    expect(view.getByAltText("shot.png").getAttribute("src")).toBe(URL);
  });

  test("shows a video", () => {
    const view = render(
      <ArtifactMediaPreview kind="video" name="run.webm" state={ready} />,
    );
    expect(view.getByLabelText("run.webm").tagName).toBe("VIDEO");
  });

  test("renders markdown", async () => {
    bodies.set(URL, "# Weekly report\n\nAll **green**.");
    const view = render(
      <ArtifactMediaPreview kind="generic" name="report.md" state={ready} />,
    );
    const heading = await view.findByRole("heading", { name: "Weekly report" });
    expect(heading.tagName).toBe("H1");
    expect(view.getByText("green").tagName).toBe("STRONG");
  });

  test("formats JSON", async () => {
    bodies.set(URL, '{"a":1,"b":[true]}');
    const view = render(
      <ArtifactMediaPreview
        kind="generic"
        name="data"
        contentType="application/json"
        state={ready}
      />,
    );
    await waitFor(() => {
      expect(view.getByLabelText("data").textContent).toBe(
        '{\n  "a": 1,\n  "b": [\n    true\n  ]\n}',
      );
    });
  });

  test("shows code as plain text", async () => {
    bodies.set(URL, "print('hi')\n");
    const view = render(
      <ArtifactMediaPreview kind="generic" name="main.py" state={ready} />,
    );
    await waitFor(() => {
      expect(view.getByLabelText("main.py").textContent).toBe("print('hi')\n");
    });
  });

  test("falls back to no preview for other files", () => {
    const view = render(
      <ArtifactMediaPreview kind="generic" name="archive.zip" state={ready} />,
    );
    expect(view.getByText(NO_PREVIEW_MESSAGE)).toBeTruthy();
  });

  test("falls back to no preview when the text is over 1 MiB", async () => {
    bodies.set(URL, "x".repeat(TEXT_PREVIEW_MAX_BYTES + 1));
    const view = render(
      <ArtifactMediaPreview kind="generic" name="huge.log" state={ready} />,
    );
    expect(await view.findByText(NO_PREVIEW_MESSAGE)).toBeTruthy();
  });

  test("says when the file has expired", () => {
    const view = render(
      <ArtifactMediaPreview
        kind="image"
        name="shot.png"
        state={{ status: "expired" }}
      />,
    );
    expect(view.getByText(EXPIRED_MESSAGE)).toBeTruthy();
  });
});
