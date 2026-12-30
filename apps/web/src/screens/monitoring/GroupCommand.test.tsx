import type { CommandTemplate, GroupCommandTemplates } from '@routly/contract';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Me } from '@/api';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const get = vi.hoisted(() => vi.fn());
vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  api: { ...(await original<typeof import('@/api')>()).api, get },
}));
vi.mock('@/components/ui/menu', () => ({
  MoreMenu: ({
    items,
    label,
    trigger,
    empty,
    onOpenChange,
  }: {
    items: {
      key?: string;
      label: string;
      detail?: string;
      value?: string;
      onSelect: () => void;
    }[];
    label: string;
    trigger: React.ReactNode;
    empty?: React.ReactNode;
    onOpenChange?: (open: boolean) => void;
  }) => (
    <div data-menu={label}>
      {trigger}
      <button type="button" aria-label="open menu" onClick={() => onOpenChange?.(true)} />
      {items.map((item) => (
        <button key={item.key ?? item.label} type="button" onClick={item.onSelect}>
          {item.label}
          {item.detail ? <span>{item.detail}</span> : null}
          {item.value ? ` ${item.value}` : null}
        </button>
      ))}
      <div data-empty>{empty}</div>
    </div>
  ),
}));

import { GroupCommand, type GroupCommandPick } from './GroupCommand';

const template = (id: string, name: string): CommandTemplate => ({
  id,
  name,
  command: 'reboot',
  protocol: 'teltonika',
  profiles: ['FMB tracker'],
  properties: {},
  revision: 1,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  updatedAt: '2026-12-25T05:19:45.561Z',
});
const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');

function render(me: Me | null, onPick: (pick: GroupCommandPick) => void = () => {}) {
  let root!: ReactTestRenderer;
  act(() => {
    root = create(<GroupCommand groupId="g1" groupName="North depot" me={me} onPick={onPick} />);
  });
  return root;
}
async function openMenu(root: ReactTestRenderer) {
  await act(async () => {
    root.root.findByProps({ 'aria-label': 'open menu' }).props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => get.mockReset());

it('loads the templates when the menu opens and lists those that fit some of the group', async () => {
  get.mockResolvedValueOnce({
    templates: [
      { ...template('one', 'Restart'), selection: 'preview', canTake: 1 },
      { ...template('all', 'Read settings'), selection: 'preview', canTake: 3 },
    ],
    units: 3,
  } satisfies GroupCommandTemplates);
  const picked: GroupCommandPick[] = [];
  const root = render({ role: 'owner' } as Me, (pick) => picked.push(pick));
  expect(get).not.toHaveBeenCalled();
  expect(
    root.root.findByProps({ 'aria-label': 'Send a command to the whole group North depot' }),
  ).toBeTruthy();
  await openMenu(root);
  expect(get).toHaveBeenCalledWith('/unit-groups/g1/command-templates?byName=1');
  expect(text(root.root)).toContain('Restart 1 of 3');
  expect(text(root.root)).toContain('Read settings');
  expect(text(root.root)).not.toContain('Read settings 3 of 3');
  const pick = root.root.findAllByType('button').find((one) => text(one) === 'Restart 1 of 3')!;
  act(() => pick.props.onClick());
  expect(picked).toHaveLength(1);
  expect(picked[0]).toMatchObject({
    group: { id: 'g1', name: 'North depot' },
    template: { id: 'one', name: 'Restart' },
  });
  expect(typeof picked[0]?.onStale).toBe('function');
  act(() => root.unmount());
});

it('shows a custom command raw text under its friendly name in the menu', async () => {
  const raw = {
    ...template('raw', 'Check status'),
    command: 'custom' as const,
    properties: { text: 'AT+STATUS' },
  };
  get.mockResolvedValueOnce({
    templates: [{ ...raw, selection: 'preview', canTake: 3 }],
    units: 3,
  } satisfies GroupCommandTemplates);
  const root = render({ role: 'owner' } as Me);
  await openMenu(root);
  const row = root.root
    .findAllByType('button')
    .find((one) => text(one) === 'Check statusAT+STATUS');
  expect(row).toBeTruthy();
  act(() => root.unmount());
});

it('reads the menu again after a 409', async () => {
  get.mockResolvedValueOnce({
    templates: [{ ...template('one', 'Restart'), selection: 'preview', canTake: 1 }],
    units: 3,
  });
  const picked: GroupCommandPick[] = [];
  const root = render({ role: 'owner' } as Me, (pick) => picked.push(pick));
  await openMenu(root);
  const pick = root.root.findAllByType('button').find((one) => text(one) === 'Restart 1 of 3')!;
  act(() => pick.props.onClick());
  get.mockResolvedValueOnce({
    templates: [{ ...template('two', 'Edited restart'), selection: 'preview', canTake: 1 }],
    units: 3,
  });
  await act(async () => {
    picked[0]!.onStale?.();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(get).toHaveBeenCalledTimes(2);
  expect(text(root.root)).toContain('Edited restart');
  act(() => root.unmount());
});

it('shows the button whenever the person may send, and says in the menu when no template fits', async () => {
  get.mockResolvedValueOnce({ templates: [], units: 3 });
  const viewer = render({ role: 'viewer' } as Me);
  expect(text(viewer.root)).toBe('');
  expect(get).not.toHaveBeenCalled();
  act(() => viewer.unmount());

  const none = render({ role: 'operator' } as Me);
  expect(
    none.root.findByProps({ 'aria-label': 'Send a command to the whole group North depot' }),
  ).toBeTruthy();
  await openMenu(none);
  expect(text(none.root)).toContain('No saved command fits this group.');
  act(() => none.unmount());
});
