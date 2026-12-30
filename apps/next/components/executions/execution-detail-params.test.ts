import { describe, expect, test } from "bun:test";
import {
  buildSelectionHref,
  buildStepFocusHref,
  buildStepPageHref,
  pinSelection,
  buildStepViewHref,
  normalizeLegacyStepParams,
  parseExecutionDetailSelection,
  parseLogFilter,
  parseRunDetailsOpen,
  parseRunParam,
  parseStepView,
  parseUnplacedVisitId,
} from "./execution-detail-params";

describe("parseRunDetailsOpen", () => {
  const parse = (query: string) =>
    parseRunDetailsOpen(new URLSearchParams(query));

  test("only ?details=run opens the drawer", () => {
    expect(parse("details=run")).toBe(true);
    expect(parse("")).toBe(false);
    expect(parse("details=")).toBe(false);
    expect(parse("step=review&details=visit-3")).toBe(false);
  });
});

describe("normalizeLegacyStepParams", () => {
  const normalize = (query: string) =>
    normalizeLegacyStepParams(new URLSearchParams(query)).toString();

  test("?details=<visitId> becomes that visit's Input & output", () => {
    expect(normalize("step=review&details=v2")).toBe(
      "step=review&visit=v2&view=io",
    );
  });

  test("?focus=artifacts becomes the Artifacts tab", () => {
    expect(normalize("step=review&focus=artifacts")).toBe(
      "step=review&view=artifacts",
    );
  });

  test("keeps ?details=run and drops an unknown ?focus=", () => {
    expect(normalize("details=run&focus=logs")).toBe("details=run");
  });

  test("leaves a current link alone", () => {
    expect(normalize("step=review&visit=v1&view=logs&run=2")).toBe(
      "step=review&visit=v1&view=logs&run=2",
    );
  });
});

describe("parseExecutionDetailSelection", () => {
  const parse = (query: string) =>
    parseExecutionDetailSelection(new URLSearchParams(query));

  test("an absent ?step= selects the overview", () => {
    expect(parse("visit=v1")).toEqual({ kind: "overview" });
  });

  test("reads the node and, when present, the visit", () => {
    expect(parse("step=review")).toEqual({
      kind: "step",
      nodeId: "review",
      visitId: null,
    });
    expect(parse("step=review&visit=v1")).toEqual({
      kind: "step",
      nodeId: "review",
      visitId: "v1",
    });
  });

  test("an old link's ?details=<visitId> selects that visit", () => {
    expect(parse("step=review&visit=v1&details=v2")).toEqual({
      kind: "step",
      nodeId: "review",
      visitId: "v2",
    });
    expect(parse("step=review&details=run")).toEqual({
      kind: "step",
      nodeId: "review",
      visitId: null,
    });
  });
});

describe("parseUnplacedVisitId", () => {
  const parse = (query: string) =>
    parseUnplacedVisitId(new URLSearchParams(query));

  test("reads a visit named without its node", () => {
    expect(parse("visit=v1")).toBe("v1");
    expect(parse("details=v2")).toBe("v2");
  });

  test("is null when ?step= places it, or for the run's details", () => {
    expect(parse("step=review&visit=v1")).toBeNull();
    expect(parse("step=review&details=v2")).toBeNull();
    expect(parse("details=run")).toBeNull();
    expect(parse("")).toBeNull();
  });
});

describe("parseStepView", () => {
  const parse = (query: string) => parseStepView(new URLSearchParams(query));

  test("parses each tab", () => {
    expect(parse("view=logs")).toBe("logs");
    expect(parse("view=conversation")).toBe("conversation");
    expect(parse("view=io")).toBe("io");
    expect(parse("view=artifacts")).toBe("artifacts");
  });

  test("reads old links' ?details= and ?focus= as their tabs", () => {
    expect(parse("step=review&details=v2")).toBe("io");
    expect(parse("step=review&focus=artifacts")).toBe("artifacts");
    expect(parse("step=review&view=logs&focus=artifacts")).toBe("artifacts");
    expect(parse("details=run")).toBe("conversation");
  });

  test("falls back to the Conversation view", () => {
    expect(parse("")).toBe("conversation");
    expect(parse("view=agent")).toBe("conversation");
    expect(parse("view=worker")).toBe("conversation");
  });
});

describe("parseLogFilter", () => {
  const parse = (query: string) => parseLogFilter(new URLSearchParams(query));

  test("parses each stream filter", () => {
    expect(parse("filter=all")).toBe("all");
    expect(parse("filter=worker")).toBe("worker");
    expect(parse("filter=ai-server")).toBe("ai-server");
  });

  test("falls back to all", () => {
    expect(parse("")).toBe("all");
    expect(parse("filter=agent")).toBe("all");
    expect(parse("view=worker")).toBe("all");
  });
});

describe("parseRunParam", () => {
  const parse = (query: string) => parseRunParam(new URLSearchParams(query));

  test("parses a positive run number", () => {
    expect(parse("run=2")).toBe(2);
  });

  test("treats an absent or invalid ?run= as the latest run", () => {
    expect(parse("")).toBeNull();
    expect(parse("run=0")).toBeNull();
    expect(parse("run=-1")).toBeNull();
    expect(parse("run=1.5")).toBeNull();
    expect(parse("run=latest")).toBeNull();
  });
});

