// The body of the one unit panel: its summary and open tab scroll together, with the strip stuck
// under the panel head, while modules whose own list scrolls fill the height left.

import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { ScrollArea } from '@/components/ui/scroll';
import { cn } from '@/lib/cn';
import type { ModuleKey } from './modules';

/** The modules whose own list scrolls: they fill the height left. */
export const FILLS: readonly ModuleKey[] = ['timeline', 'video', 'trips', 'media'];

export function PanelScroll({
  unitId,
  module,
  summary,
  strip,
  tabbed,
  children,
}: {
  unitId: string;
  module: ModuleKey | null;
  summary: ReactNode;
  strip: ReactNode;
  /** Whether a tab strip is shown: false while editing or with no tabs. */
  tabbed: boolean;
  /** The open tab's content, or null. */
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const at = useRef({ unit: unitId, top: 0, height: 0 });
  const fill = Boolean(children) && module !== null && FILLS.includes(module);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      at.current = { ...at.current, top: el.scrollTop, height: el.clientHeight };
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new tab or unit is the trigger
  useLayoutEffect(() => {
    const el = scroller.current;
    const top = head.current;
    if (!el || !top) return;
    const keep = at.current.unit === unitId ? Math.min(at.current.top, top.offsetHeight) : 0;
    const body = content.current;
    if (body) {
      const stripHeight = body.offsetTop - top.offsetTop - top.offsetHeight;
      // A short tab would otherwise clamp the scroll and bring the summary back down.
      body.style.setProperty(
        '--keep',
        keep > 0 ? `${keep + at.current.height - top.offsetHeight - stripHeight}px` : '0px',
      );
    }
    el.scrollTop = keep;
    at.current = { ...at.current, unit: unitId, top: keep };
  }, [unitId, module]);

  // The overscroll override lets a wheel at the end of an inner list carry on to the summary.
  return (
    <ScrollArea
      ref={scroller}
      className={cn(
        'flex-1',
        tabbed && '[--strip:calc(var(--spacing-control)+1rem)] pointer-coarse:[--strip:3.75rem]',
        // The inner list has the one scrollbar: two would lie on each other at the same edge.
        fill && '[container-type:size] [scrollbar-gutter:auto] [scrollbar-width:none] [&>div]:mr-0',
      )}
    >
      <div className={cn('flex flex-col', fill && 'min-h-[100cqh]')}>
        <div ref={head} className="shrink-0">
          {summary}
        </div>
        {strip}
        {children ? (
          <div
            key={module}
            ref={content}
            className={
              fill
                ? 'flex min-h-[min(max(var(--keep,0px),22.5rem),calc(100cqh-var(--strip,0px)))] max-h-[calc(100cqh-var(--strip,0px))] flex-1 basis-0 flex-col [&_.overscroll-contain]:overscroll-auto'
                : 'min-h-[var(--keep,0px)] [--under:var(--strip,0px)]'
            }
          >
            {children}
          </div>
        ) : null}
      </div>
    </ScrollArea>
  );
}
