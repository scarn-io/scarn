/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- lines under @ts-expect-error are invalid on purpose */
/**
 * Type tests for refs, conditions, args and `each`: each `@ts-expect-error`
 * is a row of the "type error" column in docs/plans/pipeline-ts-sdk.md.
 */
import { z } from "zod";
import {
  after,
  avg,
  before,
  count,
  definePipeline,
  equal,
  each,
  greaterThan,
  isEmpty,
  some,
  startsWith,
  succeed,
  type ConversationResult,
  type DecisionResult,
  type Placeholder,
  type Ref,
} from "@scarn/sdk/pipelines";
import { defineStep } from "@scarn/sdk/definitions/steps";
import { fix } from "./fixtures/bug-steps";
import { reviewFix } from "./fixtures/decision-pipeline";
import {
  fix as fixTicket,
  report as reportFix,
} from "./fixtures/run-input-pipeline";
import {
  editFile,
  openPr,
  planChanges,
  reviewEdit,
} from "./fixtures/items-pipeline";

type Equal<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

const done = succeed("done");

const grill = defineStep({
  key: "grill",
  name: "Grill",
  agentPrompt: "Grill the person about the design.",
});

// refs and conditions
{
  // refs carry the source step's types
  {
    {
      fix.next((r) => {
        const checks: [
          Assert<Equal<typeof r.result.testsPass, Placeholder<boolean>>>,
          Assert<
            typeof r.result.changedFiles extends Ref<string[]> ? true : false
          >,
        ] = [true, true];
        void [checks, r];
        return done;
      });
    }
  }

  // a defineStep with no result has a ConversationResult
  {
    {
      grill.next((r) => {
        const checks: [
          Assert<Equal<typeof r.result.summary, Placeholder<string>>>,
          Assert<Equal<typeof r.result.conversationId, Placeholder<string>>>,
        ] = [true, true];
        void checks;
        return editFile({ file: r.result.summary, planSummary: "" });
      });
      // @ts-expect-error -- a conversation step's result has no decision
      grill.next((r) => editFile({ file: r.result.decision, planSummary: "" }));
    }
    void ({ conversationId: "c", summary: "s" } satisfies ConversationResult);
  }

  // a decision's result.action is the union of its action keys
  {
    {
      reviewFix.next((r) => {
        const checks: [
          Assert<
            Equal<
              typeof r.result.action,
              Placeholder<"approve" | "revise" | "reject">
            >
          >,
          Assert<Equal<typeof r.result.body, Placeholder<string | null>>>,
        ] = [true, true];
        void [checks, r];
        return done;
      });
      reviewFix.next({
        routes: [
          { when: (r) => equal(r.result.action, "revise"), to: done },
          {
            // @ts-expect-error -- "nope" isn't one of the decision's actions
            when: (r) => equal(r.result.action, "nope"),
            to: done,
          },
        ],
        otherwise: done,
      });
    }
    void ({
      action: "approve",
      body: null,
    } satisfies DecisionResult<"approve">);
  }

  // plain JS conditions are type errors
  {
    {
      fix.next({
        routes: [
          {
            // @ts-expect-error -- a JS comparison isn't a condition
            when: (r) => r.result.attempts > 3, // eslint-disable-line scarn/no-logic-in-pipeline-callbacks -- the mistake under test
            to: done,
          },
        ],
        otherwise: done,
      });
      fix.next({
        routes: [
          {
            // @ts-expect-error -- a JS boolean isn't a condition
            when: (r) => r.result.testsPass,
            to: done,
          },
        ],
        otherwise: done,
      });
    }
  }

  // operators and right sides are typed against the left
  {
    {
      fix.next({
        routes: [
          { when: (r) => greaterThan(avg([r.result.attempts]), 1), to: done },
          { when: (r) => before(r.result.finishedAt, "2026-01-01"), to: done },
          {
            when: (r) => greaterThan(count(r.result.changedFiles), 0),
            to: done,
          },
        ],
        otherwise: done,
      });
      fix.next({
        routes: [
          {
            // @ts-expect-error -- greaterThan on a boolean
            when: (r) => greaterThan(r.result.testsPass, 1),
            to: done,
          },
          {
            // @ts-expect-error -- startsWith on a number
            when: (r) => startsWith(r.result.attempts, "1"),
            to: done,
          },
          {
            // @ts-expect-error -- after on an array
            when: (r) => after(r.result.changedFiles, "2026-01-01"),
            to: done,
          },
          {
            // @ts-expect-error -- isEmpty on a number
            when: (r) => isEmpty(r.result.attempts),
            to: done,
          },
          {
            // @ts-expect-error -- right side of the wrong type
            when: (r) => equal(r.result.testsPass, "yes"),
            to: done,
          },
          {
            // @ts-expect-error -- right ref of the wrong type
            when: (r) => equal(r.result.attempts, r.input.plan.summary),
            to: done,
          },
        ],
        otherwise: done,
      });
    }
  }
}

// where refs are available
{
  // result and error exist only where the JSON allows them
  {
    {
      // @ts-expect-error -- there's no r.results
      fix.next((r) => openPr({ request: "x", reviews: r.results }));
      // @ts-expect-error -- no error outside a catch
      fix.next((r) => editFile({ file: r.error.message, planSummary: "" }));
      fix.catch(["Scarn.All"], (r) =>
        // @ts-expect-error -- no result in a catch
        editFile({ file: r.result.finishedAt, planSummary: "" }),
      );
    }
  }

  // item exists only as each's start parameter
  {
    {
      planChanges.next((r) =>
        each(r.result.files, (file) => editFile({ file, planSummary: "" })),
      );
      // @ts-expect-error -- `item` isn't on r
      editFile.next((r2) => reviewEdit({ path: r2.item, diff: "" }));
    }
  }
}

