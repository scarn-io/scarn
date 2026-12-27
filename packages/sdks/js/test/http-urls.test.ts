import { describe, expect, test } from "bun:test";
import {
  httpBaseUrlProblems,
  type HttpOperation,
  httpOperationProblems,
  normalizeHttpBaseUrl,
} from "../src/connectors";

function hasOneProblem(
  expected: string | RegExp,
): (problems: readonly string[]) => boolean {
  return (problems) =>
    problems.length === 1 &&
    (typeof expected === "string"
      ? (problems[0] ?? "").includes(expected)
      : expected.test(problems[0] ?? ""));
}

function operation(overrides: Partial<HttpOperation>): HttpOperation {
  return {
    name: "list_invoices",
    description: "Lists invoices, newest first.",
    method: "GET",
    path: "/invoices",
    ...overrides,
  };
}

describe("operation paths", () => {
  const pathProblems = (path: string) =>
    httpOperationProblems(operation({ path }));

  test.each([
    ["https://evil.example/x"],
    ["//evil.example/x"],
    ["invoices"],
    [""],
  ])("refuses %p as not relative", (path) => {
    expect(pathProblems(path)).toSatisfy(hasOneProblem('must start with "/"'));
  });

  test.each([["/a/../b"], ["/a/./b"], ["/.."]])(
    "refuses dot segments in %p",
    (path) => {
      expect(pathProblems(path)).toSatisfy(
        hasOneProblem('"." or ".." segments'),
      );
    },
  );

  test("refuses doubled slashes", () => {
    expect(pathProblems("/a//b")).toSatisfy(
      hasOneProblem('must not contain "//"'),
    );
  });

  test.each([["/a%2Fb"], ["/a%2fb"], ["/a%5Cb"], ["/%2e%2e/b"]])(
    "refuses encoded separators in %p",
    (path) => {
      expect(pathProblems(path)).toSatisfy(hasOneProblem("encoded slashes"));
    },
  );

  test.each([["/a?b=1"], ["/a#b"], ["/a b"], ["/a\\b"]])(
    "refuses %p",
    (path) => {
      expect(pathProblems(path)).toSatisfy(
        hasOneProblem("URL path characters"),
      );
    },
  );

  test("allows ordinary escapes and a trailing slash", () => {
    expect(pathProblems("/caf%C3%A9/")).toEqual([]);
  });

  test("every {param} must be declared, and every declared one used", () => {
    expect(
      httpOperationProblems(
        operation({
          path: "/invoices/{invoiceId}/lines/{lineId}",
          params: {
            path: {
              invoiceId: { type: "string" },
              extra: { type: "string" },
            },
          },
        }),
      ),
    ).toEqual([
      "path: {lineId} is not declared in params.path",
      "params.path.extra: the path has no {extra}",
    ]);
  });

  test("refuses a repeated or unmatched placeholder", () => {
    expect(
      httpOperationProblems(
        operation({
          path: "/a/{id}/b/{id}",
          params: { path: { id: { type: "string" } } },
        }),
      ),
    ).toEqual(["path: {id} appears more than once"]);
    expect(pathProblems("/a/{id")).toSatisfy(hasOneProblem('unmatched "{"'));
  });

  test("path parameters must be scalars", () => {
    expect(
      httpOperationProblems(
        operation({
          path: "/a/{ids}",
          params: { path: { ids: { type: "array" } } },
        }),
      ),
    ).toEqual(["params.path.ids: must be a scalar, not an object or array"]);
  });
});

describe("normalizeHttpBaseUrl", () => {
  test("normalizes a public https URL", () => {
    expect(normalizeHttpBaseUrl("https://API.Acme.com:443/v1/")).toBe(
      "https://api.acme.com/v1",
    );
    expect(normalizeHttpBaseUrl("https://api.acme.com")).toBe(
      "https://api.acme.com",
    );
  });

  test.each([
    ["http://api.acme.com"],
    ["https://api.acme.com/v1?key=1"],
    ["https://api.acme.com/v1#x"],
    ["https://user:pass@api.acme.com"],
    ["https://localhost/v1"],
    ["https://intranet"],
    ["https://10.0.0.1"],
    ["https://192.168.1.10"],
    ["https://169.254.169.254"],
    ["https://127.0.0.1"],
    ["https://[::1]"],
    ["https://svc.internal"],
    ["https://api.acme.com/a%2Fb"],
    ["https://api.acme.com//v1"],
    ["/v1"],
  ])("refuses %p", (url) => {
    expect(normalizeHttpBaseUrl(url)).toBeNull();
    expect(httpBaseUrlProblems(url)).toHaveLength(1);
  });

  test("allows a public IPv4 address", () => {
    expect(httpBaseUrlProblems("https://8.8.8.8/api")).toEqual([]);
  });
});
