import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestPath } from '@/api/fixtures';
import { navigationReads, screenReads } from '@/api/navigation.fixture';
import type { UnitGroup, Zone, ZoneGroup } from '@/api/schema';
import { ThemeProvider } from '@/theme';
import ZoneScreen from '../../app/(app)/(more)/more/zone/[id]';
import NewZone from '../../app/(app)/(more)/more/zone/new';
import ZoneGroupScreen from '../../app/(app)/(more)/more/zone-group/[id]';
import NewZoneGroupScreen from '../../app/(app)/(more)/more/zone-group/new';
import ZonesScreen from '../../app/(app)/(more)/more/zones';
import type { ZoneDraft } from './draft';
import { NewZone as NewZoneEditor } from './NewZone';

const probe = vi.hoisted(() => ({
  fields: [] as Array<{
    label?: string;
    accessibilityLabel?: string;
    value: string;
    onChangeText: (value: string) => void;
  }>,
  rows: [] as Array<{ title?: string; value?: string; onPress?: () => void }>,
  buttons: [] as Array<{ label: string; onPress?: () => void; disabled?: boolean }>,
  segments: [] as Array<{ chosen: string; onChoose: (value: string) => void }>,
  drafts: [] as ZoneDraft[],
  onDraft: undefined as ((draft: ZoneDraft) => void) | undefined,
  load: vi.fn(),
  poll: vi.fn(),
  send: vi.fn(),
  ask: vi.fn(),
  discard: 0,
  dirty: false,
  canWrite: true,
  errors: {} as Record<string, string>,
  id: 'fixture-port',
  created: undefined as string | undefined,
}));

const fixture = <T,>(path: string): T => {
  const found = [...navigationReads, ...screenReads].find((route) => requestPath(route) === path);
  if (!found) throw new Error(`Missing fixture ${path}`);
  return found.answer as T;
};
const zones = fixture<{ zones: Zone[] }>('/v1/zones').zones;
const port = zones.find((zone) => zone.id === 'fixture-port') as Zone;
const yard = zones.find((zone) => zone.id === 'fixture-yard') as Zone;
const unitGroups = fixture<{ groups: UnitGroup[] }>('/v1/unit-groups').groups;
const zoneGroups = fixture<{ groups: ZoneGroup[] }>('/v1/zone-groups').groups;
const reading = (data: unknown = null, path?: string) => ({
  data,
  error: path ? (probe.errors[path] ?? null) : null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
});
type Children = { children?: ReactNode };
function box({ children }: Children) {
  return <div>{children}</div>;
}

vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
  usePoll: (...args: unknown[]) => probe.poll(...args),
  useWatching: () => true,
  useSend: (method: string, path: string) => ({
    send: (options: unknown) => probe.send(method, path, options),
    busy: false,
    error: probe.errors[`${method}:${path}`] ?? null,
  }),
}));
vi.mock('@/api/access', () => ({
  useAccess: () => ({ reload: vi.fn() }),
  accessDecision: () =>
    probe.canWrite
      ? { state: 'ready', message: null }
      : { state: 'denied', message: 'This screen needs zones.write.' },
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    measurement: { distance: 'km', speed: 'kmh', volume: 'l', temperature: 'c' },
  }),
}));
vi.mock('@/map', () => ({
  PROVEN_GESTURE_PLATFORMS: new Set<string>(),
  ZoneMap: box,
  ZoneDraftMap: (props: { draft: ZoneDraft; onChange: (draft: ZoneDraft) => void }) => {
    probe.drafts.push(props.draft);
    probe.onDraft = props.onChange;
    return <div />;
  },
}));
vi.mock('@/navigation/back', () => ({ useBack: () => vi.fn() }));
vi.mock('@/navigation/RecordMissing', () => ({ RecordMissing: box }));
vi.mock('@/flows/go', () => ({ go: vi.fn() }));
vi.mock('@/navigation/unsaved', () => ({
  useUnsavedChanges: (dirty: boolean) => {
    probe.dirty = dirty;
    return (then: () => void, options?: { discard?: boolean }) => {
      if (options?.discard) probe.discard += 1;
      if (options?.discard || !dirty) return then();
      probe.ask(
        'Discard unsaved changes?',
        [{ label: 'Discard', destructive: true }],
        (at: number | null) => {
          if (at === 0) then();
        },
        'Your changes have not been saved.',
      );
    };
  },
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: probe.id, created: probe.created }),
  useCanGoBack: () => false,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
}));
vi.mock('@/lib/feel', () => ({
  feel: { done: vi.fn(), refused: vi.fn(), select: vi.fn(), tap: vi.fn() },
}));
vi.mock('react-native', () => ({
  View: box,
  Platform: { OS: 'ios' },
  StyleSheet: { hairlineWidth: 0.5 },
  useColorScheme: () => 'light',
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('@/ui', () => ({
  Page: (props: Children) => {
    probe.fields.length = 0;
    probe.rows.length = 0;
    probe.buttons.length = 0;
    probe.segments.length = 0;
    return box(props);
  },
  Group: box,
  Inset: box,
  Row: box,
  Card: box,
  Refusal: box,
  Empty: box,
  Missing: box,
  RecordMissing: box,
  Busy: box,
  Txt: box,
  ListRow: (props: (typeof probe.rows)[number]) => {
    probe.rows.push(props);
    return <div>{props.title}</div>;
  },
  Button: (props: (typeof probe.buttons)[number]) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  RowField: (props: (typeof probe.fields)[number]) => {
    probe.fields.push(props);
    return <input readOnly value={props.value} />;
  },
  Field: (props: (typeof probe.fields)[number]) => {
    probe.fields.push(props);
    return <input readOnly value={props.value} />;
  },
  Segments: (props: (typeof probe.segments)[number]) => {
    probe.segments.push(props);
    return <div />;
  },
  Search: box,
  Chips: box,
  ask: (...args: unknown[]) => probe.ask(...args),
}));

async function mount(child: ReactNode): Promise<ReactTestRenderer> {
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<ThemeProvider>{child}</ThemeProvider>);
  });
  if (!widget) throw new Error('Screen did not mount');
  return widget;
}
function button(label: string) {
  const found = probe.buttons.findLast((entry) => entry.label === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}
function field(label: string) {
  const found = probe.fields.findLast(
    (entry) => entry.label === label || entry.accessibilityLabel === label,
  );
  if (!found) throw new Error(`Missing field ${label}`);
  return found;
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.fields.length = 0;
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.segments.length = 0;
  probe.drafts.length = 0;
  probe.onDraft = undefined;
  probe.discard = 0;
  probe.dirty = false;
  probe.created = undefined;
  probe.id = 'fixture-port';
  probe.canWrite = true;
  probe.errors = {};
  vi.clearAllMocks();
  probe.send.mockResolvedValue(port);
  probe.load.mockImplementation((path: string) => {
    if (path === '/v1/unit-groups') return reading({ groups: unitGroups });
    if (path === '/v1/zone-groups') return reading({ groups: zoneGroups });
    if (path === '/v1/zones') return reading({ zones });
    return reading();
  });
  probe.poll.mockImplementation((path: string, options?: { params?: { id?: string } }) => {
    if (path === '/v1/zones/{id}') {
      const id = options?.params?.id ?? probe.id;
      return reading(
        zones.find((zone) => zone.id === id),
        '/v1/zones/{id}',
      );
    }
    if (path === '/v1/unit-groups') return reading({ groups: unitGroups });
    if (path === '/v1/zone-groups') return reading({ groups: zoneGroups });
    if (path === '/v1/zones/{id}/visits') {
      return reading({ visits: [], total: 0, page: 1, pageSize: 25 });
    }
    return reading();
  });
});

