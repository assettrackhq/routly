import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { UnitCommand } from '@/api';
import { FlatHost } from '@/components/layout/ContentContext';
import { CommandHistory } from './history';

const command = (over: Partial<UnitCommand>): UnitCommand => ({
  id: 'c1',
  vehicleId: 'u1',
  name: 'reboot',
  properties: {},
  state: 'queued',
  attempts: 0,
  askedBy: 'Alex',
  template: { id: 't1', name: 'Restart' },
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
  ...over,
});
const ROWS = [
  command({ group: { id: 'g1', name: 'North depot' } }),
  command({ id: 'c2', state: 'answered', reply: 'Restarting' }),
  command({ id: 'c3', state: 'cancelled', error: 'queue full' }),
];

const draw = (
  commands: UnitCommand[] | null,
  over: { maySend?: boolean; waiting?: number } = {},
  pane = false,
) =>
  renderToStaticMarkup(
    <FlatHost.Provider value={pane}>
      <CommandHistory
        title="Commands"
        commands={commands}
        loading={false}
        waiting={over.waiting ?? 0}
        limit={10}
        maySend={over.maySend ?? true}
        mayRemove={() => over.maySend ?? true}
        onRemove={() => {}}
        busy={false}
        pager={null}
      />
    </FlatHost.Provider>,
  );

describe('CommandHistory', () => {
  it('calls the history empty only once it has loaded', () => {
    expect(draw([])).toContain('No commands yet');
    expect(draw(null)).not.toContain('No commands yet');
  });

  it('says the same of each command as a table and as a pane', () => {
    for (const pane of [false, true]) {
      const html = draw(ROWS, { waiting: 1 }, pane);
      for (const said of [
        '1 of 10 waiting',
        'Restart',
        'North depot',
        'Alex',
        'Restarting',
        'queue full',
      ])
        expect(html).toContain(said);
      expect(html.match(/aria-label="Remove — Restart/g)).toHaveLength(1);
    }
  });

  it('names what a template command carried under its name and in its Remove label', () => {
    const rows = [
      command({
        name: 'output.set',
        template: { id: 't2', name: 'Night mode' },
        properties: { index: 1, on: true },
      }),
      command({
        id: 'c2',
        name: 'output.set',
        template: { id: 't2', name: 'Night mode' },
        properties: { index: 2, on: true },
      }),
      command({ id: 'c3', template: { id: 't3', name: 'Plain' } }),
    ];
    for (const pane of [false, true]) {
      const html = draw(rows, {}, pane);
      expect(html).toContain(
        '<p class="text-label text-muted-foreground wrap-anywhere">Output 1 on</p>',
      );
      expect(html).toContain(
        '<p class="text-label text-muted-foreground wrap-anywhere">Output 2 on</p>',
      );
      expect(html.match(/aria-label="Remove — Night mode: Output 1 on, /g)).toHaveLength(1);
      expect(html.match(/aria-label="Remove — Night mode: Output 2 on, /g)).toHaveLength(1);
      expect(html.match(/text-label text-muted-foreground wrap-anywhere/g)).toHaveLength(2);
    }
  });

  it('warns of a full queue only whoever can send, and offers a reader no button', () => {
    expect(draw(ROWS, { waiting: 9 })).not.toContain('Queue full.');
    expect(draw(ROWS, { waiting: 10 })).toContain('Queue full.');
    const reader = draw(ROWS, { waiting: 10, maySend: false });
    expect(reader).not.toContain('Queue full.');
    expect(reader).not.toContain('<button');
  });
});
