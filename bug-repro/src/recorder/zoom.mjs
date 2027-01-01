/** Close-ups: which part of the page to show, and how the video gets there. */
const MARGIN = 48;
const MAX_ZOOM = 2.5;
const EASE_SECONDS = 0.5;
export const ZOOM_MS = EASE_SECONDS * 1000;

const clamp = (value, max) => Math.min(Math.max(value, 0), Math.max(max, 0));

export const fullView = ({ width, height }) => ({ x: 0, y: 0, width, height });

/** The part of the page to show so that `box` fills it, in the page's shape. */
export function closeUp(box, viewport) {
  const width = Math.min(
    viewport.width,
    Math.max(
      box.width + MARGIN * 2,
      ((box.height + MARGIN * 2) * viewport.width) / viewport.height,
      viewport.width / MAX_ZOOM,
    ),
  );
  const height = (width * viewport.height) / viewport.width;
  return {
    x: clamp(box.x + box.width / 2 - width / 2, viewport.width - width),
    y: clamp(box.y + box.height / 2 - height / 2, viewport.height - height),
    width,
    height,
  };
}

/** ffmpeg expressions for the view at time `t`, given `{ t, view }` in order. */
export function viewPath(views) {
  const axis = (key) =>
    views.slice(1).reduce((sum, { t, view }, i) => {
      const by = view[key] - views[i].view[key];
      if (by === 0) return sum;
      const progress = `clip((t-${t.toFixed(3)})/${EASE_SECONDS},0,1)`;
      return `${sum}+(${by.toFixed(3)})*${progress}*${progress}*(3-2*${progress})`;
    }, views[0].view[key].toFixed(3));
  return {
    x: `(${axis("x")})`,
    y: `(${axis("y")})`,
    width: `(${axis("width")})`,
  };
}
