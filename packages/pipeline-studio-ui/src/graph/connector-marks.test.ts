import { describe, expect, test } from "bun:test";
import { CONNECTORS } from "@scarn/sdk/connectors";
import {
  CONNECTOR_MARKS,
  MIN_MARK_CONTRAST,
  connectorLabel,
  connectorMark,
  contrastOnDarkCard,
} from "./connector-marks";
import { palette } from "./graph-palette";

describe("connector marks", () => {
  test("every catalog connector, plus git and postgres, has a mark", () => {
    for (const id of [...Object.keys(CONNECTORS), "git", "postgres"]) {
      const mark = CONNECTOR_MARKS[id];
      expect(mark, id).toBeDefined();
      expect(mark?.path.startsWith("M") || mark?.path.startsWith("m")).toBe(
        true,
      );
    }
  });

  test("labels match the catalog's", () => {
    for (const [id, connector] of Object.entries(CONNECTORS)) {
      expect(CONNECTOR_MARKS[id]?.label).toBe(connector.label);
    }
  });

  test("marks too dark for the dark card draw in the theme's text colour", () => {
    expect(CONNECTOR_MARKS["github-mcp"]?.color).toBe(palette.text);
    expect(CONNECTOR_MARKS["notion"]?.color).toBe(palette.text);
    expect(CONNECTOR_MARKS["stripe"]?.color).toBe("#635bff");
    for (const mark of Object.values(CONNECTOR_MARKS)) {
      if (mark.color === palette.text) continue;
      expect(contrastOnDarkCard(mark.color)).toBeGreaterThanOrEqual(
        MIN_MARK_CONTRAST,
      );
    }
  });

  test("a known id returns its path mark", () => {
    expect(connectorMark("slack", "slack")).toEqual({
      path: CONNECTOR_MARKS["slack"]?.path ?? "",
      color: "#e01e5a",
    });
    expect(connectorLabel("github-mcp", "gh")).toBe("GitHub MCP");
  });

  test("an unknown or missing id falls back to the server's first letter", () => {
    expect(connectorMark(null, "acme-mcp")).toEqual({
      letter: "A",
      color: palette.textMuted,
    });
    expect(connectorMark("toString", "zed")).toEqual({
      letter: "Z",
      color: palette.textMuted,
    });
    expect(connectorMark(null, "")).toEqual({
      letter: "?",
      color: palette.textMuted,
    });
    expect(connectorLabel(null, "acme-mcp")).toBe("acme-mcp");
  });
});
