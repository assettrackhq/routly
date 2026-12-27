import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { Me } from '@/api';
import { unit } from '@/mock/fixtures/units';

vi.mock('./GroupCommand', () => ({
  GroupCommand: ({ groupId }: { groupId: string }) => (
    <button type="button" aria-label="group command" data-group={groupId} />
  ),
}));

import { SectionHead } from './SectionHead';
import type { Section } from './sections';

const member = unit('v1', 'Van 1', 'AB 1', 'moving', {});

const head = (section: Section) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <SectionHead
        section={section}
        open
        disabled={false}
        me={{ role: 'owner' } as Me}
        onToggle={() => {}}
      />
    </MemoryRouter>,
  );

it('puts the arrow, name, count, open tasks and lightning in that order and cuts only the name', () => {
  const html = head({
    id: 'g1',
    groupId: 'g1',
    name: 'North depot',
    units: [member, member],
    tasks: 4,
  });
  const arrow = html.indexOf('<svg');
  const name = html.indexOf('>North depot<');
  const count = html.indexOf('>2<');
  const tasks = html.indexOf('aria-label="4 open tasks"');
  const command = html.indexOf('aria-label="group command"');
  expect(arrow).toBeGreaterThanOrEqual(0);
  expect(arrow).toBeLessThan(name);
  expect(name).toBeLessThan(count);
  expect(count).toBeLessThan(tasks);
  expect(tasks).toBeLessThan(command);
  expect(html.match(/truncate/g)).toHaveLength(1);
  expect(html).toContain('href="/events?groups=g1"');
  expect(html).toMatch(/<a[^>]*aria-label="4 open tasks"/);
  expect(html).toContain('pointer-coarse:min-h-11');
  expect(html).toContain('pointer-coarse:min-w-11');
});

it('has no lightning button on the section of units in no group', () => {
  const html = head({
    id: 'none',
    groupId: null,
    name: 'No group',
    units: [member],
    tasks: 0,
  });
  expect(html).toContain('No group');
  expect(html).not.toContain('group command');
});

it('keeps the task count a plain image for units in no group', () => {
  const html = head({
    id: 'none',
    groupId: null,
    name: 'No group',
    units: [member],
    tasks: 3,
  });
  expect(html).toContain('role="img" aria-label="3 open tasks"');
  expect(html).not.toContain('/events?groups=');
});
