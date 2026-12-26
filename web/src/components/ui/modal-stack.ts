/**
 * Every open dialog on the page, oldest first. Dialogs teleport to the body in the order their
 * components mounted, not the order they open, so without this a confirmation asked from inside
 * another dialog could appear underneath it.
 */
const stack: symbol[] = [];
const BASE_LAYER = 50;
const LAYER_STEP = 10;

let layers = new Map<symbol, number>();
let releaseScroll: (() => void) | undefined;

/** Adds a dialog on top of the open ones and returns the layer it belongs to. */
export function openLayer(id: symbol): number {
  closeLayer(id, false);
  const layer = Math.max(BASE_LAYER - LAYER_STEP, ...layers.values()) + LAYER_STEP;
  stack.push(id);
  layers.set(id, layer);
  releaseScroll ??= lockPageScroll();
  return layer;
}

export function closeLayer(id: symbol, unlock = true): void {
  const index = stack.indexOf(id);
  if (index >= 0) stack.splice(index, 1);
  layers.delete(id);
  if (!unlock || stack.length) return;
  layers = new Map();
  releaseScroll?.();
  releaseScroll = undefined;
}

export const hasOpenLayer = (): boolean => stack.length > 0;
export const isTopLayer = (id: symbol): boolean => stack.at(-1) === id;

/** Stops the page behind from scrolling, keeping the width its scrollbar took so nothing jumps sideways. */
function lockPageScroll(): () => void {
  const root = document.documentElement;
  const { overflow } = root.style;
  const { paddingRight } = document.body.style;
  const scrollbar = window.innerWidth - root.clientWidth;
  root.style.overflow = "hidden";
  if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
  return () => {
    root.style.overflow = overflow;
    document.body.style.paddingRight = paddingRight;
  };
}
