// A unit's model as one row: the catalogue of the protocol, the models the fleet already carries,
// and whatever was typed. A fleet spelling or a name the catalogue does not list is kept as it is,
// and the catalogue is filtered by the protocol the unit actually joins as.

import { type ModelChoice, modelChoices, modelKey, type UnitProtocol } from '@routly/contract';
import { useState } from 'react';
import { type Units, useLoad } from '@/api';
import { type Icon, Plus, X } from '@/components/icons';
import { SearchField } from '@/components/ui/field';
import { MENU_ROW } from '@/components/ui/menu';
import { MenuRow, OptionRows } from '@/components/ui/setting-rows';
import { m } from '@/paraglide/messages.js';

/** 0 is a model the fleet already carries, 1 the catalogue, 2 a family that names a range. */
const groupOf = (one: ModelChoice) => (one.entry?.kind === 'family' ? 2 : one.count > 0 ? 0 : 1);

export function ModelMenu({
  icon,
  label,
  protocol,
  value,
  onChange,
  disabled,
  placeholder,
}: {
  icon: Icon;
  label: string;
  protocol: UnitProtocol | null;
  value: string;
  onChange: (name: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const { data } = useLoad<Units>('/vehicles');
  const [query, setQuery] = useState('');
  const choices = modelChoices({
    protocol,
    fleet: data?.vehicles ?? [],
    chosen: value.trim() ? [value] : [],
  });
  const typed = query.trim();
  const needle = modelKey(typed);
  const matched = choices.filter((one) => !needle || modelKey(one.name).includes(needle));
  const captions = [
    m.settings_term_models_fleet(),
    m.settings_term_models_catalogue(),
    m.settings_term_models_families(),
  ];
  const ranked = [0, 1, 2].map((rank) =>
    matched.filter((one) => groupOf(one) === rank).sort((a, b) => a.name.localeCompare(b.name)),
  );
  const exact = choices.find((one) => modelKey(one.name) === needle);
  const note = choices.find((one) => modelKey(one.name) === modelKey(value))?.entry?.note ?? null;
  return (
    <MenuRow
      icon={icon}
      label={label}
      value={value.trim() ? value : (placeholder ?? m.common_badge_none())}
      disabled={disabled}
    >
      {(close) => {
        const pick = (name: string) => {
          onChange(name);
          setQuery('');
          close();
        };
        return (
          <>
            <SearchField
              aria-label={m.settings_field_model_search()}
              placeholder={m.settings_field_model_search()}
              autoFocus
              data-popup-search=""
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={(e) => {
                // What was typed, never a longer name it begins: that is another device.
                if (e.key === 'Enter' && typed) pick(exact?.name ?? typed);
              }}
              className="mb-1"
            />
            {ranked.map((group, rank) =>
              group.length ? (
                <OptionRows
                  key={captions[rank]}
                  options={group.map(({ name, count }) => ({
                    value: name,
                    label: name,
                    group: captions[rank],
                    note: count > 0 ? m.settings_command_text_model_units({ count }) : undefined,
                  }))}
                  on={(v) => modelKey(v) === modelKey(value)}
                  onPick={pick}
                />
              ) : null,
            )}
            {typed && !exact ? (
              <button type="button" className={MENU_ROW} onClick={() => pick(typed)}>
                <Plus className="text-muted-foreground" />
                <span className="truncate">{m.settings_button_use_model({ model: typed })}</span>
              </button>
            ) : null}
            {value.trim() ? (
              <button type="button" className={MENU_ROW} onClick={() => pick('')}>
                <X className="text-muted-foreground" />
                <span className="truncate">{m.common_badge_none()}</span>
              </button>
            ) : null}
            <p className="px-2.5 pt-1.5 pb-1 text-caption text-muted-foreground">
              {note ?? m.settings_tip_models_protocol()}
            </p>
          </>
        );
      }}
    </MenuRow>
  );
}
