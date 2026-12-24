/** Keeps an element's drawn height as the custom property `name` on `on`, for the CSS of what scrolls or
 *  sticks under it: measured rather than assumed, since the text size, a long name wrapping and the safe
 *  area all move it. What it returns stops it and takes the property off, so a ref callback may return it. */
export function keepHeight(el: HTMLElement, on: HTMLElement, name: string): () => void {
  const keep = () => on.style.setProperty(name, `${el.getBoundingClientRect().height}px`);
  keep();
  // jsdom has none, and lays nothing out to measure
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(keep);
  observer?.observe(el);
  return () => { observer?.disconnect(); on.style.removeProperty(name); };
}