describe('native zone authoring', () => {
  it('creates a valid line with every body field and both membership kinds', async () => {
    const pending = deferred<Zone>();
    probe.send.mockReturnValue(pending.promise);
    const widget = await mount(<NewZone />);
    await act(async () => field('Name').onChangeText(' Quay approach '));
    await act(async () => probe.segments[0]?.onChoose('line'));
    await act(async () => field('Typed coordinates').onChangeText('57.7, 12\n57.8, 12.1'));
    await act(async () => field('Width (m)').onChangeText('24'));
    await act(async () => field('Colour #rrggbb').onChangeText('#A1b2C3'));
    await act(async () => field('Description').onChangeText(' Approach road '));
    await act(async () => probe.rows.find((row) => row.title === 'Vans')?.onPress?.());
    await act(async () => probe.rows.find((row) => row.title === 'Deliveries')?.onPress?.());
    const create = button('Create zone');
    await act(async () => {
      create.onPress?.();
      create.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledTimes(1);
    expect(probe.send).toHaveBeenCalledWith('post', '/v1/zones', {
      body: {
        name: 'Quay approach',
        shape: {
          kind: 'line',
          points: [
            { lat: 57.7, lon: 12 },
            { lat: 57.8, lon: 12.1 },
          ],
          widthM: 24,
        },
        colour: '#A1b2C3',
        description: 'Approach road',
        unitGroups: ['fixture-ug-vans'],
        zoneGroups: ['fixture-zg-deliveries'],
      },
    });
    const accepted = {
      ...yard,
      name: 'Quay approach',
      unitsInside: 9,
      updatedAt: '2026-12-26T23:20:00.000Z',
    };
    await act(async () => pending.resolve(accepted));
    expect(JSON.stringify(widget.toJSON())).toContain('Visits are being recomputed');
    expect(button('Save zone').disabled).toBe(true);
    await act(async () => button('Save zone').onPress?.());
    expect(probe.send).toHaveBeenCalledTimes(1);
    await act(async () => widget.unmount());

    probe.id = accepted.id;
    probe.created = accepted.updatedAt;
    const poll = probe.poll.getMockImplementation();
    probe.poll.mockImplementation((path: string, options: unknown) =>
      path === '/v1/zones/{id}' ? reading(accepted) : poll?.(path, options),
    );
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/more/zone/[id]',
      params: { id: accepted.id, created: accepted.updatedAt },
    });
    const destination = await mount(<ZoneScreen />);
    const rendered = JSON.stringify(destination.toJSON());
    expect(rendered).toContain('Visits are being recomputed');
    expect(rendered).not.toContain('Create zone');
    expect(field('Inside now').value).toBe('9');
    expect(field('Updated').value).toBe(accepted.updatedAt);
    await act(async () => destination.unmount());
  });

  it('replaces a polygon without dropping its parts, holes or memberships', async () => {
    const widget = await mount(<ZoneScreen />);
    await act(async () => button('Edit zone').onPress?.());
    await act(async () => field('Name').onChangeText(' Port north '));
    await act(async () => button('Save zone').onPress?.());
    expect(probe.send).toHaveBeenCalledWith('put', '/v1/zones/{id}', {
      params: { id: port.id },
      body: {
        name: 'Port north',
        shape: port.shape,
        colour: port.colour,
        description: port.description,
        unitGroups: port.unitGroups,
        zoneGroups: port.zoneGroups,
      },
    });
    expect(JSON.stringify(widget.toJSON())).toContain('Visits are being recomputed');
    await act(async () => widget.unmount());
  });

  it('shows only typed coordinates without native platform gesture evidence', async () => {
    const widget = await mount(<NewZone />);
    expect(probe.drafts).toHaveLength(0);
    expect(probe.onDraft).toBeUndefined();
    const text = JSON.stringify(widget.toJSON());
    expect(text).toContain('Type latitude, longitude coordinates below');
    expect(text).not.toContain('Tap the map');
    await act(async () => field('Typed coordinates').onChangeText('57.71, 12.01'));
    expect(probe.dirty).toBe(true);
    await act(async () => widget.unmount());
  });

  it('keeps validation and server errors visible without sending an invalid shape', async () => {
    const widget = await mount(<NewZone />);
    await act(async () => field('Name').onChangeText('Depot'));
    await act(async () => field('Typed coordinates').onChangeText('91, 12'));
    expect(button('Create zone').disabled).toBe(true);
    expect(JSON.stringify(widget.toJSON())).toContain('Latitude must be between -90 and 90');
    expect(probe.send).not.toHaveBeenCalled();
    await act(async () => field('Typed coordinates').onChangeText('57.71, 12.01'));
    probe.errors['post:/v1/zones'] = 'The polygon edges cross.';
    probe.send.mockResolvedValue(null);
    await act(async () => button('Create zone').onPress?.());
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <NewZone />
        </ThemeProvider>,
      ),
    );
    expect(JSON.stringify(widget.toJSON())).toContain('The polygon edges cross.');
    expect(field('Typed coordinates').value).toBe('57.71, 12.01');
    expect(field('Name').value).toBe('Depot');
    expect(probe.dirty).toBe(true);
    expect(button('Create zone').disabled).toBe(false);
    await act(async () => widget.unmount());
  });

  it('never exposes writing without zones.write, and confirms destructive actions', async () => {
    probe.canWrite = false;
    const readonly = await mount(<ZonesScreen />);
    expect(probe.buttons.some((entry) => entry.label === 'New zone')).toBe(false);
    expect(probe.buttons.some((entry) => entry.label === 'New zone group')).toBe(false);
    await act(async () => readonly.unmount());

    probe.id = 'fixture-port';
    const detail = await mount(<ZoneScreen />);
    expect(probe.buttons.some((entry) => /Edit zone|Delete zone/.test(entry.label))).toBe(false);
    await act(async () => detail.unmount());

    probe.canWrite = true;
    const deleting = await mount(<ZoneScreen />);
    await act(async () => button('Delete zone').onPress?.());
    expect(probe.send).not.toHaveBeenCalledWith('delete', '/v1/zones/{id}', expect.anything());
    const confirm = probe.ask.mock.calls[0]?.[2] as (at: number) => void;
    await act(async () => confirm(0));
    expect(probe.send).toHaveBeenCalledWith('delete', '/v1/zones/{id}', {
      params: { id: port.id },
    });
    expect(probe.ask.mock.calls[0]?.[0]).toBe('Delete this zone and its visits?');
    await act(async () => deleting.unmount());
  });

  it('rejects retained delete actions after the zone screen unmounts', async () => {
    const widget = await mount(<ZoneScreen />);
    const open = button('Delete zone').onPress;
    await act(async () => open?.());
    const confirm = probe.ask.mock.calls[0]?.[2] as (at: number) => void;
    await act(async () => widget.unmount());
    await act(async () => open?.());
    expect(probe.ask).toHaveBeenCalledTimes(1);
    await act(async () => confirm(0));
    expect(probe.send).not.toHaveBeenCalledWith('delete', '/v1/zones/{id}', expect.anything());
  });

  it('rejects a retained zone-group deletion after the editor unmounts', async () => {
    probe.id = (zoneGroups[0] as ZoneGroup).id;
    const widget = await mount(<ZoneGroupScreen />);
    await act(async () => button('Delete group').onPress?.());
    const confirm = probe.ask.mock.calls[0]?.[2] as (at: number) => void;
    await act(async () => widget.unmount());
    await act(async () => confirm(0));
    expect(probe.send).not.toHaveBeenCalledWith(
      'delete',
      '/v1/zone-groups/{id}',
      expect.anything(),
    );
  });

  it('blocks held text, shape and membership callbacks when edit permission is absent', async () => {
    const widget = await mount(<NewZoneEditor canWrite={false} />);
    await act(async () => field('Name').onChangeText('Not permitted'));
    await act(async () => probe.segments[0]?.onChoose('line'));
    expect(field('Name').value).toBe('');
    expect(probe.segments[0]?.chosen).toBe('circle');
    expect(probe.rows.find((row) => row.title === 'Vans')?.onPress).toBeUndefined();
    expect(probe.buttons.some((entry) => entry.label === 'Create zone')).toBe(false);
    expect(probe.send).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('tracks unsaved edits until an accepted answer replaces the base draft', async () => {
    const widget = await mount(<NewZone />);
    expect(probe.dirty).toBe(false);
    await act(async () => field('Name').onChangeText('Unsaved depot'));
    expect(probe.dirty).toBe(true);
    await act(async () => button('Cancel').onPress?.());
    expect(probe.dirty).toBe(true);
    await act(async () => button('Create zone').onPress?.());
    expect(probe.dirty).toBe(false);
    await act(async () => widget.unmount());
  });

  it('uses a newer poll in the next complete zone replacement', async () => {
    let current: Zone = port;
    const poll = probe.poll.getMockImplementation();
    probe.poll.mockImplementation((path: string, options: unknown) =>
      path === '/v1/zones/{id}' ? reading(current, '/v1/zones/{id}') : poll?.(path, options),
    );
    const acceptedAt = new Date(Date.parse(port.updatedAt) + 1000).toISOString();
    probe.send.mockImplementation(
      (_method: string, _path: string, request: { body: Partial<Zone> }) => {
        current = { ...port, ...request.body, updatedAt: acceptedAt };
        return Promise.resolve(current);
      },
    );
    const widget = await mount(<ZoneScreen />);
    await act(async () => button('Edit zone').onPress?.());
    await act(async () => field('Name').onChangeText('Edited port'));
    await act(async () => button('Save zone').onPress?.());
    current = {
      ...current,
      name: 'Newer server port',
      shape: yard.shape,
      unitGroups: [],
      zoneGroups: [],
      updatedAt: new Date(Date.parse(acceptedAt) + 1000).toISOString(),
    };
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <ZoneScreen />
        </ThemeProvider>,
      ),
    );
    probe.errors['/v1/zones/{id}'] = 'A later read failed';
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <ZoneScreen />
        </ThemeProvider>,
      ),
    );
    expect(probe.rows.find((entry) => entry.title === 'Name')?.value).toBe('Newer server port');
    await act(async () => button('Edit zone').onPress?.());
    expect(button('Save zone').disabled).toBe(true);
    await act(async () => field('Name').onChangeText('Poll-confirmed port'));
    await act(async () => button('Save zone').onPress?.());
    expect(probe.send).toHaveBeenLastCalledWith('put', '/v1/zones/{id}', {
      params: { id: port.id },
      body: expect.objectContaining({
        name: 'Poll-confirmed port',
        shape: yard.shape,
        unitGroups: [],
        zoneGroups: [],
      }),
    });
    await act(async () => widget.unmount());
  });

  it('retains a held edit read-only when write access is withdrawn', async () => {
    const widget = await mount(<ZoneScreen />);
    await act(async () => button('Edit zone').onPress?.());
    const heldChange = field('Name').onChangeText;
    await act(async () => heldChange('Unsaved port'));
    probe.canWrite = false;
    probe.buttons.length = 0;
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <ZoneScreen />
        </ThemeProvider>,
      ),
    );
    expect(field('Name').value).toBe('Unsaved port');
    expect(probe.buttons.some((entry) => entry.label === 'Save zone')).toBe(false);
    await act(async () => heldChange('Not permitted'));
    expect(field('Name').value).toBe('Unsaved port');
    await act(async () => widget.unmount());
  });
});

