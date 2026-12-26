import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { UnitGroup as GroupRecord, UnitImported } from '@/api/schema';
import { ThemeProvider } from '@/theme';
import { UnitGroup } from './UnitGroup';
import { UnitGroups } from './UnitGroups';
import { UnitImport } from './UnitImport';

const probe = vi.hoisted(() => ({
  rows: [] as Array<{ title?: string; subtitle?: string; value?: string; onPress?: () => void }>,
  buttons: [] as Array<{ label: string; onPress: () => void; disabled?: boolean; busy?: boolean }>,
  fields: [] as Array<{
    label: string;
    value: string;
    onChangeText: (value: string) => void;
    disabled?: boolean;
  }>,
  send: vi.fn(),
  load: vi.fn(),
  ask: vi.fn(),
  push: vi.fn(),
  back: vi.fn(),
  canWrite: true,
  group: {
    id: 'g1',
    name: 'Northern fleet',
    unitIds: ['fixture-1'],
    createdAt: '2026-01-01T00:00:00Z',
  } as GroupRecord,
  errors: {} as Record<string, string | null>,
  dirty: false,
  discarded: 0,
}));

type Children = { children?: ReactNode };
function box({ children }: Children) {
  return <div>{children}</div>;
}
vi.mock('react-native', () => ({
  StyleSheet: { hairlineWidth: 0.5 },
  useColorScheme: () => 'light',
}));
vi.mock('@/ui', () => ({
  Page: box,
  Group: ({ children, title }: Children & { title?: string }) => (
    <div>
      {title}
      {children}
    </div>
  ),
  Inset: box,
  Missing: box,
  Refusal: box,
  Empty: box,
  RecordMissing: box,
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  ListRow: (props: (typeof probe.rows)[number]) => {
    probe.rows.push(props);
    return (
      <div>
        {props.title}
        {props.subtitle}
        {props.value}
      </div>
    );
  },
  Button: (props: (typeof probe.buttons)[number]) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  RowField: (props: (typeof probe.fields)[number]) => {
    probe.fields.push(props);
    return <input value={props.value} readOnly />;
  },
  Field: (props: (typeof probe.fields)[number]) => {
    probe.fields.push(props);
    return <textarea value={props.value} readOnly />;
  },
  Search: (props: { placeholder: string }) => <input placeholder={props.placeholder} readOnly />,
  ask: (...args: unknown[]) => probe.ask(...args),
}));
vi.mock('@/api/hooks', () => ({
  useLoad: (...args: unknown[]) => probe.load(...args),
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
      : { state: 'denied', message: 'Editing needs settings.write.' },
}));
vi.mock('@/navigation/unsaved', () => ({
  useUnsavedChanges: (dirty: boolean) => {
    probe.dirty = dirty;
    return (then: () => void, options?: { discard?: boolean }) => {
      if (options?.discard) probe.discarded += 1;
      if (options?.discard || !dirty) then();
    };
  },
}));
vi.mock('@/navigation/back', () => ({ useBack: () => probe.back }));
vi.mock('@/navigation/RecordMissing', () => ({ RecordMissing: box }));
vi.mock('@/lib/feel', () => ({
  feel: { done: vi.fn(), refused: vi.fn(), select: vi.fn(), tap: vi.fn() },
}));
vi.mock('@/flows/go', () => ({ go: vi.fn(() => vi.fn()) }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: probe.push },
}));

