// Real deleted-units screen composition with lightweight native controls; read, restore and
// paging run through the real hooks and transport against a scripted install.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrashItem } from '@/api/schema';
import DeletedUnitsScreen from '../../app/(app)/(more)/more/deleted-units';
import More from '../../app/(app)/(more)/more/index';

const probe = vi.hoisted(() => ({
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  refusals: [] as ReactNode[],
  appStates: new Set<(state: string) => void>(),
  focusEffects: new Map<() => undefined | (() => void), (() => void) | undefined>(),
  allowed: ['settings.write'] as string[],
  asked: [] as number[],
  restores: [] as string[],
  pages: {} as Record<number, TrashItem[]>,
  total: 0,
  trashFor: null as ((url: URL) => Response) | null,
  restoreFor: null as ((url: URL) => Response) | null,
  done: vi.fn(),
  refused: vi.fn(),
  lost: vi.fn(),
  push: vi.fn(),
}));

type Children = { children?: ReactNode };

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, change: (state: string) => void) => {
      probe.appStates.add(change);
      return { remove: () => probe.appStates.delete(change) };
    },
  },
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => {
    useEffect(() => {
      const cleanup = effect();
      probe.focusEffects.set(effect, cleanup ?? undefined);
      return () => {
        cleanup?.();
        probe.focusEffects.delete(effect);
      };
    }, [effect]);
  },
  router: {
    push: probe.push,
    replace: probe.push,
    dismissTo: probe.push,
  },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'viewer', actions: probe.allowed, allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('@/lib/feel', () => ({
  feel: { done: probe.done, refused: probe.refused, select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/lib/format', () => ({
  dateTime: (iso: string) => `dt ${iso}`,
}));
vi.mock('@/ui', () => ({
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Empty: ({ children }: Children) => <div>{children}</div>,
  Busy: ({ label }: { label?: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => <div>{children}</div>,
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <div>
        <span>{props.title}</span>
        <span>{props.subtitle}</span>
        <span>{props.value}</span>
        {props.trailing}
      </div>
    );
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
}));

const item = (
  overrides: Partial<TrashItem> & Pick<TrashItem, 'id' | 'kind' | 'label'>,
): TrashItem => ({
  recordId: 'fixture-1',
  deletedBy: 'fixture-user',
  deletedByName: 'Evidence Owner',
  deletedAt: '2026-12-24T08:00:00.000Z',
  purgeAfter: '2027-01-23T08:00:00.000Z',
  ...overrides,
});
const unitRow = item({ id: 'trash-unit-1', kind: 'vehicle', label: 'Evidence vehicle 1' });
const groupRow = item({
  id: 'trash-group-1',
  kind: 'unit_group',
  label: 'Northern fleet',
  recordId: 'g1',
});

const fetched = vi.fn<typeof fetch>();
const markup = (widget: ReactTestRenderer) => JSON.stringify(widget.toJSON());
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function until(check: () => boolean) {
  for (let turn = 0; turn < 50; turn += 1) {
    await settle();
    if (check()) return;
  }
  expect(check()).toBe(true);
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<DeletedUnitsScreen />);
  });
  await settle();
  return widget;
}

async function pressRestore() {
  const control = button('Restore');
  expect(control).toBeDefined();
  await act(async () => {
    control?.onPress?.();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.refusals.length = 0;
  probe.appStates.clear();
  probe.focusEffects.clear();
  probe.allowed = ['settings.write'];
  probe.asked.length = 0;
  probe.restores.length = 0;
  probe.pages = {};
  probe.total = 0;
  probe.trashFor = null;
  probe.restoreFor = null;
  vi.clearAllMocks();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url.pathname === '/v1/trash') {
      const page = Number(url.searchParams.get('page'));
      const pageSize = Number(url.searchParams.get('pageSize'));
      probe.asked.push(page);
      const scripted = probe.trashFor?.(url);
      if (scripted) return scripted;
      return Response.json({
        items: probe.pages[page] ?? [],
        total: probe.total,
        page,
        pageSize,
      });
    }
    const restore = /^\/v1\/trash\/([^/]+)\/restore$/.exec(url.pathname);
    if (method === 'POST' && restore) {
      const id = decodeURIComponent(restore[1] ?? '');
      probe.restores.push(id);
      const scripted = probe.restoreFor?.(url);
      if (scripted) return scripted;
      const held = Object.values(probe.pages)
        .flat()
        .find((one) => one.id === id);
      return Response.json(held ?? {});
    }
    throw new Error(`Unexpected test request: ${method} ${String(input)}`);
  });
});

