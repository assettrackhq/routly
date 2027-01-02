// Real add-unit form composition with lightweight native controls; no network is simulated.
import type { ComponentProps, ReactNode } from 'react';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_ERROR } from '@/api/access';
import type { UnitModel } from '@/api/schema';
import NewUnitScreen from './NewUnitScreen';

const MODELS = [
  {
    id: 'teltonika-fmb920',
    brand: 'Teltonika',
    model: 'FMB920',
    kind: 'model',
    protocol: 'teltonika',
    profile: null,
    note: 'Basic tracker: Ignition, Mileage, Power, Battery and Signal sensors.',
  },
  {
    id: 'teltonika-fmc640',
    brand: 'Teltonika',
    model: 'FMC640',
    kind: 'model',
    protocol: 'teltonika',
    profile: 'fmc6xx',
    note: 'GNSS status is read from IO 71: name it under the fmc6xx profile on the gateway, by IMEI.',
  },
  {
    id: 'teltonika-family',
    brand: 'Teltonika',
    model: 'Other FMB/FMC tracker',
    kind: 'family',
    protocol: 'teltonika',
    profile: null,
    note: 'Any other Teltonika tracker: the protocol takes it, but its IOs and sensors follow the model.',
  },
  {
    id: 'streamax-n9m',
    brand: 'Streamax',
    model: 'N9M',
    kind: 'model',
    protocol: 'n9m',
    profile: null,
    note: 'A protocol of its own: no commands are sent to it, and its template has no Mileage.',
  },
  {
    id: 'streamax-bus',
    brand: 'Streamax',
    model: 'Bus camera',
    kind: 'family',
    protocol: 'jt808',
    profile: 'streamax-bus',
    note: 'Bus firmware on JT/T 808: only the streamax-bus profile reads its additions, named by terminal ID.',
  },
] satisfies UnitModel[];

const probe = vi.hoisted(() => ({
  fields: [] as Array<ComponentProps<typeof import('@/ui')['RowField']>>,
  rows: [] as Array<ComponentProps<typeof import('@/ui')['ListRow']>>,
  searches: [] as Array<ComponentProps<typeof import('@/ui')['Search']>>,
  fleet: [] as Array<{ model: string; protocol: string | null; expectedProtocol: string | null }>,
  buttons: [] as Array<ComponentProps<typeof import('@/ui')['Button']>>,
  refusals: [] as ReactNode[],
  allowed: [] as string[],
  permissionFailure: false,
  appState: undefined as ((state: string) => void) | undefined,
  asked: vi.fn(),
  platform: 'android' as string,
  modelsFailure: false,
  error: null as string | null,
  sends: [] as Array<[string, string]>,
  send: vi.fn(),
  lost: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  done: vi.fn(),
  refused: vi.fn(),
  prevent: [] as boolean[],
}));
type Children = { children?: ReactNode };

