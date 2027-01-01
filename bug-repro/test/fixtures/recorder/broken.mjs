/** Breaks in the way named by BROKEN_BY. */
const how = process.env.BROKEN_BY;

export const recording = {
  title: "A script that breaks",
  plan: [
    { key: "one", label: "Works" },
    { key: "two", label: "Breaks" },
    { key: "three", label: "Never reached" },
  ],
  app: { prepare: (page) => page.setContent("<h1>App</h1>") },
  ...(how === "timeout" && { terminal: { cwd: "/tmp" } }),
};

export default async function run({ app, terminal, step, verdict }) {
  await step("one", { focus: "app", note: "This works." }, async (check) => {
    check("The page loaded", await app.page.getByText("App").isVisible());
  });
  const two = step("two", { focus: "app", note: "This breaks." }, async () => {
    if (how === "no-await") {
      verdict("Too early", true);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    if (how === "throw") throw new Error("broken on purpose");
    if (how === "two-verdicts") {
      verdict("First", true);
      try {
        verdict("Second", true);
      } catch {
        // Swallowed on purpose: the recorder must still notice.
      }
    }
    if (how === "screenshot") await app.screenshot("../../escaped");
    if (how === "timeout") await terminal.run("sleep 60", { timeoutMs: 1000 });
    if (how === "hang")
      await new Promise((resolve) => setTimeout(resolve, 60_000));
  });
  if (how !== "no-await") await two;
}