describe('deleted units', () => {
  it('pages past a first answer without units and shows each unit with who deleted it and its purge', async () => {
    probe.pages = { 1: [groupRow], 2: [unitRow] };
    probe.total = 2;
    const widget = await mount();
    await until(() => markup(widget).includes('Evidence vehicle 1'));
    expect(probe.asked).toEqual([1, 2]);
    const text = markup(widget);
    expect(text).not.toContain('Northern fleet');
    expect(text).toContain('Deleted by Evidence Owner');
    expect(text).toContain('dt 2026-12-24T08:00:00.000Z');
    expect(text).toContain('Purge after dt 2027-01-23T08:00:00.000Z');
    expect(button('Restore')).toBeDefined();
    await act(async () => widget.unmount());
  });

  it('restores with the trash row id and removes the row from the list', async () => {
    probe.pages = { 1: [unitRow] };
    probe.total = 1;
    const widget = await mount();
    await until(() => markup(widget).includes('Evidence vehicle 1'));
    await pressRestore();
    await until(() => probe.restores.length === 1);
    expect(probe.restores).toEqual(['trash-unit-1']);
    expect(probe.asked).toEqual([1]);
    await until(() => !markup(widget).includes('Evidence vehicle 1'));
    expect(probe.done).toHaveBeenCalledOnce();
    expect(probe.refused).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('removes a row the trash no longer keeps and explains why', async () => {
    probe.pages = { 1: [unitRow] };
    probe.total = 1;
    probe.restoreFor = () => Response.json({ error: 'no such item' }, { status: 404 });
    const widget = await mount();
    await until(() => markup(widget).includes('Evidence vehicle 1'));
    await pressRestore();
    await until(() => probe.refusals.some((one) => String(one).includes('no longer in the trash')));
    const text = markup(widget);
    expect(text).not.toContain('Deleted by Evidence Owner');
    expect(text).toContain('No deleted units.');
    expect(text).toContain('Evidence vehicle 1 is no longer in the trash.');
    expect(text).toContain('It was restored already, or its retention ended.');
    expect(probe.refused).toHaveBeenCalledOnce();
    expect(probe.done).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('keeps the row and shows the server reason when the role may not restore it', async () => {
    probe.pages = { 1: [unitRow] };
    probe.total = 1;
    probe.restoreFor = () =>
      Response.json({ error: 'not allowed: settings.write' }, { status: 403 });
    const widget = await mount();
    await until(() => markup(widget).includes('Evidence vehicle 1'));
    await pressRestore();
    await until(() => probe.refusals.some((one) => String(one).includes('Not allowed')));
    const text = markup(widget);
    expect(text).toContain('Evidence vehicle 1');
    expect(text).toContain('Not allowed: settings.write');
    expect(probe.done).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('keeps the row and shows the reason when another record now holds its place', async () => {
    probe.pages = { 1: [unitRow] };
    probe.total = 1;
    probe.restoreFor = () =>
      Response.json(
        { error: 'something now holds its place', conflict: 'vehicle_ident_key' },
        { status: 409 },
      );
    const widget = await mount();
    await until(() => markup(widget).includes('Evidence vehicle 1'));
    await pressRestore();
    await until(() => probe.refusals.some((one) => String(one).includes('Something now')));
    const text = markup(widget);
    expect(text).toContain('Evidence vehicle 1');
    expect(text).toContain('Something now holds its place');
    expect(probe.done).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('says when nothing is deleted without asking for another page', async () => {
    probe.pages = {};
    probe.total = 0;
    const widget = await mount();
    await until(() => markup(widget).includes('No deleted units.'));
    expect(probe.asked).toEqual([1]);
    await act(async () => widget.unmount());
  });

  it('shows no deleted units when every listed row belongs to another kind', async () => {
    probe.pages = { 1: [groupRow] };
    probe.total = 1;
    const widget = await mount();
    await until(() => markup(widget).includes('No deleted units.'));
    expect(probe.asked).toEqual([1]);
    expect(markup(widget)).not.toContain('Northern fleet');
    await act(async () => widget.unmount());
  });

  it('explains a direct link without settings.write and asks the trash nothing', async () => {
    probe.allowed = [];
    const widget = await mount();
    await until(() =>
      markup(widget).includes(
        'This screen needs settings.write, which your viewer role does not allow.',
      ),
    );
    expect(probe.asked).toEqual([]);
    expect(probe.restores).toEqual([]);
    await act(async () => widget.unmount());
  });

  it('offers Deleted units in More only when settings.write is allowed', () => {
    probe.allowed = ['settings.write'];
    probe.rows.length = 0;
    renderToStaticMarkup(<More />);
    const entry = probe.rows.find((row) => row.title === 'Deleted units');
    expect(entry?.subtitle).toBe('Restore units removed from the fleet');
    expect(entry?.icon).toBe('trash');
    entry?.onPress?.();
    expect(probe.push).toHaveBeenCalledWith({ pathname: '/more/deleted-units' });
    probe.allowed = [];
    probe.rows.length = 0;
    renderToStaticMarkup(<More />);
    expect(probe.rows.some((row) => row.title === 'Deleted units')).toBe(false);
  });
});