vi.mock('@/api/hooks', async (original) => {
  const actual = await original<typeof import('@/api/hooks')>();
  return {
    ...actual,
    useSend: (method: string, path: string) => {
      if (!probe.sends.some(([one, at]) => one === method && at === path)) {
        probe.sends.push([method, path]);
      }
      return { send: probe.send, busy: false, error: probe.error };
    },
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) => useEffect(effect, [effect]),
  useCanGoBack: () => true,
  usePreventRemove: (blocked: boolean) => {
    probe.prevent.push(blocked);
  },
  router: { replace: probe.replace, back: probe.back },
}));
vi.mock('@/lib/feel', () => ({
  feel: { tap: vi.fn(), select: vi.fn(), done: probe.done, refused: probe.refused },
}));
vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, change: (state: string) => void) => {
      probe.appState = change;
      return { remove: vi.fn() };
    },
  },
  Platform: {
    get OS() {
      return probe.platform;
    },
  },
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/ui', () => ({
  ask: probe.asked,
  Page: ({ children }: Children) => <main>{children}</main>,
  Group: ({ title, note, children }: Children & { title?: string; note?: string }) => (
    <section>
      {title}
      {children}
      {note}
    </section>
  ),
  Inset: ({ children }: Children) => <div>{children}</div>,
  ListRow: (props: ComponentProps<typeof import('@/ui')['ListRow']>) => {
    probe.rows.push(props);
    return (
      <button type="button">
        {props.title}
        {props.value}
      </button>
    );
  },
  RowField: (props: ComponentProps<typeof import('@/ui')['RowField']>) => {
    probe.fields.push(props);
    return (
      <input aria-label={props.accessibilityLabel ?? props.label} value={props.value} readOnly />
    );
  },
  Search: (props: ComponentProps<typeof import('@/ui')['Search']>) => {
    probe.searches.push(props);
    return <input aria-label={props.placeholder} value={props.value} readOnly />;
  },
  Button: (props: ComponentProps<typeof import('@/ui')['Button']>) => {
    probe.buttons.push(props);
    return <button type="button">{props.label}</button>;
  },
  Refusal: ({ children }: Children) => {
    probe.refusals.push(children);
    return <aside>{children}</aside>;
  },
  Busy: ({ label }: { label: string }) => <span>{label}</span>,
  Missing: ({ children }: Children) => <div>{children}</div>,
}));

const field = (label: string) => probe.fields.findLast((item) => item.label === label);
const button = (label: string) => probe.buttons.findLast((item) => item.label === label);
const row = (title: string) => probe.rows.findLast((item) => item.title === title);
const fetched = vi.fn<typeof fetch>();

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount() {
  let widget!: ReactTestRenderer;
  await act(async () => {
    widget = create(<NewUnitScreen />);
  });
  await settle();
  return widget;
}

async function unavailable() {
  probe.permissionFailure = true;
  await act(async () => probe.appState?.('background'));
  await act(async () => probe.appState?.('active'));
  await settle();
}

async function recover() {
  probe.permissionFailure = false;
  await act(async () => {
    button('Try again')?.onPress?.();
  });
  await settle();
}

async function fillRequired(name = 'Van 7', ident = '1234567890') {
  await act(async () => {
    field('Name')?.onChangeText(name);
  });
  await act(async () => {
    field('Device ID')?.onChangeText(ident);
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  probe.fields.length = 0;
  probe.rows.length = 0;
  probe.searches.length = 0;
  probe.fleet = [];
  probe.buttons.length = 0;
  probe.refusals.length = 0;
  probe.allowed = ['settings.write'];
  probe.permissionFailure = false;
  probe.appState = undefined;
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async (url) => {
    const path = new URL(String(url)).pathname;
    if (probe.permissionFailure) return Response.json({ error: 'Offline' }, { status: 403 });
    if (path === '/v1/unit-models') {
      return probe.modelsFailure
        ? Response.json({ error: 'catalogue unavailable' }, { status: 400 })
        : Response.json({ models: MODELS });
    }
    if (path === '/v1/vehicles') return Response.json({ vehicles: probe.fleet });
    return Response.json({
      role: 'viewer',
      actions: probe.allowed,
      allowed: probe.allowed,
    });
  });
  probe.platform = 'android';
  probe.modelsFailure = false;
  probe.error = null;
  probe.sends.length = 0;
  probe.prevent.length = 0;
  vi.clearAllMocks();
});

describe('add-unit permission and empty form', () => {
  it('shows a reader an explained denial and no add controls', async () => {
    probe.allowed = [];
    const widget = await mount();
    const markup = JSON.stringify(widget.toJSON());
    expect(markup).toContain('This screen needs settings.write');
    expect(markup).not.toContain('Add unit');
    expect(probe.fields).toEqual([]);
    expect(probe.buttons).toEqual([]);
  });

  it('offers required name and device ID plus optional typed fields, disabled until filled', async () => {
    const widget = await mount();
    const markup = JSON.stringify(widget.toJSON());
    expect(markup).toContain('Name');
    expect(markup).toContain('Device ID');
    expect(markup).toContain('Plate');
    expect(markup).toContain('Model');
    expect(probe.rows.map((item) => item.title)).toContain('JT/T 808');
    expect(probe.rows.map((item) => item.title)).toContain('Teltonika');
    expect(probe.rows.map((item) => item.title)).toContain('Streamax N9M');
    expect(button('Add unit')?.disabled).toBe(true);
  });
});

