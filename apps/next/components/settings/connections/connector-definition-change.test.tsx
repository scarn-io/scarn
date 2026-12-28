import { afterEach, describe, expect, test } from "bun:test";
import type { ConnectorDefinitionChangeContract } from "@scarn/api/frontend-contracts";
import { installDom } from "@/tests/support/install-dom";
import { definitionDifferences } from "./connector-definition-change";
import { fixtureId } from "./connections-model.fixtures";

installDom();
const { cleanup, render } = await import("@testing-library/react");
const { DefinitionChangeView } = await import("./connector-definition-change");

const copy = {
  url: "https://docs.acme.example/mcp",
  headers: { Authorization: "Bearer {token}" },
  fields: ["token"],
  scopes: null,
  client: null,
};

const change = (
  overrides: Partial<ConnectorDefinitionChangeContract> = {},
): ConnectorDefinitionChangeContract => ({
  connectionId: fixtureId(7),
  connectorId: "acme-docs",
  orphaned: false,
  signIn: "key",
  method: "token",
  changed: true,
  before: copy,
  after: { ...copy, url: "https://docs2.acme.example/mcp" },
  afterProblem: null,
  ...overrides,
});

describe("definition change", () => {
  afterEach(cleanup);

  test("lists only the parts that differ, before then after", () => {
    expect(
      definitionDifferences(copy, {
        ...copy,
        headers: { Authorization: "Token {token}" },
        fields: ["token", "user"],
      }),
    ).toEqual([
      {
        label: "Headers",
        before: "Authorization: Bearer {token}",
        after: "Authorization: Token {token}",
      },
      { label: "Fields", before: "token", after: "token, user" },
    ]);
  });

  test("shows the URL change", () => {
    const view = render(<DefinitionChangeView change={change()} />);
    expect(view.getByText("URL")).toBeTruthy();
    expect(
      view.getByText("Before: https://docs.acme.example/mcp"),
    ).toBeTruthy();
    expect(
      view.getByText("After: https://docs2.acme.example/mcp"),
    ).toBeTruthy();
  });

  test("explains when the current definition can't be used", () => {
    const view = render(
      <DefinitionChangeView
        change={change({ after: null, afterProblem: "No remote MCP server" })}
      />,
    );
    expect(view.getByText("No remote MCP server")).toBeTruthy();
  });
});
