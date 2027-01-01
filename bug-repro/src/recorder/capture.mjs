/** Saves every frame Chromium paints for a page, with its wall-clock time. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { until } from "./util.mjs";

export async function capture(page, dir, viewport, scale) {
  await mkdir(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  const writes = [];
  let failure;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${String(frames.length).padStart(6, "0")}.jpg`;
    frames.push({ t: metadata.timestamp * 1000, file });
    writes.push(
      writeFile(join(dir, file), Buffer.from(data, "base64")).catch((error) => {
        failure ??= error;
      }),
    );
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: viewport.width * scale,
    maxHeight: viewport.height * scale,
    everyNthFrame: 1,
  });
  await until(() => frames.length > 0, `the first frame in ${dir}`);
  return {
    frames,
    async stop() {
      // Fails when the script closed the page; the frames so far still count.
      await cdp.send("Page.stopScreencast").catch(() => {});
      await Promise.all(writes);
      if (failure) throw failure;
    },
  };
}