describe('new unit submission', () => {
  it('sends one typed filled POST and opens the returned unit without inventing a position', async () => {
    probe.send.mockResolvedValue({ id: 'unit-new', name: 'Van 7' });
    const widget = await mount();
    await fillRequired();
    await act(async () => {
      field('Plate')?.onChangeText('P-1');
    });
    await act(async () => {
      row('Model')?.onPress?.();
    });
    await settle();
    await act(async () => {
      probe.searches.at(-1)?.onChangeText('Cargo');
    });
    await act(async () => {
      row('Use “Cargo”')?.onPress?.();
    });
    await act(async () => {
      row('Teltonika')?.onPress?.();
    });
    expect(row('Teltonika')?.value).toBe('Current');
    await act(async () => {
      row('Camera channels')?.onPress?.();
    });
    await act(async () => {
      row('3')?.onPress?.();
    });
    expect(row('Camera channels')?.value).toBe('3');
    expect(button('Add unit')?.disabled).toBe(false);
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.sends).toEqual([['post', '/v1/vehicles']]);
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      body: {
        name: 'Van 7',
        ident: '1234567890',
        plate: 'P-1',
        model: 'Cargo',
        protocol: 'teltonika',
        cameraChannels: 3,
      },
    });
    expect(probe.done).toHaveBeenCalledOnce();
    expect(probe.replace).toHaveBeenCalledWith({
      pathname: '/unit/[id]',
      params: { id: 'unit-new' },
    });
    expect(probe.prevent.at(-1)).toBe(false);
    await act(async () => widget.unmount());
  });

  it.each(['android', 'ios'])(
    'preserves a typed draft through a real permission reload and rejects detached %s choices',
    async (platform) => {
      probe.platform = platform;
      probe.send.mockResolvedValue({ id: 'unit-draft' });
      const widget = await mount();
      await fillRequired();
      await act(async () => {
        field('Plate')?.onChangeText('Draft plate');
        row('Teltonika')?.onPress?.();
      });
      await act(async () => {
        row('Camera channels')?.onPress?.();
      });
      await act(async () => {
        if (probe.platform === 'android') row('3')?.onPress?.();
      });
      const detachedAdd = button('Add unit');
      const detachedPlate = field('Plate');
      const detachedProtocol = row('Streamax N9M');
      const detachedPicker = row('Camera channels');
      const detachedCount = probe.platform === 'android' ? row('2') : undefined;
      const detachedSheet = probe.asked.mock.calls.at(-1)?.[2] as
        | ((at: number | null) => void)
        | undefined;
      const readsBeforeFailure = fetched.mock.calls.length;
      await unavailable();
      expect(fetched).toHaveBeenCalledTimes(readsBeforeFailure + 1);
      expect(fetched.mock.calls.at(-1)?.[0]).toBe('https://fleet.test/v1/users/allowed');
      expect(field('Name')?.value).toBe('Van 7');
      expect(field('Device ID')?.value).toBe('1234567890');
      expect(field('Plate')?.value).toBe('Draft plate');
      expect(row('Teltonika')?.value).toBe('Current');
      expect(row('Camera channels')?.value).toBe(probe.platform === 'android' ? '3' : 'Default');
      expect(button('Add unit')?.disabled).toBe(true);
      const askCount = probe.asked.mock.calls.length;
      await act(async () => {
        button('Add unit')?.onPress?.();
        detachedAdd?.onPress?.();
        detachedPlate?.onChangeText('Replacement plate');
        detachedProtocol?.onPress?.();
        detachedPicker?.onPress?.();
        detachedCount?.onPress?.();
        detachedSheet?.(2);
        field('Device ID')?.onChangeText('9999999999');
        row('Not specified')?.onPress?.();
      });
      expect(field('Plate')?.value).toBe('Draft plate');
      expect(field('Device ID')?.value).toBe('1234567890');
      expect(row('Teltonika')?.value).toBe('Current');
      expect(row('Camera channels')?.value).toBe(probe.platform === 'android' ? '3' : 'Default');
      expect(probe.asked).toHaveBeenCalledTimes(askCount);
      expect(probe.send).not.toHaveBeenCalled();
      expect(button('Try again')).toBeDefined();
      expect(probe.refusals.map(String).join(' ')).toContain(ACCESS_ERROR);
      await recover();
      expect(probe.permissionFailure).toBe(false);
      expect(field('Plate')?.value).toBe('Draft plate');
      expect(button('Add unit')?.disabled).toBe(false);
      await act(async () => {
        button('Add unit')?.onPress?.();
      });
      expect(probe.send).toHaveBeenCalledExactlyOnceWith({
        body: {
          name: 'Van 7',
          ident: '1234567890',
          plate: 'Draft plate',
          ...(probe.platform === 'android' ? { cameraChannels: 3 } : {}),
          protocol: 'teltonika',
        },
      });
      await act(async () => widget.unmount());

      probe.permissionFailure = true;
      probe.fields.length = 0;
      probe.buttons.length = 0;
      const initial = await mount();
      expect(field('Name')).toBeUndefined();
      expect(button('Add unit')).toBeUndefined();
      expect(JSON.stringify(initial.toJSON())).toContain(ACCESS_ERROR);
      await act(async () => initial.unmount());
    },
  );

  it('guards a double tap so a second POST cannot start before the first settles', async () => {
    let settle: ((value: { id: string } | null) => void) | undefined;
    probe.send.mockImplementation(
      () => new Promise((resolve) => (settle = resolve as typeof settle)),
    );
    const widget = await mount();
    await fillRequired();
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledOnce();
    await act(async () => settle?.({ id: 'unit-once' }));
    expect(probe.replace).toHaveBeenCalledExactlyOnceWith({
      pathname: '/unit/[id]',
      params: { id: 'unit-once' },
    });
    await act(async () => widget.unmount());
  });

  it.each([
    ['400', 'channels must be a whole number from 1 to 16'],
    ['409', 'device 1234567890 already belongs to a unit'],
    ['403', 'units are added by your provider'],
    ['offline', 'The install could not be reached. Nothing was sent.'],
  ])(
    'keeps the exact %s refusal and every typed field, with retry able to send again',
    async (_, error) => {
      probe.error = error;
      probe.send.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'unit-again' });
      let widget: ReactTestRenderer;
      await act(async () => {
        widget = create(<NewUnitScreen />);
      });
      await fillRequired();
      await act(async () => {
        field('Plate')?.onChangeText('P-1');
      });
      await act(async () => {
        button('Add unit')?.onPress?.();
      });
      expect(probe.send).toHaveBeenCalledOnce();
      expect(probe.refused).toHaveBeenCalledOnce();
      expect(probe.refusals.map(String)).toContain(error);
      expect(field('Name')?.value).toBe('Van 7');
      expect(field('Device ID')?.value).toBe('1234567890');
      expect(field('Plate')?.value).toBe('P-1');
      expect(button('Add unit')).toBeDefined();
      probe.error = null;
      await act(async () => {
        button('Add unit')?.onPress?.();
      });
      expect(probe.send).toHaveBeenCalledTimes(2);
      expect(probe.replace).toHaveBeenCalledExactlyOnceWith({
        pathname: '/unit/[id]',
        params: { id: 'unit-again' },
      });
      await act(async () => widget.unmount());
    },
  );

  it('keeps an untouched camera default unselected and marks an explicit no camera', async () => {
    const widget = await mount();
    expect(row('Camera channels')?.value).toBe('Default');
    await act(async () => {
      row('Camera channels')?.onPress?.();
    });
    const choices = probe.rows.filter(
      (item) => item.title === 'No camera' || /^\d+$/.test(item.title ?? ''),
    );
    expect(choices).toHaveLength(17);
    expect(choices.every((item) => item.value === undefined)).toBe(true);
    await act(async () => {
      row('No camera')?.onPress?.();
    });
    expect(row('Camera channels')?.value).toBe('No camera');
    await act(async () => {
      row('Camera channels')?.onPress?.();
    });
    expect(row('No camera')?.value).toBe('Current');
    expect(row('3')?.value).toBeUndefined();
    await act(async () => widget.unmount());
  });

  it('sends an explicit no-camera count after picking it on Android', async () => {
    probe.send.mockResolvedValue({ id: 'unit-no-camera' });
    const widget = await mount();
    await fillRequired('Van 7', '123456');
    await act(async () => {
      row('Camera channels')?.onPress?.();
    });
    expect(probe.rows.map((item) => item.title)).toContain('No camera');
    expect(probe.rows.map((item) => item.title)).toContain('16');
    await act(async () => {
      row('No camera')?.onPress?.();
    });
    expect(row('Camera channels')?.value).toBe('No camera');
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      body: { name: 'Van 7', ident: '123456', cameraChannels: null },
    });
    await act(async () => widget.unmount());
  });
});

