/** A page and an API that agree, so the reported bug is not there. */
import { createServer } from "node:http";

const server = createServer((request, response) => {
  if (request.url === "/api/cart") return response.end('{"total":80}\n');
  response.setHeader("content-type", "text/html");
  response.end(`<body style="font:28px sans-serif;padding:40px"><h1>Cart</h1>
    <button style="font-size:28px" onclick="fetch('/api/cart').then(r=>r.json()).then(c=>document.querySelector('output').value='$'+c.total)">Refresh</button>
    <p>Total: <output>-</output></p>`);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}`;

export const recording = {
  title: "The page and the API disagree about the total",
  plan: [
    { key: "page", label: "Load the total in the page" },
    { key: "api", label: "Ask the API for the total" },
    { key: "compare", label: "Compare the two" },
  ],
  app: {
    prepare: (page) => page.goto(url),
    viewport: { width: 1280, height: 720 },
  },
  terminal: { cwd: "/tmp" },
};

// The server is left running on purpose: the recorder must still exit.
export default async function run({ app, terminal, step, verdict }) {
  const total = app.page.locator("output");
  await step(
    "page",
    { focus: "app", note: "The page shows the total after a refresh." },
    async (check) => {
      await app.click(app.page.getByRole("button", { name: "Refresh" }));
      await app.page.getByText("$80").waitFor();
      check("The page shows a total", true);
    },
  );
  let output;
  await step(
    "api",
    { focus: "terminal", note: "The API returns the discounted total." },
    async (check) => {
      ({ output } = await terminal.run(`curl -s ${url}/api/cart`));
      check("The API says 80", output === '{"total":80}');
    },
  );
  await step(
    "compare",
    { focus: "split", note: "Both say 80, so the report does not hold here." },
    async () => {
      await app.hover(total);
      await terminal.run("echo compared");
      verdict(
        "The page and the API disagree",
        (await total.innerText()) !== "$80",
      );
    },
  );
}
