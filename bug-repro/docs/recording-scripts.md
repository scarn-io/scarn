# Recording scripts

A recording script replays a bug while `bug-repro record` films it. It is a plain `.mjs` file with no imports from this package: everything it needs is passed in.

```js
export const recording = {
  title: "Checkout ignores the discount",
  plan: [
    { key: "cart", label: "Add a discounted item to the cart" },
    { key: "total", label: "Compare the total with the API" },
  ],
  app: {
    // Signs in and opens the first page. Runs before filming starts.
    async prepare(page) {
      await page.goto("http://localhost:3000/cart");
    },
  },
  terminal: { cwd: "/workspace", env: { LOG_LEVEL: "warn" } },
};

export default async function run({ app, terminal, step, verdict }) {
  await step(
    "cart",
    { focus: "app", note: "The item is 20% off." },
    async (check) => {
      const button = app.page.getByRole("button", { name: "Add to cart" });
      await app.click(button);
      check(
        "The cart has one item",
        (await app.page.getByTestId("cart-count").innerText()) === "1",
      );
    },
  );

  await step(
    "total",
    { focus: "split", note: "The API applies the discount. The page doesn't." },
    async () => {
      const { exitCode, output } = await terminal.run(
        "curl -s localhost:3000/api/cart",
      );
      if (exitCode !== 0) throw new Error("The cart API failed");
      const total = app.page.getByTestId("total");
      await app.zoom(total);
      await app.screenshot("total", { around: total });
      const shown = await total.innerText();
      verdict(
        "The page shows the full price",
        shown === "$100" && output.includes('"total":80'),
      );
    },
  );
}
```

## `recording`

| Field      | Meaning                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `title`    | Heading in the video.                                                                                  |
| `plan`     | Every step, in order, as `{ key, label }`. Shown as a checklist beside the panes.                      |
| `app`      | `{ prepare(page), viewport? }`. Leave out for a bug with no user interface.                            |
| `terminal` | `{ cwd, env? }`. Leave out for a bug with no commands. At least one of `app` and `terminal` is needed. |

When only one pane exists, it fills the video and `focus` can be left out.

## What `run` gets

| Helper                                          | Use                                                                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `step(key, { focus, note }, fn)`                | One item of the plan. `focus` is `"app"`, `"terminal"` or `"split"`; `note` is the caption.       |
| `check(text, ok)`                               | Passed to a step's `fn`. Records a fact with a ✓ or ✗. It doesn't decide the outcome.             |
| `verdict(text, present)`                        | Says whether the bug is present. Call it exactly once.                                            |
| `app.page`                                      | The Playwright page.                                                                              |
| `app.click(locator)`, `app.hover(locator)`      | Like Playwright's, with a visible pointer.                                                        |
| `app.type(text)`                                | Types into the focused field at a readable speed.                                                 |
| `app.zoom(locator)`                             | Fills the browser pane with this part of the page until the step ends.                            |
| `app.screenshot(name, { around? })`             | Saves `screenshots/<name>.png`. With `around`, only that part of the page.                        |
| `terminal.run(command, { clear?, timeoutMs? })` | Types a command, waits for it and returns `{ exitCode, output }`. A failed command doesn't throw. |

Rules the recorder enforces:

- Run each step once, and `await` it.
- `verdict` takes a real `true` or `false`. Word its text as the bug itself ("The page shows the full price"): when the bug is absent, the video says "Checked for:" before it.
- `terminal.run` takes a single line. It throws if the command takes longer than `timeoutMs` (60 seconds by default).
- Screenshot names use only letters, digits, `-` and `_`. `error` is reserved.
- Only the original app page is filmed, not popups or new tabs.

`env` is never saved, but anything a command prints or the app shows is.

## What comes out

`bug-repro record repro.mjs --out out/recording` writes:

- `video.mp4`: the panes, plan and captions in one video, with long waits shortened.
- `transcript.txt`: every command with its output and exit code, when there is a terminal.
- `screenshots/`: what `app.screenshot` saved, plus `error.png` if the script broke with the app open.
- `timeline.json`: steps, checks, verdict and frame times.
- `frames/`: the raw images, so `bug-repro compose` can rebuild the video.

| Exit code | Meaning                                                                                        |
| --------- | ---------------------------------------------------------------------------------------------- |
| 0         | `verdict` said the bug is present.                                                             |
| 1         | `verdict` said it is not.                                                                      |
| 2         | The script threw, never called `verdict`, or a tool failed. A video is still made if possible. |