describe('native zone group authoring', () => {
  it('shows no editing controls on a denied creation deep link', async () => {
    probe.canWrite = false;
    const widget = await mount(<NewZoneGroupScreen />);
    expect(probe.fields).toHaveLength(0);
    expect(probe.buttons.some((entry) => entry.label === 'Create group')).toBe(false);
    await act(async () => widget.unmount());
  });
  it('renames and replaces members, then asks before deletion', async () => {
    probe.id = 'fixture-zg-deliveries';
    const existing = zoneGroups.find((entry) => entry.id === 'fixture-zg-deliveries');
    if (!existing) throw new Error('Missing zone group fixture');
    const group: ZoneGroup = {
      ...existing,
      name: 'Ports',
      zoneIds: ['fixture-yard', 'fixture-port', 'fixture-road'],
    };
    probe.send.mockImplementation((method: string) =>
      Promise.resolve(method === 'patch' ? group : { ok: true }),
    );
    const widget = await mount(<ZoneGroupScreen />);
    await act(async () => field('Name').onChangeText(' Ports '));
    await act(async () => probe.rows.find((row) => row.title === 'Quay road')?.onPress?.());
    await act(async () => button('Save group').onPress?.());
    expect(probe.send).toHaveBeenCalledWith('patch', '/v1/zone-groups/{id}', {
      params: { id: 'fixture-zg-deliveries' },
      body: { name: 'Ports', zoneIds: ['fixture-yard', 'fixture-port', 'fixture-road'] },
    });
    await act(async () => button('Delete group').onPress?.());
    expect(probe.send).not.toHaveBeenCalledWith(
      'delete',
      '/v1/zone-groups/{id}',
      expect.anything(),
    );
    const confirm = probe.ask.mock.calls[0]?.[2] as (at: number) => void;
    probe.send.mockResolvedValue({ ok: true });
    await act(async () => confirm(0));
    expect(probe.send).toHaveBeenCalledWith('delete', '/v1/zone-groups/{id}', {
      params: { id: 'fixture-zg-deliveries' },
    });
    expect(probe.discard).toBe(1);
    await act(async () => widget.unmount());
  });

  it('asks before cancelling an edited inline group and can preserve its draft', async () => {
    const widget = await mount(<ZonesScreen />);
    await act(async () => button('New zone group').onPress?.());
    await act(async () => field('Name').onChangeText('Customers'));
    await act(async () => button('Cancel new group').onPress?.());
    expect(probe.ask).toHaveBeenCalledTimes(1);
    expect(field('Name').value).toBe('Customers');
    expect(button('Create group').disabled).toBe(false);
    const again = probe.buttons.findLast(
      (entry) => entry.label === 'New zone group' && !entry.disabled,
    );
    await act(async () => again?.onPress?.());
    await act(async () => button('Cancel new group').onPress?.());
    const confirm = probe.ask.mock.calls.at(-1)?.[2] as (at: number | null) => void;
    await act(async () => confirm(0));
    expect(probe.fields).toHaveLength(0);
    await act(async () => widget.unmount());
  });

  it('creates and lists group writing only for an authorized user', async () => {
    probe.id = 'fixture-zg-deliveries';
    probe.canWrite = false;
    const readonly = await mount(<ZoneGroupScreen />);
    expect(probe.buttons.some((entry) => /Save group|Delete group/.test(entry.label))).toBe(false);
    expect(probe.rows.find((row) => row.title === 'Depot yard')?.onPress).toBeUndefined();
    await act(async () => readonly.unmount());

    probe.canWrite = true;
    const writable = await mount(<ZonesScreen />);
    await act(async () => button('New zone group').onPress?.());
    const name = probe.fields.at(-1);
    await act(async () => name?.onChangeText(' Customers '));
    await act(async () => button('Create group').onPress?.());
    expect(probe.send).toHaveBeenCalledWith('post', '/v1/zone-groups', {
      body: { name: 'Customers' },
    });
    await act(async () => writable.unmount());
  });
});
