// Which lines of the unit list are drawn: those near what is scrolled into view, and those around
// the one the keyboard is on, wherever the list has been scrolled since, so Tab goes on from it.
import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';

/** A stretch of the list, in pixels from its top. */
type Span = readonly [from: number, to: number];

/** How far a scroll goes before the drawn lines change, and how much is drawn past either edge. */
const STEP = 600;

export type Near = { spans: readonly Span[]; line: number; head: number };

/** Before anything is measured: the top of the list, at a line's and a header's usual heights. */
const START: Near = { spans: [[0, 2 * STEP]], line: 59, head: 36 };

/** The places, out of `count` lines the first of which starts at `top`, that touch a span. */
export function placesIn(spans: readonly Span[], top: number, count: number, line: number) {
  const places = new Set<number>();
  for (const [from, to] of spans) {
    const end = Math.min(count, Math.ceil((to - top) / line));
    for (let i = Math.max(0, Math.floor((from - top) / line)); i < end; i++) places.add(i);
  }
  return [...places].sort((a, b) => a - b);
}

const heightOf = (el: Element | null) => el?.getBoundingClientRect().height;

export function useNear(
  scroller: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
): Near {
  const [near, setNear] = useState(START);

  function read() {
    const box = scroller.current;
    const root = list.current;
    // Hidden behind an open unit it has no height, and keeps what it had for the way back.
    if (!box?.clientHeight || !root) return;
    const line = heightOf(root.querySelector('[data-line]')) ?? near.line;
    const head = heightOf(root.querySelector('[data-head]')) ?? near.head;
    const top = Math.floor(box.scrollTop / STEP) * STEP;
    const spans: Span[] = [
      [top - STEP, top + box.clientHeight + 2 * STEP],
      // The last line too, for Shift+Tab into the list from what follows it.
      [root.clientHeight - line, root.clientHeight],
    ];
    const at = document.activeElement;
    if (at && root.contains(at)) {
      const y = Math.round(at.getBoundingClientRect().top - root.getBoundingClientRect().top);
      spans.push([y - 2 * line, y + 3 * line]);
    }
    const next = { spans, line, head };
    setNear((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  }

  // After every render: a fold or a search moves the lines without a scroll.
  useLayoutEffect(read);
  // Not in a layout effect: that runs before the ref of a scroller mounted together with the list is
  // set. The observer's first call is the first reading.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `read` is new on every render and reads only refs and what it measures
  useEffect(() => {
    const box = scroller.current;
    const root = list.current;
    if (!box || !root) return;
    const sizes = new ResizeObserver(read);
    sizes.observe(box);
    box.addEventListener('scroll', read, { passive: true });
    root.addEventListener('focusin', read);
    return () => {
      sizes.disconnect();
      box.removeEventListener('scroll', read);
      root.removeEventListener('focusin', read);
    };
  }, [scroller, list]);
  return near;
}
