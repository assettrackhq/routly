import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import type { Sensor, UnitGroup } from '@/api';
import { ClipStack } from '@/components/icons';
import { unit } from '@/mock/fixtures/units';
import { chosenChips, EVENTS } from './badges';
import { Worklist } from './Worklist';

const icon = renderToStaticMarkup(<ClipStack className="size-3.25" />);

const list = (openEvents: number, badged = true) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Worklist
        units={[unit('v1', 'Van 1', 'AB 1', 'moving', { openEvents })]}
        chosen={null}
        onPick={() => {}}
        lines={
          badged ? { chips: [EVENTS], readings: null, error: null, onSensor: () => {} } : undefined
        }
      />
    </MemoryRouter>,
  );

it('says how many tasks are open, with the icon Tasks has, and nothing at none', () => {
  const three = list(3);
  expect(three).toContain('aria-label="3 open tasks"');
  expect(three).toContain('title="3 open tasks"');
  expect(three).toContain(`${icon}3<`);
  expect(list(1)).toContain('aria-label="1 open task"');
  for (const none of [list(0), list(3, false)]) {
    expect(none).not.toContain('open task');
    expect(none).not.toContain(icon);
  }
});

it('shows no reading of a card or lens for a unit without a camera', () => {
  const card: Sensor = {
    key: 'c',
    label: 'Card',
    type: 'storage',
    value: '61 %',
    raw: 61,
    unit: '%',
    icon: 'dot',
    state: null,
    at: '2026-01-01T00:00:00Z',
  };
  const badge = (cameraChannels: number | null) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <Worklist
          units={[unit('v1', 'Van 1', 'AB 1', 'moving', { cameraChannels })]}
          chosen={null}
          onPick={() => {}}
          lines={{
            chips: chosenChips(['sensor:card'], []),
            readings: new Map([['v1', [card]]]),
            error: null,
            onSensor: () => {},
          }}
        />
      </MemoryRouter>,
    );
  expect(badge(2)).toContain('61 %');
  expect(badge(null)).not.toContain('61 %');
  expect(badge(null)).toContain('>–<');
});

const van = (id: string, openEvents: number) => unit(id, `Van ${id}`, id, 'moving', { openEvents });
const GROUPS: UnitGroup[] = [
  { id: 'a', name: 'North', unitIds: ['v1', 'v2'], createdAt: '' },
  { id: 'b', name: 'South', unitIds: ['v2'], createdAt: '' },
  { id: 'c', name: 'Empty', unitIds: [], createdAt: '' },
];
const UNITS = [van('v1', 3), van('v2', 9), van('v3', 0)];
const sections = (groups = GROUPS, skipEmpty = false, units = UNITS) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <Worklist units={units} chosen={null} onPick={() => {}} {...{ groups, skipEmpty }} />
    </MemoryRouter>,
  );
const names = (html: string) =>
  [...html.matchAll(/<h3[\s\S]*?title="([^"]*)"/g)].map((match) => match[1]);

it('splits into a section for each group, an empty one too, with its units and tasks counted', () => {
  const html = sections();
  expect(names(html)).toEqual(['North', 'South', 'Empty', 'No group']);
  expect(html.match(/>Van v2</g)).toHaveLength(2);
  expect(html.match(/aria-label="\d+ open tasks?"/g)).toEqual([
    'aria-label="12 open tasks"',
    'aria-label="9 open tasks"',
  ]);
  expect(html).toContain('>1 unit<');
  expect(html).toContain('>0 units<');
  expect(names(sections(GROUPS, true))).toEqual(['North', 'South', 'No group']);
  expect(names(sections([]))).toEqual([]);
});

it('keeps the picked empty group and every group for a loaded empty fleet', () => {
  const picked = sections([GROUPS[2] as UnitGroup], false, []);
  expect(names(picked)).toEqual(['Empty']);
  expect(picked).toContain('>0 units<');
  expect(picked).not.toContain('No units yet');

  const empty = sections(GROUPS, false, []);
  expect(names(empty)).toEqual(['North', 'South', 'Empty']);
  expect(empty.match(/>0 units</g)).toHaveLength(3);
  expect(empty).not.toContain('No units yet');
  expect(sections([], false, [])).toContain('No units yet');
  expect(sections(GROUPS, true, [])).toContain('No units yet');
});
