Most of a pipeline's quality lives here.

- **Name the tools.** "Use the browser MCP tools" beats "investigate the page".
  If a specific tool exists for a specific job, say which and when.
- **Say what to do when blocked, instead of leaving it to improvisation.** An
  agent that lacks a credential, a workflow, or a term will invent one. Give it
  an explicit escape hatch: check a named source first, otherwise emit a
  `feedback_request` notification with a concrete question — never guess.
- **Ask for an honest "could not".** A step that could not reproduce the bug
  or write the test should say so in a field (`reproduced: false`,
  `testWritten: false` with a `reason`) rather than produce something that
  looks like success. The next step reads that and adjusts.
- **Demand structured evidence.** Paths, URLs, query results, log excerpts —
  concrete artifacts the next step can consume, not a narrative.
- **Explain the inputs.** For each bound field, say what it means and what to do
  when it is null or empty ("say so in your summary rather than guessing at
  scope").
- **Write for the next step.** Say who consumes each result field and what they
  need from it, in enough detail to act on.
- **Keep it operational.** Numbered procedures where order matters; prose where
  judgement matters.
- **Keep it generic.** A prompt runs on every item routed to its pipeline. It
  says how to work the item in front of it, which the agent already sees; it
  never names the ticket the pipeline was designed around.
