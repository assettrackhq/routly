// The "more" button: actions a pane needs now and then, kept out of its main row.
import * as Popover from '@radix-ui/react-popover';
import { type ComponentProps, Fragment, type ReactNode, useState } from 'react';
import { Copy, Ellipsis, Sliders, Trash2 } from '@/components/icons';
import { POPUP, POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import { Button } from './button';
import { Check, SwitchTrack } from './field';

/** One row of a menu, for a popover that lists more than MoreMenu's items can carry. */
export const MENU_ROW =
  'flex min-h-row w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-body hover:bg-muted disabled:text-muted-foreground [&_svg]:size-4';

/** A menu row that turns something on or off: the whole row is the checkbox's label. */
export function MenuCheck(props: ComponentProps<typeof Check>) {
  return (
    <div
      className={cn(
        MENU_ROW,
        'p-0 [&>label]:flex-1 [&>label]:gap-2.5 [&>label]:px-2.5 [&>label]:py-2',
      )}
    >
      <Check {...props} />
    </div>
  );
}

export type MenuItem = {
  label: string;
  /** A second, smaller line under the label, such as a custom command's raw text. */
  detail?: string;
  /** Tells the row apart where another may have the same label, such as a name people type. */
  key?: string;
  /** Whether the choice the row stands for is the one made; left out for an action. */
  pressed?: boolean;
  /** Turns something on or off: a switch at the right, and the menu stays open. */
  on?: boolean;
  /** Small, at the right, such as how many a group holds; the label before it is cut to fit. */
  value?: string;
  /** A rule over the row. */
  divided?: boolean;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Captions a run of rows, as `Options` does: Types over the types, Presets over the presets. */
  group?: string;
};

export const duplicateItem = (onSelect: () => void): MenuItem => ({
  label: m.common_button_duplicate(),
  icon: <Copy />,
  onSelect,
});

/** Delete or Remove: the row that drops the thing the menu belongs to. */
export const deleteItem = (onSelect: () => void, label = m.common_button_delete()): MenuItem => ({
  label,
  icon: <Trash2 />,
  onSelect,
  danger: true,
});

export function MoreMenu({
  items,
  label = m.kit_tip_more(),
  trigger,
  defaultOpen = false,
  empty,
  onOpenChange,
}: {
  items: MenuItem[];
  label?: string;
  /** A button of its own in place of the ⋯, such as "New dashboard". */
  trigger?: ReactNode;
  /** Open once on mount, for a menu that is the next step of the action that made it. */
  defaultOpen?: boolean;
  /** What the open menu says when it has no rows; without it an empty menu is not shown. */
  empty?: ReactNode;
  /** Told when the menu opens or closes, so what fills it can be read then. */
  onOpenChange?: (open: boolean) => void;
}) {
  const layer = useLayer();
  const [open, setOpen] = useState(defaultOpen);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  if (items.length === 0 && empty === undefined) return null;
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger asChild>
        {trigger ?? (
          <Button variant="ghost" size="icon" aria-label={label} title={label}>
            <Ellipsis className="size-4" />
          </Button>
        )}
      </Popover.Trigger>
      <Popover.Portal container={layer}>
        <Popover.Content
          align="start"
          aria-label={label}
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            POPUP,
            POPUP_HEIGHT,
            'overflow-y-auto p-1',
            items.some((item) => item.value !== undefined || item.detail !== undefined)
              ? 'w-60'
              : 'w-48',
          )}
        >
          {items.length ? (
            <MenuRows items={items} onPicked={() => change(false)} />
          ) : (
            <p className="px-2.5 py-2 text-label text-muted-foreground">{empty}</p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function MenuLabel({ label, detail }: { label: string; detail: string | undefined }) {
  return (
    <span className="grid min-w-0 flex-1 grid-cols-1 gap-0.5 text-body">
      <span
        className={cn('truncate', detail && 'whitespace-pre', detail === label && 'font-mono')}
        title={label}
      >
        {label}
      </span>
      {detail && detail !== label ? (
        <span
          className="truncate whitespace-pre font-mono text-caption text-muted-foreground"
          title={detail}
        >
          {detail}
        </span>
      ) : null}
    </span>
  );
}

/** The rows of a menu: a pick closes it, then does what the row says; a switch leaves it open. */
function MenuRows({ items, onPicked }: { items: MenuItem[]; onPicked: () => void }) {
  return items.map((item, i) => (
    <Fragment key={item.key ?? item.label}>
      {item.divided ? <div className="-mx-1 my-1 h-px bg-border" /> : null}
      {item.group && item.group !== items[i - 1]?.group ? (
        <h3 className="px-2.5 pt-2 pb-1 text-label text-muted-foreground">{item.group}</h3>
      ) : null}
      <button
        type="button"
        disabled={item.disabled}
        aria-pressed={item.pressed}
        {...(item.on === undefined ? {} : { role: 'switch', 'aria-checked': item.on })}
        onClick={() => {
          if (item.on === undefined) onPicked();
          item.onSelect();
        }}
        className={cn(
          MENU_ROW,
          'pointer-coarse:min-h-11',
          item.danger ? 'text-danger' : '[&_svg]:text-muted-foreground',
        )}
      >
        {item.icon}
        {item.detail === undefined && item.value === undefined ? (
          <span className="min-w-0 flex-1 wrap-anywhere">{item.label}</span>
        ) : (
          <MenuLabel label={item.label} detail={item.detail} />
        )}
        {item.value === undefined ? null : (
          <span className="shrink-0 text-label text-muted-foreground">{item.value}</span>
        )}
        {item.on === undefined ? null : <SwitchTrack checked={item.on} />}
      </button>
    </Fragment>
  ));
}

/** The ⚙ at the end of a page's toolbar: making another of what the page shows, and what to do with the open one. */
export function GearMenu({ items }: { items: MenuItem[] }) {
  return (
    <MoreMenu
      items={items}
      label={m.common_term_settings()}
      trigger={
        <Button
          variant="outline"
          size="icon"
          aria-label={m.common_term_settings()}
          title={m.common_term_settings()}
        >
          <Sliders className="size-4" />
        </Button>
      }
    />
  );
}