describe("buildStepPageHref", () => {
  test("sets ?view=, ?filter= and ?run=", () => {
    expect(
      buildStepPageHref("/runs/1", new URLSearchParams("step=build"), {
        view: "logs",
        filter: "worker",
        run: 2,
      }),
    ).toBe("/runs/1?step=build&view=logs&filter=worker&run=2");
  });

  test("writes the defaults as absent params", () => {
    expect(
      buildStepPageHref(
        "/runs/1",
        new URLSearchParams("step=build&view=logs&filter=worker&run=2"),
        { view: "conversation", filter: "all", run: null },
      ),
    ).toBe("/runs/1?step=build");
  });

  test("leaves params the patch omits alone", () => {
    expect(
      buildStepPageHref(
        "/runs/1",
        new URLSearchParams("step=build&view=logs&filter=worker&details=run"),
        { run: 3 },
      ),
    ).toBe("/runs/1?step=build&view=logs&filter=worker&details=run&run=3");
  });

  test("opens and closes the run's Details drawer", () => {
    expect(
      buildStepPageHref("/runs/1", new URLSearchParams("step=build"), {
        details: "run",
      }),
    ).toBe("/runs/1?step=build&details=run");
    expect(
      buildStepPageHref(
        "/runs/1",
        new URLSearchParams("step=build&details=run"),
        { details: null },
      ),
    ).toBe("/runs/1?step=build");
  });

  test("sets and clears ?visit=", () => {
    expect(
      buildStepPageHref("/runs/1", new URLSearchParams("step=build"), {
        view: "io",
        visit: "v2",
      }),
    ).toBe("/runs/1?step=build&view=io&visit=v2");
    expect(
      buildStepPageHref("/runs/1", new URLSearchParams("step=build&visit=v2"), {
        visit: null,
      }),
    ).toBe("/runs/1?step=build");
  });

  test("rewrites an old link's params before patching them", () => {
    expect(
      buildStepPageHref(
        "/runs/1",
        new URLSearchParams("step=build&focus=artifacts"),
        { run: 2 },
      ),
    ).toBe("/runs/1?step=build&view=artifacts&run=2");
    expect(
      buildStepPageHref(
        "/runs/1",
        new URLSearchParams("step=build&details=v2"),
        { view: "logs" },
      ),
    ).toBe("/runs/1?step=build&visit=v2&view=logs");
  });
});

describe("buildSelectionHref", () => {
  test("selecting a step clears the step page's params", () => {
    expect(
      buildSelectionHref(
        "/runs/1",
        new URLSearchParams(
          "step=build&view=logs&filter=worker&run=1&details=2&focus=artifacts",
        ),
        { kind: "step", nodeId: "test", visitId: null },
      ),
    ).toBe("/runs/1?step=test");
  });

  test("selecting a visit sets ?visit=, and selecting the node alone clears it", () => {
    expect(
      buildSelectionHref("/runs/1", new URLSearchParams("step=build"), {
        kind: "step",
        nodeId: "test",
        visitId: "v2",
      }),
    ).toBe("/runs/1?step=test&visit=v2");
    expect(
      buildSelectionHref("/runs/1", new URLSearchParams("step=test&visit=v2"), {
        kind: "step",
        nodeId: "test",
        visitId: null,
      }),
    ).toBe("/runs/1?step=test");
  });

  test("selecting the overview clears ?details=", () => {
    expect(
      buildSelectionHref(
        "/runs/1",
        new URLSearchParams("step=build&visit=v1&details=v1"),
        { kind: "overview" },
      ),
    ).toBe("/runs/1");
  });
});

describe("buildStepViewHref", () => {
  test("links a step's Conversation view without any view param", () => {
    expect(
      buildStepViewHref(
        "/runs/1",
        new URLSearchParams("from=work-item%3Ax&view=logs&run=2"),
        "reproduce",
        "conversation",
      ),
    ).toBe("/runs/1?from=work-item%3Ax&step=reproduce");
  });

  test("links a step's Logs view", () => {
    expect(
      buildStepViewHref("/runs/1", new URLSearchParams(), "reproduce", "logs"),
    ).toBe("/runs/1?step=reproduce&view=logs");
  });

  test("links a step's Input & output and Artifacts tabs", () => {
    expect(
      buildStepViewHref("/runs/1", new URLSearchParams(), "reproduce", "io"),
    ).toBe("/runs/1?step=reproduce&view=io");
    expect(
      buildStepViewHref(
        "/runs/1",
        new URLSearchParams("details=run"),
        "reproduce",
        "artifacts",
      ),
    ).toBe("/runs/1?step=reproduce&view=artifacts");
  });
});

describe("buildStepFocusHref", () => {
  test("links a step's Artifacts tab", () => {
    expect(
      buildStepFocusHref(
        "/runs/1",
        new URLSearchParams(),
        "reproduce",
        "artifacts",
      ),
    ).toBe("/runs/1?step=reproduce&view=artifacts");
  });
});

describe("pinSelection", () => {
  const pin = (query: string, visitId: string | null) =>
    pinSelection(new URLSearchParams(query), {
      kind: "step",
      nodeId: "approve",
      visitId,
    }).toString();

  test("writes the landed step and visit, keeping the page's params", () => {
    expect(pin("from=work-item:1&view=logs", null)).toBe(
      "from=work-item%3A1&view=logs&step=approve",
    );
    expect(pin("", "v2")).toBe("step=approve&visit=v2");
  });

  test("leaves an explicit ?step= alone", () => {
    expect(pin("step=review", "v2")).toBe("step=review");
  });

  test("leaves the overview selection alone", () => {
    expect(
      pinSelection(new URLSearchParams("details=run"), {
        kind: "overview",
      }).toString(),
    ).toBe("details=run");
  });
});
