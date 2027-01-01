/** Commands that are easy to get wrong: silent, failing, clearing, long, wrapped. */
import assert from "node:assert/strict";

export const recording = {
  title: "The export command prints rows twice",
  plan: [
    { key: "quiet", label: "Run commands that print little" },
    { key: "output", label: "Run commands that print a lot" },
    { key: "export", label: "Export the rows" },
  ],
  terminal: { cwd: "/tmp", env: { SECRET_TOKEN: "hunter2-do-not-store" } },
};

export default async function run({ app, terminal, step, verdict }) {
  assert.equal(app, undefined);
  await step(
    "quiet",
    { note: "Silent, failing and clearing commands." },
    async (check) => {
      assert.deepEqual(await terminal.run("true"), { exitCode: 0, output: "" });
      assert.deepEqual(await terminal.run("(exit 3)"), {
        exitCode: 3,
        output: "",
      });
      assert.deepEqual(await terminal.run("printf 'no newline'"), {
        exitCode: 0,
        output: "no newline",
      });
      assert.deepEqual(await terminal.run("clear"), {
        exitCode: 0,
        output: "",
      });
      assert.deepEqual(await terminal.run("clear"), {
        exitCode: 0,
        output: "",
      });
      assert.deepEqual(await terminal.run("clear; echo after"), {
        exitCode: 0,
        output: "after",
      });
      assert.deepEqual(await terminal.run("true", { clear: true }), {
        exitCode: 0,
        output: "",
      });
      assert.equal((await terminal.run('test -n "$SECRET_TOKEN"')).exitCode, 0);
      check("Silent commands work", true);
    },
  );
  await step(
    "output",
    { note: "Scrolling and wrapped lines are read in full." },
    async (check) => {
      const rows = Array.from({ length: 300 }, (_, i) => i + 1).join("\n");
      assert.equal((await terminal.run("seq 300")).output, rows);
      const wide = await terminal.run("printf 'x%.0s' $(seq 400); echo");
      assert.equal(wide.output, "x".repeat(400));
      check("All 300 rows were read", true);
    },
  );
  await step(
    "export",
    { note: "Each row should appear once." },
    async (check) => {
      const { output } = await terminal.run(
        "printf 'row 1\\nrow 1\\n'; sleep 3",
        { clear: true },
      );
      check("Each row appears once", output !== "row 1\nrow 1");
      verdict("Rows are printed twice", output === "row 1\nrow 1");
    },
  );
}
