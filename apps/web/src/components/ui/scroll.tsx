// A stable gutter keeps the content width fixed even when the list starts to overflow.
import type { ReactNode, Ref } from 'react';
import { cn } from '@/lib/cn';

export function ScrollArea({
  className,
  children,
  ref,
}: {
  className?: string;
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={ref}
      className={cn(
        'min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable]',
        className,
      )}
    >
      {children}
    </div>
  );
}
