/** A cart page whose total ignores the discount. */
const PAGE = `<body style="font:24px sans-serif;padding:40px">
  <h1>Cart</h1>
  <p>Desk lamp, 20% off</p>
  <button style="font-size:24px" onclick="document.querySelector('output').value='$100'">Add to cart</button>
  <input aria-label="Coupon" style="font-size:24px">
  <p>Total: <output>$0</output></p>`;

export const recording = {
  title: "Checkout ignores the discount",
  plan: [
    { key: "cart", label: "Add a discounted item to the cart" },
    { key: "total", label: "Read the total" },
  ],
  app: { prepare: (page) => page.setContent(PAGE) },
};

export default async function run({ app, terminal, step, verdict }) {
  if (terminal) throw new Error("There should be no terminal");
  await step(
    "cart",
    { note: "The item costs $100 and is 20% off." },
    async (check) => {
      await app.click(app.page.getByLabel("Coupon"));
      await app.type("SAVE20");
      await app.click(app.page.getByRole("button", { name: "Add to cart" }));
      check(
        "The coupon was typed",
        (await app.page.getByLabel("Coupon").inputValue()) === "SAVE20",
      );
    },
  );
  await step("total", { note: "The total should be $80." }, async (check) => {
    const total = app.page.locator("output");
    await app.hover(total);
    await app.zoom(total);
    await app.screenshot("total", { around: total });
    const shown = await total.innerText();
    check("The total is $80", shown === "$80");
    verdict("The page charges the full price", shown === "$100");
  });
}
