import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/unit.fixture';
import { WallEditor } from './WallEditor';
import { WallList } from './WallList';

const unit = {
  ...fixtureUnit(1),
  id: 'unit-1',
  name: 'Van One',
  channels: [
    { name: 'Road', on: true },
    { name: 'Cabin', on: true },
  ],
};
const wall = {
  id: 'wall-1',
  name: 'Yard watch',
  updatedAt: '2026-12-25T06:00:00.000Z',
  tiles: [{ id: 'tile-1', vehicleId: 'unit-1', channel: 1, span: 2 as const }],
};
const probe = vi.hoisted(() => ({
  walls: [] as unknown[],
  units: [] as unknown[],
  posts: [] as unknown[],
  deletes: [] as unknown[],
  confirmations: [] as Array<(at: number | null) => void | Promise<void>>,
  holdSave: null as Promise<unknown> | null,
  replace: vi.fn(),
  back: vi.fn(),
}));

vi.mock('expo-router', () => ({ router: { replace: probe.replace, back: probe.back } }));
vi.mock('@/lib/feel', () => ({ feel: { done: vi.fn(), refused: vi.fn(), select: vi.fn() } }));
vi.mock('@/api/hooks', () => ({
  useLoad: () => ({
    data: { layouts: [...probe.walls] },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
  usePoll: (path: string) => ({
    data: path === '/v1/live/layouts' ? { layouts: probe.walls } : { vehicles: probe.units },
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
  useSend: (method: string, path: string) => ({
    busy: false,
    error: null,
    send: async (options: { params?: { id: string }; body?: unknown }) => {
      if (method === 'delete') {
        probe.deletes.push({ path, ...options });
        return { ok: true };
      }
      probe.posts.push({ path, ...options });
      if (probe.holdSave) return await probe.holdSave;
      return { ...wall, id: 'wall-new' };
    },
  }),
}));
vi.mock('@/theme', () => ({ GUTTER: 16, SPACE: { sm: 8 } }));
vi.mock('react-native', () => ({
  ScrollView: 'scroll',
  View: 'view',
  useWindowDimensions: () => ({ width: 390 }),
}));
vi.mock('@/ui', () => ({
  ask: (_title: string, _picks: unknown, choose: (at: number | null) => void | Promise<void>) =>
    probe.confirmations.push(choose),
  Busy: () => createElement('text', null, 'busy'),
  Button: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => createElement('button', { type: 'button', label, onPress, disabled }, label),
  Empty: ({ children }: { children: ReactNode }) => createElement('empty', null, children),
  Field: (props: { label: string; onChangeText: (text: string) => void }) =>
    createElement('input', props),
  Group: ({ children, title, note }: { children: ReactNode; title?: string; note?: string }) =>
    createElement('group', { title, note }, children, note),
  Icon: () => null,
  Inset: ({ children }: { children: ReactNode }) => createElement('group', null, children),
  ListRow: (props: {
    title: string;
    subtitle?: string;
    onPress?: () => void;
    trailing?: ReactNode;
  }) =>
    createElement(
      'row',
      { title: props.title, subtitle: props.subtitle, onPress: props.onPress },
      props.title,
      props.subtitle,
      props.trailing,
    ),
  Page: ({ children }: { children: ReactNode }) => createElement('page', null, children),
  Refusal: ({ children }: { children: ReactNode }) => createElement('text', null, children),
  Row: ({ children }: { children: ReactNode }) => createElement('view', null, children),
  Tap: ({ children }: { children: ReactNode }) => createElement('tap', null, children),
  Txt: ({ children }: { children: ReactNode }) => createElement('text', null, children),
}));

const screens: ReactTestRenderer[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  probe.walls = [];
  probe.units = [unit];
  probe.posts = [];
  probe.deletes = [];
  probe.confirmations = [];
  probe.holdSave = null;
});
afterEach(async () => {
  while (screens.length) {
    const screen = screens.pop();
    await act(async () => screen?.unmount());
  }
});
async function mount(element: React.ReactElement) {
  let screen!: ReactTestRenderer;
  await act(async () => {
    screen = create(element);
  });
  screens.push(screen);
  return screen;
}
const press = async (screen: ReactTestRenderer, label: string) => {
  const button = screen.root.findAllByType('button').find((one) => one.props.label === label);
  expect(button, label).toBeDefined();
  await act(async () => button?.props.onPress());
};

describe('saved wall reads and writes', () => {
  it('lists empty and saved walls and deletes only after confirmation', async () => {
    const empty = await mount(<WallList />);
    expect(JSON.stringify(empty.toJSON())).toContain('No live walls yet');
    await act(async () => empty.unmount());
    probe.walls = [wall];
    const screen = await mount(<WallList />);
    expect(JSON.stringify(screen.toJSON())).toContain('Yard watch');
    expect(probe.deletes).toEqual([]);
    await press(screen, 'Delete');
    await act(async () => probe.confirmations[0]?.(null));
    expect(probe.deletes).toEqual([]);
    await act(async () => probe.confirmations[0]?.(0));
    expect(probe.deletes).toEqual([{ path: '/v1/live/layouts/{id}', params: { id: 'wall-1' } }]);
  });

  it('adds, reorders, changes width, removes and posts exact new-layout tiles', async () => {
    const screen = await mount(<WallEditor />);
    expect(
      screen.root.findAllByType('button').find((one) => one.props.label === 'Save live wall')?.props
        .disabled,
    ).toBe(true);
    expect(probe.posts).toEqual([]);
    const rows = () => screen.root.findAll((one) => String(one.type) === 'row');
    const add = async (title: string) => {
      const row = rows().find((one) => one.props.title === title);
      await act(async () => row?.props.onPress());
    };
    await add('Van One, channel 1, Road');
    await add('Van One, channel 2, Cabin');
    expect(JSON.stringify(screen.toJSON())).toContain('position 2');
    await press(screen, 'Move Van One, channel 2, Cabin up');
    await press(screen, 'Make Van One, channel 2, Cabin wide');
    await press(screen, 'Remove Van One, channel 1, Road');
    await press(screen, 'Save live wall');
    expect(probe.posts).toEqual([
      {
        path: '/v1/live/layouts',
        body: {
          name: 'Layout',
          tiles: [{ vehicleId: 'unit-1', channel: 2, span: 2 }],
        },
      },
    ]);
    expect(probe.replace).toHaveBeenCalledWith({
      pathname: '/wall/[id]',
      params: { id: 'wall-new' },
    });
  });

  it('explains and posts a changed saved wall as a new save without tile ids', async () => {
    probe.walls = [wall];
    const screen = await mount(<WallEditor from="wall-1" />);
    const text = JSON.stringify(screen.toJSON());
    expect(text).toContain('new wall and leaves the original unchanged');
    await press(screen, 'Save as a new wall');
    expect(probe.posts[0]).toMatchObject({
      body: { name: 'Yard watch copy', tiles: [{ vehicleId: 'unit-1', channel: 1, span: 2 }] },
    });
    expect(JSON.stringify(probe.posts[0])).not.toContain('tile-1');
  });

  it('chooses an unused repeated-copy name', async () => {
    probe.walls = [wall, { ...wall, id: 'copy-1', name: 'Yard watch copy' }];
    const screen = await mount(<WallEditor from="wall-1" />);
    expect(screen.root.findByType('input').props.value).toBe('Yard watch copy 2');
    await press(screen, 'Save as a new wall');
    expect(probe.posts[0]).toMatchObject({ body: { name: 'Yard watch copy 2' } });
  });

  it('rejects a name already owned rather than silently replacing that wall', async () => {
    probe.walls = [wall];
    const screen = await mount(<WallEditor />);
    const row = screen.root
      .findAll((one) => String(one.type) === 'row')
      .find((one) => one.props.title === 'Van One, channel 1, Road');
    await act(async () => row?.props.onPress());
    await act(async () => screen.root.findByType('input').props.onChangeText('Yard watch'));
    await press(screen, 'Save live wall');
    expect(probe.posts).toEqual([]);
    expect(JSON.stringify(screen.toJSON())).toContain('already exists');
  });

  it('keeps unsaved edits when a fresh response object arrives for the same source', async () => {
    probe.walls = [wall];
    const screen = await mount(<WallEditor from="wall-1" />);
    await act(async () => screen.root.findByType('input').props.onChangeText('Unsaved name'));
    await act(async () => screen.update(<WallEditor from="wall-1" />));
    expect(screen.root.findByType('input').props.value).toBe('Unsaved name');
  });

  it('accepts a late save without navigating after the editor has closed', async () => {
    const saved = Promise.withResolvers<unknown>();
    probe.holdSave = saved.promise;
    const screen = await mount(<WallEditor />);
    const row = screen.root
      .findAll((one) => String(one.type) === 'row')
      .find((one) => one.props.title === 'Van One, channel 1, Road');
    await act(async () => row?.props.onPress());
    const save = screen.root
      .findAllByType('button')
      .find((one) => one.props.label === 'Save live wall');
    await act(async () => {
      save?.props.onPress();
      await Promise.resolve();
    });
    expect(probe.posts).toHaveLength(1);
    screens.splice(screens.indexOf(screen), 1);
    await act(async () => screen.unmount());
    saved.resolve({ ...wall, id: 'late-save' });
    await act(async () => {});
    expect(probe.replace).not.toHaveBeenCalled();
  });
});