describe('model catalogue in the add-unit form', () => {
  async function openModel(protocol: 'Teltonika' | 'Streamax N9M' | 'JT/T 808') {
    await act(async () => {
      row(protocol)?.onPress?.();
    });
    await act(async () => {
      row('Model')?.onPress?.();
    });
    await settle();
  }

  it('offers the catalogue of the protocol on an empty fleet and no other protocol’s models', async () => {
    const widget = await mount();
    await openModel('Teltonika');
    const markup = JSON.stringify(widget.toJSON());
    expect(markup).toContain('Search or type a model…');
    expect(markup).toContain('Catalogue');
    expect(markup).toContain('Families');
    expect(row('Teltonika FMB920')).toBeDefined();
    expect(row('Teltonika FMC640')).toBeDefined();
    expect(row('Teltonika Other FMB/FMC tracker')).toBeDefined();
    expect(row('Streamax Bus camera')).toBeUndefined();
    expect(probe.rows.some((item) => item.title === 'Streamax N9M' && item.subtitle)).toBe(false);
    await act(async () => widget.unmount());
  });

  it('keeps the fleet’s spelling and counts several units of the same model', async () => {
    probe.fleet = [
      { model: 'FMB920', protocol: 'teltonika', expectedProtocol: 'teltonika' },
      { model: 'FMB920', protocol: 'teltonika', expectedProtocol: 'teltonika' },
      { model: 'Cargo 9000', protocol: 'teltonika', expectedProtocol: 'teltonika' },
      { model: 'Bus 1', protocol: 'jt808', expectedProtocol: 'jt808' },
    ];
    const widget = await mount();
    await openModel('Teltonika');
    expect(row('FMB920')?.value).toBe('2');
    expect(row('Cargo 9000')?.value).toBe('1');
    expect(row('Bus 1')).toBeUndefined();
    expect(row('Teltonika FMB920')).toBeUndefined();
    await act(async () => widget.unmount());
  });

  it('distinguishes a variant that needs a profile from a generic family', async () => {
    const widget = await mount();
    await openModel('Teltonika');
    expect(row('Teltonika FMC640')?.subtitle).toContain('fmc6xx');
    expect(row('Teltonika Other FMB/FMC tracker')?.subtitle).toContain(
      'Any other Teltonika tracker',
    );
    await act(async () => {
      row('Teltonika Other FMB/FMC tracker')?.onPress?.();
    });
    expect(row('Model')?.value).toBe('Teltonika Other FMB/FMC tracker');
    await act(async () => widget.unmount());
  });

  it('keeps an unsupported variant as typed and sends the exact name', async () => {
    probe.send.mockResolvedValue({ id: 'unit-custom-model' });
    const widget = await mount();
    await fillRequired('Van 7', '123456');
    await openModel('Teltonika');
    await act(async () => {
      probe.searches.at(-1)?.onChangeText('FMC640 Pro Max');
    });
    await act(async () => {
      row('Use “FMC640 Pro Max”')?.onPress?.();
    });
    expect(row('Model')?.value).toBe('FMC640 Pro Max');
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      body: {
        name: 'Van 7',
        ident: '123456',
        model: 'FMC640 Pro Max',
        protocol: 'teltonika',
      },
    });
    await act(async () => widget.unmount());
  });

  it('picks a catalogue model and sends its exact name on a phone layout', async () => {
    probe.send.mockResolvedValue({ id: 'unit-catalogue-model' });
    const widget = await mount();
    await fillRequired('Van 7', '123456');
    await openModel('Teltonika');
    await act(async () => {
      row('Teltonika FMB920')?.onPress?.();
    });
    expect(row('Model')?.value).toBe('Teltonika FMB920');
    await act(async () => {
      button('Add unit')?.onPress?.();
    });
    expect(probe.send).toHaveBeenCalledExactlyOnceWith({
      body: {
        name: 'Van 7',
        ident: '123456',
        model: 'Teltonika FMB920',
        protocol: 'teltonika',
      },
    });
    await act(async () => widget.unmount());
  });

  it('lists a family a fleet unit names once, under the fleet', async () => {
    probe.fleet = [
      {
        model: 'Teltonika Other FMB/FMC tracker',
        protocol: 'teltonika',
        expectedProtocol: 'teltonika',
      },
    ];
    const widget = await mount();
    await openModel('Teltonika');
    const hits = probe.rows.filter((item) => item.title === 'Teltonika Other FMB/FMC tracker');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((item) => item.value === '1')).toBe(true);
    await act(async () => widget.unmount());
  });

  it('shows a failed catalogue read with retry and keeps custom names working', async () => {
    probe.modelsFailure = true;
    const widget = await mount();
    await openModel('Teltonika');
    expect(probe.refusals.some((item) => item !== null)).toBe(true);
    expect(button('Try the catalogue again')).toBeDefined();
    await act(async () => {
      probe.searches.at(-1)?.onChangeText('Cargo 9');
    });
    expect(row('Use “Cargo 9”')).toBeDefined();
    await act(async () => {
      probe.searches.at(-1)?.onChangeText('');
    });
    probe.modelsFailure = false;
    await act(async () => {
      button('Try the catalogue again')?.onPress?.();
    });
    await settle();
    expect(row('Teltonika FMB920')).toBeDefined();
    await act(async () => widget.unmount());
  });

  it('clears a chosen model back to None', async () => {
    const widget = await mount();
    await openModel('Teltonika');
    await act(async () => {
      row('Teltonika FMB920')?.onPress?.();
    });
    expect(row('Model')?.value).toBe('Teltonika FMB920');
    await act(async () => {
      row('Model')?.onPress?.();
    });
    await settle();
    await act(async () => {
      row('None')?.onPress?.();
    });
    expect(row('Model')?.value).toBe('None');
    await act(async () => widget.unmount());
  });

  it('cancels the picker without changing the model', async () => {
    const widget = await mount();
    await openModel('Teltonika');
    expect(row('Teltonika FMB920')).toBeDefined();
    await act(async () => {
      row('Cancel')?.onPress?.();
    });
    const closed = JSON.stringify(widget.toJSON());
    expect(closed).not.toContain('Catalogue');
    expect(closed).not.toContain('Teltonika FMB920');
    expect(row('Model')?.value).toBe('None');
    await act(async () => widget.unmount());
  });
});