// each
{
  // each needs a start callback and an array
  {
    {
      // @ts-expect-error -- each with no start
      planChanges.next((r) => each(r.result.files, { maxConcurrency: 2 }));
      planChanges.next((r) =>
        // @ts-expect-error -- each over a non-array
        each(r.result.summary, (x) => editFile({ file: x, planSummary: "" })),
      );
      planChanges.next((r) =>
        each(
          r.result.files,
          // @ts-expect-error -- toleratedFailures needs count or percent
          { toleratedFailures: { some: 1 } },
          (x) => editFile({ file: x, planSummary: "" }),
        ),
      );
    }
  }

  // each can't be the pipeline's start
  {
    {
      definePipeline({
        key: "k",
        // @ts-expect-error -- each in start
        start: each("Rename the billing module" as never, (x: never) =>
          editFile({ file: x, planSummary: "" }),
        ),
        flow: [],
      });
    }
  }
}

// args
{
  // literal objects containing refs are type errors
  {
    {
      fix.next((r) =>
        fix({
          ...r.input,
          // @ts-expect-error -- a literal object with a ref inside
          plan: { requiresHumanApproval: r.result.testsPass, summary: "" },
        }),
      );
      planChanges.next((r) =>
        openPr({
          request: "",
          // @ts-expect-error -- a literal array with a ref inside
          reviews: [{ approved: r.result.count, confidence: 1, notes: "" }],
        }),
      );
    }
  }

  // spreading a ref is typed per property
  {
    {
      fix.next((r) => fix({ ...r.input, previousAttempt: r.result }));
      // @ts-expect-error -- the spread's properties don't fit the target's input
      planChanges.next((r) => editFile({ ...r.result }));
    }
  }

  // an array of refs is a list arg, typed per element
  {
    {
      reviewEdit.next((r) => openPr.partial({ reviews: [r.result] }));
      // @ts-expect-error -- the element doesn't fit the array's items
      editFile.next((r) => openPr.partial({ reviews: [r.result] }));
    }
  }

  // run.input carries the pipeline's input type at the start
  {
    {
      definePipeline({
        key: "k",
        input: z.object({ ticket: z.string(), count: z.number() }),
        start: (run) => {
          const checks: [
            Assert<Equal<typeof run.input.ticket, Placeholder<string>>>,
            Assert<Equal<typeof run.input.count, Placeholder<number>>>,
          ] = [true, true];
          void checks;
          return fixTicket({ ticket: run.input.ticket, summary: "" });
        },
        flow: [],
      });
      definePipeline({
        key: "k",
        input: z.object({ ticket: z.string(), count: z.number() }),
        // @ts-expect-error -- a number doesn't fit a string arg
        start: (run) => fixTicket({ ticket: run.input.count, summary: "" }),
        flow: [],
      });
      definePipeline({
        key: "k",
        input: z.object({ ticket: z.string() }),
        // @ts-expect-error -- the input has no "missing" field
        start: (run) => fixTicket({ ticket: run.input.missing, summary: "" }),
        flow: [],
      });
      definePipeline({
        key: "k",
        input: z.object({ ticket: z.string(), count: z.number() }),
        start: (run) => fixTicket({ ticket: run.input.ticket, summary: "" }),
        flow: (run) => [
          fixTicket.next((r) =>
            reportFix({ ticket: run.input.ticket, branch: r.result.branch }),
          ),
          reportFix.next(() =>
            // @ts-expect-error -- a number doesn't fit a string arg
            fixTicket({ ticket: run.input.count, summary: "" }),
          ),
        ],
      });
    }
  }

  // list conditions type their element
  {
    {
      openPr.next({
        routes: [
          {
            when: (r) => some(r.input.reviews, (x) => equal(x.approved, false)),
            to: done,
          },
          {
            // @ts-expect-error -- the element has no "missing" field
            when: (r) => some(r.input.reviews, (x) => equal(x.missing, false)),
            to: done,
          },
        ],
      });
    }
  }
}

// succeed args
{
  // take a literal, or a callback over the route's refs
  {
    {
      succeed("literal", { reply: "done" });
      succeed("refs", (r) => ({ reply: r.result.summary, at: r.input.at }));
      succeed("caught", (r) => ({ reply: r.error.message }));
      succeed<{ reply: string }>("typed", { reply: "done" });
      // @ts-expect-error -- a number doesn't fit a typed string output field
      succeed<{ reply: string }>("typed", { reply: 1 });
    }
  }

  // definePipeline takes an output schema
  {
    {
      definePipeline({
        key: "k",
        output: z.object({ reply: z.string() }),
        start: grill,
        flow: [
          grill.next(succeed("done", (r) => ({ reply: r.result.summary }))),
        ],
      });
    }
  }
}

// conversation keys take a string, a string ref, or a callback over the run and the step's input
{
  {
    fixTicket.settings({ conversation: "nightly" });
    fixTicket.settings({ conversation: (r) => r.run.input.threadKey });
    fixTicket.settings({ conversation: (r) => r.input.ticket });
    definePipeline({
      key: "k",
      input: z.object({ threadKey: z.string(), count: z.number() }),
      start: grill,
      flow: (run) => [
        grill.settings({ conversation: run.input.threadKey }).next(done),
        // @ts-expect-error -- a conversation key must be a string
        grill.settings({ conversation: run.input.count }).next(done),
      ],
    });
    // @ts-expect-error -- a conversation key must be a string
    fixTicket.settings({ conversation: 1 });
  }
}
