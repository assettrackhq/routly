// The device models a template is for: chips over a list of the models units of the protocol have,
// where one nobody has yet can be typed.

import * as Popover from '@radix-ui/react-popover';
import { coversModel, modelKey, TEMPLATE_MODELS, TEMPLATE_TITLE } from '@routly/contract';
import { useState } from 'react';
import { type Unit, type Units, useLoad } from '@/api';
import { ChevronDown, Plus, X } from '@/components/icons';
import { PRESSABLE_CHIP } from '@/components/ui/chip';
import { SearchField } from '@/components/ui/field';
import { base, POPUP, POPUP_HEIGHT, useLayer } from '@/components/ui/field/shared';
import { MENU_ROW } from '@/components/ui/menu';
import { Problem } from '@/components/ui/notice';
import { OptionRows, popupKeyDown } from '@/components/ui/setting-rows';
import { cn } from '@/lib/cn';
import { m } from '@/paraglide/messages.js';
import type { Question } from './draft';

type Device = Pick<Unit, 'protocol' | 'expectedProtocol' | 'model'>;

/** Every model to choose from with its number of units: the chosen ones and those units have. A
 *  unit's model may be longer than a template takes, and is not offered then. */
export function modelsOf(units: Device[], protocol: Question['protocol'], chosen: string[]) {
  const found = new Map(chosen.map((name) => [modelKey(name), { name, count: 0 }]));
  for (const unit of units) {
    const key = modelKey(unit.model);
    if (!key || unit.model.trim().length > TEMPLATE_TITLE) continue;
    if ((unit.protocol ?? unit.expectedProtocol) !== protocol) continue;
    const one = found.get(key) ?? { name: unit.model.trim(), count: 0 };
    one.count += 1;
    found.set(key, one);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function ModelsField({
  protocol,
  value,
  onChange,
  touched,
}: {
  protocol: Question['protocol'];
  value: string[];
  onChange: (next: string[]) => void;
  /** The form was edited, so an empty field may say what is missing. */
  touched: boolean;
}) {
  const layer = useLayer();
  const { data, error } = useLoad<Units>('/vehicles');
  const [query, setQuery] = useState('');
  const models = modelsOf(data?.vehicles ?? [], protocol, value);
  const typed = query.trim();
  const shown = models.filter((one) => modelKey(one.name).includes(modelKey(typed)));
  const exact = models.find((one) => modelKey(one.name) === modelKey(typed));
  const picked = (name: string) => coversModel(value, name);
  const toggle = (name: string) =>
    onChange(picked(name) ? value.filter((one) => one !== name) : [...value, name]);
  const take = (name: string) => {
    if (!picked(name)) onChange([...value, name]);
    setQuery('');
  };
  const wrong =
    value.length > TEMPLATE_MODELS
      ? m.settings_command_error_most_models({ most: TEMPLATE_MODELS })
      : touched && value.length === 0
        ? m.settings_command_error_no_model()
        : null;
  return (
    <>
      <Popover.Root onOpenChange={() => setQuery('')}>
        <Popover.Anchor asChild>
          <div
            className={cn(
              base,
              'flex h-auto! min-h-control min-w-0 flex-wrap items-center gap-1 py-1',
              wrong && 'ring-1 ring-danger',
            )}
          >
            {value.map((name) => (
              <button
                key={name}
                type="button"
                aria-label={m.common_tip_remove({ label: name })}
                title={name}
                onClick={(e) => {
                  // The chip goes with its focus: the next one takes it, or the trigger at the end.
                  (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
                  toggle(name);
                }}
                className={cn(PRESSABLE_CHIP, 'max-w-full')}
              >
                <span className="truncate">{name}</span>
                <X />
              </button>
            ))}
            <Popover.Trigger
              aria-label={m.settings_command_field_models()}
              className="flex min-h-6 min-w-8 flex-1 cursor-pointer items-center justify-between gap-2 rounded-md text-left text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed pointer-coarse:min-h-11"
            >
              <span>{value.length ? null : m.settings_command_field_models_choose()}</span>
              <ChevronDown className="size-3.5 shrink-0" />
            </Popover.Trigger>
          </div>
        </Popover.Anchor>
        <Popover.Portal container={layer}>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={8}
            onKeyDown={popupKeyDown}
            className={cn(
              POPUP,
              POPUP_HEIGHT,
              'w-[var(--radix-popper-anchor-width)] overflow-y-auto p-1',
            )}
          >
            <SearchField
              aria-label={m.settings_command_field_models_search()}
              placeholder={m.settings_command_field_models_search()}
              autoFocus
              data-popup-search=""
              maxLength={TEMPLATE_TITLE}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                // What was typed, never a longer name it begins: that is another device.
                if (e.key === 'Enter' && typed) take(exact?.name ?? typed);
              }}
              className="mb-1"
            />
            <OptionRows
              options={shown.map(({ name, count }) => ({
                value: name,
                label: name,
                group: m.settings_command_text_models_of({ protocol }),
                note: data ? m.settings_command_text_model_units({ count }) : undefined,
              }))}
              on={picked}
              onPick={toggle}
            />
            {typed && !exact ? (
              <button type="button" className={MENU_ROW} onClick={() => take(typed)}>
                <Plus className="text-muted-foreground" />
                <span className="truncate">
                  {m.settings_command_button_add_model({ model: typed })}
                </span>
              </button>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Problem error={wrong ?? error} />
      {data && value.length ? (
        <p className="text-label text-muted-foreground">
          {m.settings_command_text_fits({
            fits: models.reduce((sum, one) => sum + (picked(one.name) ? one.count : 0), 0),
            all: data.vehicles.length,
          })}
        </p>
      ) : null}
    </>
  );
}