const units = { vehicles: [fixtureUnit(1), fixtureUnit(2)] };
const loading = (data: unknown) => ({
  data,
  error: null,
  cause: null,
  loading: false,
  pending: false,
  reload: vi.fn(),
});
async function mount(child: ReactNode): Promise<ReactTestRenderer> {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let widget: ReactTestRenderer | undefined;
  await act(async () => {
    widget = create(<ThemeProvider>{child}</ThemeProvider>);
  });
  if (!widget) throw new Error('Screen did not mount');
  return widget;
}
const button = (label: string) => {
  const found = probe.buttons.findLast((entry) => entry.label === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

beforeEach(() => {
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.fields.length = 0;
  probe.canWrite = true;
  probe.errors = {};
  probe.dirty = false;
  probe.discarded = 0;
  probe.group = {
    id: 'g1',
    name: 'Northern fleet',
    unitIds: ['fixture-1'],
    createdAt: '2026-01-01T00:00:00Z',
  };
  vi.clearAllMocks();
  probe.load.mockImplementation((path: string) => {
    if (path === '/v1/unit-groups') return loading({ groups: [probe.group] });
    if (path === '/v1/vehicles') return loading(units);
    return loading(null);
  });
});

describe('unit group screens', () => {
  it('lists groups read-only without settings.write', async () => {
    probe.canWrite = false;
    const widget = await mount(<UnitGroups />);
    expect(JSON.stringify(widget.toJSON())).toContain('Northern fleet');
    expect(probe.buttons.some((entry) => entry.label === 'New group')).toBe(false);
    await act(async () => widget.unmount());
  });

  it('waits for one accepted group creation before opening its member editor', async () => {
    const pending = deferred<GroupRecord>();
    probe.send.mockReturnValue(pending.promise);
    const widget = await mount(<UnitGroups />);
    await act(async () => button('New group').onPress());
    await act(async () => probe.fields[0]?.onChangeText(' Delivery fleet '));
    const creating = button('Create group');
    await act(async () => {
      creating.onPress();
      creating.onPress();
    });
    expect(probe.send).toHaveBeenCalledTimes(1);
    expect(probe.send).toHaveBeenCalledWith('post', '/v1/unit-groups', {
      body: { name: 'Delivery fleet' },
    });
    expect(probe.push).not.toHaveBeenCalled();
    await act(async () =>
      pending.resolve({ ...probe.group, id: 'g2', name: 'Delivery fleet', unitIds: [] }),
    );
    expect(probe.push).toHaveBeenCalledWith({
      pathname: '/more/unit-group/[id]',
      params: { id: 'g2' },
    });
    expect(probe.fields.at(-1)?.value).toBe('');
    await act(async () => widget.unmount());
  });

  it('sends the whole membership only when changed and denies rapid duplicate saves', async () => {
    const pending = deferred<GroupRecord>();
    probe.send.mockReturnValue(pending.promise);
    const widget = await mount(<UnitGroup id="g1" />);
    const member = probe.rows.find((row) => row.title === 'Evidence vehicle 2');
    await act(async () => member?.onPress?.());
    const saving = button('Save group');
    expect(saving.disabled).toBe(false);
    await act(async () => {
      saving.onPress();
      saving.onPress();
    });
    expect(probe.send).toHaveBeenCalledTimes(1);
    expect(probe.send).toHaveBeenCalledWith('patch', '/v1/unit-groups/{id}', {
      params: { id: 'g1' },
      body: { unitIds: ['fixture-1', 'fixture-2'] },
    });
    await act(async () => pending.resolve({ ...probe.group, unitIds: ['fixture-1', 'fixture-2'] }));
    await act(async () => widget.unmount());
  });

  it('renames without replacing membership and preserves deletion refusals', async () => {
    probe.send.mockImplementation((method: string) =>
      Promise.resolve(method === 'delete' ? null : { ...probe.group, name: 'North' }),
    );
    const widget = await mount(<UnitGroup id="g1" />);
    await act(async () => probe.fields[0]?.onChangeText(' North '));
    await act(async () => button('Save group').onPress());
    expect(probe.send).toHaveBeenLastCalledWith('patch', '/v1/unit-groups/{id}', {
      params: { id: 'g1' },
      body: { name: 'North' },
    });
    probe.errors['delete:/v1/unit-groups/{id}'] = 'A zone applies to this group alone.';
    await act(async () => button('Delete group').onPress());
    expect(probe.ask).toHaveBeenCalledOnce();
    await act(async () => probe.ask.mock.calls[0]?.[2]?.(0));
    expect(probe.send).not.toHaveBeenCalledWith(
      'delete',
      '/v1/unit-groups/{id}/units/{unitId}',
      expect.anything(),
    );
    expect(probe.send).toHaveBeenCalledWith('delete', '/v1/unit-groups/{id}', {
      params: { id: 'g1' },
    });
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitGroup id="g1" />
        </ThemeProvider>,
      ),
    );
    expect(JSON.stringify(widget.toJSON())).toContain('A zone applies to this group alone.');
    expect(probe.back).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('keeps membership unknown while the fleet list is unavailable', async () => {
    for (const fleet of [
      { ...loading(null), loading: true },
      { ...loading(null), error: new Error('offline'), cause: new Error('offline') },
      { ...loading(units), error: 'offline', cause: new Error('offline') },
    ]) {
      probe.load.mockImplementation((path: string) => {
        if (path === '/v1/unit-groups') return loading({ groups: [probe.group] });
        if (path === '/v1/vehicles') return fleet;
        return loading(null);
      });
      const widget = await mount(<UnitGroup id="g1" />);
      const shown = JSON.stringify(widget.toJSON());
      expect(shown).not.toContain('Unit not in the fleet list');
      expect(shown).not.toContain('No units on this install.');
      expect(probe.rows).toHaveLength(0);
      expect(shown).toContain(
        'loading' in fleet && fleet.loading
          ? 'Finding units…'
          : 'The install could not be reached.',
      );
      await act(async () => widget.unmount());
    }
  });

  it('adopts a refreshed membership when no local edit has begun', async () => {
    const widget = await mount(<UnitGroup id="g1" />);
    probe.group = { ...probe.group, unitIds: ['fixture-1', 'fixture-2'] };
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitGroup id="g1" />
        </ThemeProvider>,
      ),
    );
    const remove = probe.rows.findLast((row) => row.title === 'Evidence vehicle 1');
    await act(async () => remove?.onPress?.());
    await act(async () => button('Save group').onPress());
    expect(probe.send).toHaveBeenCalledWith('patch', '/v1/unit-groups/{id}', {
      params: { id: 'g1' },
      body: { unitIds: ['fixture-2'] },
    });
    await act(async () => widget.unmount());
  });

  it('preserves invalid unsaved drafts under the navigation guard and mid-save edits are inert', async () => {
    const pending = deferred<GroupRecord>();
    probe.send.mockImplementation((method: string) =>
      method === 'delete' ? Promise.resolve(null) : pending.promise,
    );
    const widget = await mount(<UnitGroup id="g1" />);
    const name = probe.fields[0];
    const member = probe.rows.find((row) => row.title === 'Evidence vehicle 2');
    await act(async () => name?.onChangeText(''));
    expect(probe.dirty).toBe(true);
    await act(async () => member?.onPress?.());
    await act(async () => button('Delete group').onPress());
    probe.errors['delete:/v1/unit-groups/{id}'] = 'A zone applies to this group alone.';
    await act(async () => probe.ask.mock.calls[0]?.[2]?.(0));
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitGroup id="g1" />
        </ThemeProvider>,
      ),
    );
    const shown = JSON.stringify(widget.toJSON());
    expect(shown).toContain('Enter a group name.');
    expect(shown).toContain('A zone applies to this group alone.');
    // A stale poll observed during editing must not replace an accepted save on its clean render.
    probe.group = { ...probe.group, unitIds: ['fixture-1', 'fixture-2'] };
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitGroup id="g1" />
        </ThemeProvider>,
      ),
    );
    await act(async () => name?.onChangeText('Unsaved fleet'));
    await act(async () => button('Save group').onPress());
    await act(async () => name?.onChangeText('Typed during send'));
    expect(probe.send).toHaveBeenLastCalledWith('patch', '/v1/unit-groups/{id}', {
      params: { id: 'g1' },
      body: { name: 'Unsaved fleet', unitIds: ['fixture-1', 'fixture-2'] },
    });
    await act(async () =>
      pending.resolve({
        ...probe.group,
        name: 'Unsaved fleet',
        unitIds: ['fixture-1', 'fixture-2'],
      }),
    );
    expect(probe.fields.at(-1)?.value).toBe('Unsaved fleet');
    await act(async () => widget.unmount());
  });

  it('leaves an accepted deleted group without asking to discard its prior edits', async () => {
    probe.send.mockResolvedValue({ id: 'g1' });
    const widget = await mount(<UnitGroup id="g1" />);
    await act(async () => probe.fields[0]?.onChangeText('Unsaved fleet'));
    await act(async () => button('Delete group').onPress());
    await act(async () => probe.ask.mock.calls[0]?.[2]?.(0));
    expect(probe.back).toHaveBeenCalledOnce();
    expect(probe.discarded).toBe(1);
    await act(async () => widget.unmount());
  });

  it('distinguishes a missing record from a reachable-install error', async () => {
    probe.load.mockImplementation((path: string) => {
      if (path === '/v1/unit-groups') return loading({ groups: [] });
      if (path === '/v1/vehicles') return loading(units);
      return loading(null);
    });
    const widget = await mount(<UnitGroup id="g1" />);
    expect(JSON.stringify(widget.toJSON())).toContain('This unit group is no longer available.');
    expect(JSON.stringify(widget.toJSON())).not.toContain('The install could not be reached.');
    await act(async () => widget.unmount());
  });

  it('does not navigate after a cancelled creation form later accepts its write', async () => {
    const pending = deferred<GroupRecord>();
    probe.send.mockReturnValue(pending.promise);
    const widget = await mount(<UnitGroups />);
    await act(async () => button('New group').onPress());
    await act(async () => probe.fields[0]?.onChangeText('Late group'));
    await act(async () => button('Create group').onPress());
    await act(async () => button('Cancel new group').onPress());
    await act(async () => pending.resolve({ ...probe.group, id: 'g2' }));
    expect(probe.push).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('a permission loss makes even an old edit callback inert', async () => {
    const widget = await mount(<UnitGroup id="g1" />);
    const oldCallback = probe.fields[0]?.onChangeText;
    const member = probe.rows.find((row) => row.title === 'Evidence vehicle 2');
    probe.canWrite = false;
    probe.buttons.length = 0;
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitGroup id="g1" />
        </ThemeProvider>,
      ),
    );
    await act(async () => {
      oldCallback?.('Changed after loss');
      member?.onPress?.();
    });
    expect(probe.fields.at(-1)?.value).toBe('Northern fleet');
    expect(probe.buttons.some((entry) => entry.label === 'Save group')).toBe(false);
    await act(async () => widget.unmount());
  });
});

