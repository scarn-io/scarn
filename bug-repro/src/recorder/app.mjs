import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ZOOM_MS, closeUp, fullView } from "./zoom.mjs";

export function appPane(page, timeline, screenshots) {
  const { app: viewport } = timeline.viewports;
  const boxOf = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error(`Not visible: ${locator}`);
    return box;
  };
  const moveTo = async (locator) => {
    const box = await boxOf(locator);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    timeline.pointer.push({ t: Date.now(), x, y, click: false });
    await delay(350);
    return { x, y };
  };
  return {
    page,
    async hover(locator) {
      await moveTo(locator);
    },
    async click(locator) {
      const { x, y } = await moveTo(locator);
      timeline.pointer.push({ t: Date.now(), x, y, click: true });
      await locator.click();
    },
    async type(text) {
      await page.keyboard.type(text, { delay: 35 });
    },
    async zoom(locator) {
      const view = closeUp(await boxOf(locator), viewport);
      timeline.zooms.push({ t: Date.now(), view });
      await delay(ZOOM_MS + 100);
    },
    async screenshot(name, { around } = {}) {
      if (!/^[\w-]+$/u.test(name) || name === "error") {
        throw new Error(
          `Bad screenshot name "${name}": use letters, digits, - and _ ("error" is reserved)`,
        );
      }
      const clip = around
        ? closeUp(await boxOf(around), viewport)
        : fullView(viewport);
      await page.screenshot({ path: join(screenshots, `${name}.png`), clip });
    },
  };
}
