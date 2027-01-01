import assert from "node:assert/strict";
import { test } from "node:test";
import { closeUp, fullView } from "../src/recorder/zoom.mjs";

const viewport = { width: 1280, height: 720 };

test("a close-up keeps the page's shape, stays on the page and holds the box", () => {
  for (const box of [
    { x: 0, y: 0, width: 10, height: 10 },
    { x: 1270, y: 710, width: 10, height: 10 },
    { x: 300, y: 200, width: 600, height: 40 },
    { x: 300, y: 50, width: 40, height: 400 },
  ]) {
    const view = closeUp(box, viewport);
    assert.ok(Math.abs(view.width / view.height - 16 / 9) < 1e-9);
    assert.ok(view.x >= 0 && view.x + view.width <= viewport.width);
    assert.ok(view.y >= 0 && view.y + view.height <= viewport.height);
    assert.ok(view.x <= box.x && view.x + view.width >= box.x + box.width);
    assert.ok(view.y <= box.y && view.y + view.height >= box.y + box.height);
    assert.ok(viewport.width / view.width <= 2.5);
  }
});

test("something as large as the page isn't zoomed", () => {
  assert.deepEqual(closeUp(fullView(viewport), viewport), fullView(viewport));
});