describe('CSV import screen', () => {
  it('previews and applies the same typed rows once each, never creating units individually', async () => {
    const dry: UnitImported = {
      lines: [
        { ident: '007', outcome: 'add', error: null, changes: [], unitId: null, knocking: false },
        {
          ident: '008',
          outcome: 'error',
          error: 'Fixture row refused',
          changes: [],
          unitId: null,
          knocking: false,
        },
      ],
      newGroups: ['Север'],
      applied: false,
    };
    const first = deferred<UnitImported>();
    const second = deferred<UnitImported>();
    const third = deferred<UnitImported>();
    probe.send
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const widget = await mount(<UnitImport />);
    await act(async () => probe.fields[0]?.onChangeText('ident,group\n007,Север\n008,Север'));
    await act(async () => button('Read columns').onPress());
    await act(async () => {
      button('Preview import').onPress();
      button('Preview import').onPress();
    });
    expect(probe.send).toHaveBeenCalledTimes(1);
    const rows = [
      { ident: '007', group: 'Север' },
      { ident: '008', group: 'Север' },
    ];
    expect(probe.send).toHaveBeenCalledWith('post', '/v1/vehicles/import', {
      body: { rows, dryRun: true },
    });
    await act(async () => first.resolve(dry));
    expect(JSON.stringify(widget.toJSON())).toContain('Fixture row refused');
    await act(async () => {
      button('Import units').onPress();
      button('Import units').onPress();
    });
    expect(probe.send).toHaveBeenCalledTimes(2);
    expect(probe.send).toHaveBeenLastCalledWith('post', '/v1/vehicles/import', { body: { rows } });
    expect(probe.send.mock.calls.some((call) => call[1] === '/v1/vehicles')).toBe(false);
    await act(async () =>
      second.resolve({
        ...dry,
        applied: true,
        lines: dry.lines.map((line) => ({ ...line, unitId: 'fixture-id' })),
      }),
    );
    expect(button('Import units').disabled).toBe(true);
    await act(async () => button('Clear').onPress());
    expect(probe.dirty).toBe(false);
    expect(probe.fields.at(-1)?.value).toBe('');
    expect(JSON.stringify(widget.toJSON())).not.toContain('Import applied');
    await act(async () => probe.fields[0]?.onChangeText('ident,name\n009,Second'));
    await act(async () => button('Read columns').onPress());
    await act(async () => button('Preview import').onPress());
    expect(probe.send).toHaveBeenCalledTimes(3);
    expect(probe.send).toHaveBeenLastCalledWith('post', '/v1/vehicles/import', {
      body: { rows: [{ ident: '009', name: 'Second' }], dryRun: true },
    });
    await act(async () =>
      third.resolve({
        lines: [
          { ident: '009', outcome: 'add', error: null, changes: [], unitId: null, knocking: false },
        ],
        newGroups: [],
        applied: false,
      }),
    );
    expect(JSON.stringify(widget.toJSON())).toContain('1. 009');
    await act(async () => widget.unmount());
  });

  it('locks edits during apply and retains the accepted import', async () => {
    const preview = deferred<UnitImported>();
    const applied = deferred<UnitImported>();
    probe.send.mockReturnValueOnce(preview.promise).mockReturnValueOnce(applied.promise);
    const widget = await mount(<UnitImport />);
    await act(async () => probe.fields[0]?.onChangeText('ident,name\n007,Truck'));
    await act(async () => button('Read columns').onPress());
    await act(async () => button('Preview import').onPress());
    await act(async () =>
      preview.resolve({
        lines: [
          { ident: '007', outcome: 'add', error: null, changes: [], unitId: null, knocking: false },
        ],
        newGroups: [],
        applied: false,
      }),
    );
    const staleEdit = probe.fields.at(-1)?.onChangeText;
    await act(async () => probe.rows.find((row) => row.title === 'Device ID')?.onPress?.());
    const staleMapping = probe.ask.mock.calls[0]?.[2];
    const staleApply = button('Import units').onPress;
    await act(async () => staleApply());
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitImport />
        </ThemeProvider>,
      ),
    );
    expect(probe.fields.at(-1)?.disabled).toBe(true);
    expect(probe.rows.findLast((row) => row.title === 'Device ID')?.onPress).toBeUndefined();
    expect(button('Read columns').disabled).toBe(true);
    expect(button('Clear').disabled).toBe(true);
    await act(async () => {
      staleEdit?.('ident,name\n008,Lorry');
      staleMapping?.(0);
    });
    await act(async () =>
      applied.resolve({
        lines: [
          {
            ident: '007',
            outcome: 'add',
            error: null,
            changes: [],
            unitId: 'fixture-id',
            knocking: false,
          },
        ],
        newGroups: [],
        applied: true,
      }),
    );
    expect(probe.fields.at(-1)?.disabled).toBe(true);
    expect(probe.rows.findLast((row) => row.title === 'Device ID')?.onPress).toBeUndefined();
    await act(async () => {
      staleEdit?.('ident,name\n008,Lorry');
      staleMapping?.(0);
      staleApply();
    });
    expect(probe.fields.at(-1)?.value).toBe('ident,name\n007,Truck');
    expect(JSON.stringify(widget.toJSON())).toContain('Import applied');
    expect(button('Import units').disabled).toBe(true);
    await act(async () => button('Import units').onPress());
    expect(probe.send).toHaveBeenCalledTimes(2);
    await act(async () => widget.unmount());
  });

  it('cancels an old preview callback after access is lost', async () => {
    const widget = await mount(<UnitImport />);
    await act(async () => probe.fields[0]?.onChangeText('ident,name\n007,Truck'));
    await act(async () => button('Read columns').onPress());
    const stale = button('Preview import').onPress;
    probe.canWrite = false;
    await act(async () =>
      widget.update(
        <ThemeProvider>
          <UnitImport />
        </ThemeProvider>,
      ),
    );
    await act(async () => stale());
    expect(probe.send).not.toHaveBeenCalled();
    await act(async () => widget.unmount());
  });

  it('does not accept a preview resolved after the pasted CSV changed', async () => {
    const first = deferred<UnitImported>();
    probe.send.mockReturnValue(first.promise);
    const widget = await mount(<UnitImport />);
    await act(async () => probe.fields[0]?.onChangeText('ident,name\n007,Truck'));
    await act(async () => button('Read columns').onPress());
    await act(async () => button('Preview import').onPress());
    expect(probe.send).toHaveBeenCalledOnce();
    await act(async () => probe.fields[0]?.onChangeText('ident,name\n008,Lorry'));
    await act(async () =>
      first.resolve({
        lines: [
          { ident: '007', outcome: 'add', error: null, changes: [], unitId: null, knocking: false },
        ],
        newGroups: [],
        applied: false,
      }),
    );
    expect(button('Import units').disabled).toBe(true);
    expect(JSON.stringify(widget.toJSON())).not.toContain('007');
    await act(async () => widget.unmount());
  });

  it('offers no import form to a viewer', async () => {
    probe.canWrite = false;
    const denied = await mount(<UnitImport />);
    expect(JSON.stringify(denied.toJSON())).toContain('Editing needs settings.write.');
    expect(probe.send).not.toHaveBeenCalled();
    await act(async () => denied.unmount());
  });
});
