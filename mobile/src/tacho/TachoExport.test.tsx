import type { ReactElement, ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Units } from '@/api/schema';
import { fixtureUnit } from '@/api/unit.fixture';
import TachoExportScreen from '../../app/(app)/(more)/more/export';
import More from '../../app/(app)/(more)/more/index';
import { MISSING_NOTE, tachoExportFailure } from './export';
import { complianceWindow, DEFAULT_COMPLIANCE_PERIOD } from './labels';
import { TachoExport } from './TachoExport';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

interface RowProps {
  title?: string;
  subtitle?: string;
  value?: string;
  onPress?: () => void;
  chevron?: boolean;
}
interface ButtonProps {
  label: string;
  onPress?: () => void;
  busy?: boolean;
}
interface SegmentProps {
  label?: string;
  choices: Array<{ value: string; label: string }>;
  chosen: string;
  onChoose: (value: string) => void;
}

const probe = vi.hoisted(() => ({
  allowed: ['tacho.export', 'tacho.read', 'drivers.read'] as string[],
  vehicles: [] as Units['vehicles'],
  rows: [] as RowProps[],
  buttons: [] as ButtonProps[],
  segments: [] as SegmentProps[],
  groups: [] as Array<{ title?: string; note?: string }>,
  pickers: [] as Array<{
    visible: boolean;
    chosenId: string | null;
    onClose: () => void;
    onChoose: (driver: { id: string; name: string } | null) => void;
  }>,
  ask: vi.fn(),
  exportTacho: vi.fn(),
  lost: vi.fn(),
  pushes: [] as unknown[],
}));

vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'operator', actions: probe.allowed, allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
      reload: vi.fn(),
    }),
  };
});
vi.mock('@/api/hooks', () => ({
  useLoad: () => ({
    data: { vehicles: probe.vehicles },
    error: null,
    cause: null,
    loading: false,
    pending: false,
    reload: vi.fn(),
  }),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({
    base: 'https://fleet.test',
    lost: probe.lost,
    organizationTimezone: 'UTC',
  }),
}));
vi.mock('@/flows/go', () => ({
  go: (href: unknown) => () => probe.pushes.push(href),
}));
vi.mock('@/lib/feel', () => ({
  feel: { select: vi.fn(), tap: vi.fn(), done: vi.fn(), refused: vi.fn() },
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { xs: 2, sm: 4, md: 8, xl: 16 },
  useTheme: () => ({ c: { border: '#ddd' } }),
}));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock('./DriverPicker', () => ({
  DriverPicker: (props: {
    visible: boolean;
    chosenId: string | null;
    onClose: () => void;
    onChoose: (driver: { id: string; name: string } | null) => void;
  }) => {
    probe.pickers.push(props);
    return props.visible ? <div data-picker /> : null;
  },
}));
vi.mock('@/media/handoff', () => ({
  HandoffError: class HandoffError extends Error {},
  createHandoffFile: vi.fn(),
  handoffFile: vi.fn(),
  removeHandoffFile: vi.fn(),
}));
vi.mock('./export', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./export')>();
  return {
    ...actual,
    exportTacho: (...args: unknown[]) => probe.exportTacho(...args),
  };
});
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Page: box,
    Inset: box,
    Group: ({ title, note, children }: { title?: string; note?: string; children?: ReactNode }) => {
      probe.groups.push({ title, note });
      return (
        <section>
          {title}
          {note}
          {children}
        </section>
      );
    },
    Refusal: ({ children }: { children?: ReactNode }) =>
      children ? <div role="alert">{children}</div> : null,
    Txt: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    ListRow: (props: RowProps) => {
      probe.rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.value ? ` ${props.value}` : ''}
          {props.subtitle ? ` ${props.subtitle}` : ''}
        </button>
      );
    },
    Button: (props: ButtonProps) => {
      probe.buttons.push(props);
      return (
        <button type="button" disabled={props.busy} onClick={props.onPress}>
          {props.label}
        </button>
      );
    },
    Segments: (props: SegmentProps) => {
      probe.segments.push(props);
      return <div data-segment>{props.choices.map((choice) => choice.label).join(' ')}</div>;
    },
    ask: (title: string, picks: unknown, then: (at: number | null) => void, message?: string) =>
      probe.ask(title, picks, then, message),
    unitTitle: (unit: { name: string; plate?: string | null }) =>
      unit.plate ? `${unit.name} · ${unit.plate}` : unit.name,
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Missing: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  };
});

const unit = (index: number, name: string, plate: string): Units['vehicles'][number] => ({
  ...fixtureUnit(index),
  name,
  plate,
});

const mount = async (child: ReactElement): Promise<ReactTestRenderer> => {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(child);
  });
  return screen!;
};

const findButton = (screen: ReactTestRenderer, label: string) =>
  screen.root.findAllByType('button').find((entry) => {
    const children = entry.props.children;
    return Array.isArray(children) ? children.includes(label) : children === label;
  });

const press = (screen: ReactTestRenderer, label: string) => {
  const button = findButton(screen, label);
  if (!button) throw new Error(`No button labelled ${label}`);
  return button;
};

const row = (title: string) => {
  const found = probe.rows.filter((entry) => entry.title === title).at(-1);
  if (!found) throw new Error(`No row titled ${title}`);
  return found;
};

const text = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());

beforeEach(() => {
  vi.clearAllMocks();
  probe.allowed = ['tacho.export', 'tacho.read', 'drivers.read'];
  probe.vehicles = [unit(1, 'Van 7', 'AB-123')];
  probe.rows.length = 0;
  probe.buttons.length = 0;
  probe.segments.length = 0;
  probe.groups.length = 0;
  probe.pickers.length = 0;
  probe.pushes.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph evidence export screen', () => {
  it('explains MISSING.txt and exports the chosen period and vehicle over the whole zip', async () => {
    const screen = await mount(<TachoExport />);
    expect(text(screen)).toContain('MISSING.txt');
    expect(text(screen)).toContain('uncovered days');
    expect(text(screen)).toContain('originals the server no longer holds');
    expect(probe.groups.some((group) => group.note === MISSING_NOTE)).toBe(true);
    expect(text(screen)).toContain('Pick one vehicle or one driver');

    probe.exportTacho.mockResolvedValue({
      filename: 'tachograph_2026-12-01_2026-12-28.zip',
      received: 3,
      total: 3,
    });

    await act(async () => {
      probe.segments[0]?.onChoose('7');
    });
    await act(async () => {
      row('Vehicle').onPress?.();
    });
    expect(probe.ask).toHaveBeenCalledOnce();
    const [title, picks, then] = probe.ask.mock.calls[0] as [
      string,
      Array<{ label: string }>,
      (at: number | null) => void,
    ];
    expect(title).toBe('Vehicle');
    expect(picks.map((pick) => pick.label)).toEqual(['Any vehicle', 'Van 7 · AB-123']);
    await act(async () => then(1));

    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() => expect(probe.exportTacho).toHaveBeenCalledOnce());
    const [base, query, options] = probe.exportTacho.mock.calls[0] as [
      string,
      Record<string, string | undefined>,
      {
        signal?: AbortSignal;
        progress?: (received: number) => void;
        onPhase?: (phase: string) => void;
      },
    ];
    expect(base).toBe('https://fleet.test');
    const expected = complianceWindow('7', 'UTC');
    expect(query).toEqual({
      from: expected.from,
      to: expected.to,
      vehicleId: 'fixture-1',
      driverId: undefined,
    });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.progress).toBeTypeOf('function');
    expect(options.onPhase).toBeTypeOf('function');
    await vi.waitFor(() =>
      expect(text(screen)).toContain(
        'Handed tachograph_2026-12-01_2026-12-28.zip to the system sheet',
      ),
    );
    await act(async () => screen.unmount());
  });

  it('keeps vehicle and driver scope exclusive because the server unions them', async () => {
    probe.exportTacho.mockResolvedValue({
      filename: 'tachograph_2026-12-01_2026-12-28.zip',
      received: 1,
      total: 1,
    });
    const screen = await mount(<TachoExport />);
    await act(async () => {
      row('Driver').onPress?.();
    });
    await act(async () => {
      probe.pickers.at(-1)?.onChoose({ id: 'driver-1', name: 'Ada Driver' });
    });
    expect(row('Driver').value).toBe('Ada Driver');

    await act(async () => {
      row('Vehicle').onPress?.();
    });
    const [, , then] = probe.ask.mock.calls[0] as [
      string,
      Array<{ label: string }>,
      (at: number | null) => void,
    ];
    await act(async () => then(1));
    expect(row('Vehicle').value).toBe('Van 7 · AB-123');
    expect(row('Driver').value).toBe('Any driver');

    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() => expect(probe.exportTacho).toHaveBeenCalledOnce());
    const vehicleQuery = probe.exportTacho.mock.calls[0]?.[1] as Record<string, string | undefined>;
    expect(vehicleQuery.vehicleId).toBe('fixture-1');
    expect(vehicleQuery.driverId).toBeUndefined();

    await vi.waitFor(() =>
      expect(text(screen)).toContain('Handed tachograph_2026-12-01_2026-12-28.zip'),
    );
    await act(async () => {
      row('Driver').onPress?.();
    });
    await act(async () => {
      probe.pickers.at(-1)?.onChoose({ id: 'driver-2', name: 'Grace Driver' });
    });
    expect(row('Driver').value).toBe('Grace Driver');
    expect(row('Vehicle').value).toBe('Any vehicle');

    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() => expect(probe.exportTacho).toHaveBeenCalledTimes(2));
    const driverQuery = probe.exportTacho.mock.calls[1]?.[1] as Record<string, string | undefined>;
    expect(driverQuery.vehicleId).toBeUndefined();
    expect(driverQuery.driverId).toBe('driver-2');
    await act(async () => screen.unmount());
  });

  it("starts from the install's compliance period with no scope chosen", async () => {
    probe.exportTacho.mockResolvedValue({
      filename: 'tachograph_2026-12-01_2026-12-28.zip',
      received: 1,
      total: 1,
    });
    const screen = await mount(<TachoExport />);
    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() => expect(probe.exportTacho).toHaveBeenCalledOnce());
    const query = probe.exportTacho.mock.calls[0]?.[1] as Record<string, string | undefined>;
    const expected = complianceWindow(DEFAULT_COMPLIANCE_PERIOD, 'UTC');
    expect(query.from).toBe(expected.from);
    expect(query.to).toBe(expected.to);
    expect(query.vehicleId).toBeUndefined();
    expect(query.driverId).toBeUndefined();
    await act(async () => screen.unmount());
  });

  it('shows and sends no vehicle when the selected vehicle leaves the fleet', async () => {
    probe.exportTacho.mockResolvedValue({
      filename: 'tachograph_2026-12-01_2026-12-28.zip',
      received: 1,
      total: 1,
    });
    const screen = await mount(<TachoExport />);
    await act(async () => {
      row('Vehicle').onPress?.();
    });
    const [, , then] = probe.ask.mock.calls[0] as [
      string,
      Array<{ label: string }>,
      (at: number | null) => void,
    ];
    await act(async () => then(1));
    expect(row('Vehicle').value).toBe('Van 7 · AB-123');

    await act(async () => {
      probe.vehicles = [];
      screen.update(<TachoExport />);
    });
    expect(row('Vehicle').value).toBe('Any vehicle');
    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() => expect(probe.exportTacho).toHaveBeenCalledOnce());
    const query = probe.exportTacho.mock.calls[0]?.[1] as Record<string, string | undefined>;
    expect(query.vehicleId).toBeUndefined();
    await act(async () => screen.unmount());
  });

  it.each([
    [400, 'To is on or after from'],
    [403, 'Forbidden'],
    [413, 'This export is over 4 GB: ask for a shorter period'],
    [500, 'The install could not make the archive'],
  ])('shows the reason and no success after a %i refusal', async (status, message) => {
    probe.exportTacho.mockRejectedValue(new ApiError(status, message));
    const screen = await mount(<TachoExport />);
    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() =>
      expect(text(screen)).toContain(tachoExportFailure(new ApiError(status, message))),
    );
    expect(text(screen)).toContain(`${message} Nothing was saved or shared.`);
    expect(text(screen)).not.toContain('Handed ');
    await act(async () => screen.unmount());
  });

  it('shows a lost connection as a failure and no success', async () => {
    const lost = new Error('The connection ended before the whole file arrived.');
    probe.exportTacho.mockRejectedValue(lost);
    const screen = await mount(<TachoExport />);
    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    await vi.waitFor(() =>
      expect(text(screen)).toContain(
        'The connection ended before the whole file arrived. Nothing was saved or shared.',
      ),
    );
    expect(text(screen)).not.toContain('Handed ');
    await act(async () => screen.unmount());
  });

  it('hides cancel once handing off and never claims nothing was shared', async () => {
    let phaseCallback: ((phase: string) => void) | undefined;
    let finish: (file: { filename: string; received: number; total: number }) => void = () => {};
    probe.exportTacho.mockImplementation(
      (_base: string, _query: unknown, options: { onPhase?: (phase: string) => void }) => {
        phaseCallback = options.onPhase;
        options.onPhase?.('download');
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    );
    const screen = await mount(<TachoExport />);
    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    expect(findButton(screen, 'Cancel export')).toBeDefined();
    await act(async () => {
      phaseCallback?.('handoff');
    });
    expect(findButton(screen, 'Cancel export')).toBeUndefined();
    expect(text(screen)).toContain('Opening the system sheet');
    await act(async () => {
      finish({ filename: 'tachograph_2026-12-01_2026-12-28.zip', received: 8, total: 8 });
    });
    await vi.waitFor(() =>
      expect(text(screen)).toContain('Handed tachograph_2026-12-01_2026-12-28.zip'),
    );
    expect(text(screen)).not.toContain('Export cancelled');
    expect(text(screen)).not.toContain('Nothing was saved or shared');
    await act(async () => screen.unmount());
  });

  it('aborts the download on cancel and leaves no success', async () => {
    let signal: AbortSignal | undefined;
    probe.exportTacho.mockImplementation(
      (_base: string, _query: unknown, options: { signal: AbortSignal }) => {
        signal = options.signal;
        return new Promise((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => reject(new ApiError(0, 'The request was cancelled.', true)),
            { once: true },
          );
        });
      },
    );
    const screen = await mount(<TachoExport />);
    await act(async () => {
      press(screen, 'Export zip').props.onClick();
    });
    expect(probe.buttons.some((button) => button.label === 'Cancel export')).toBe(true);
    await act(async () => {
      press(screen, 'Cancel export').props.onClick();
    });
    expect(signal?.aborted).toBe(true);
    expect(text(screen)).toContain('Export cancelled. Nothing was saved or shared.');
    expect(text(screen)).not.toContain('Handed ');
    await act(async () => screen.unmount());
  });

  it('hides the export entry and screen without tacho.export', async () => {
    probe.allowed = ['tacho.read'];
    const more = await mount(<More />);
    expect(text(more)).toContain('Tachograph');
    expect(text(more)).not.toContain('Export tachograph evidence');
    expect(text(more)).not.toContain('Unit tracking');
    await act(async () => more.unmount());

    const gated = await mount(<TachoExportScreen />);
    expect(text(gated)).toContain('This screen needs tacho.export');
    expect(probe.buttons.some((button) => button.label === 'Export zip')).toBe(false);
    await act(async () => gated.unmount());

    const direct = await mount(<TachoExport />);
    expect(probe.buttons.some((button) => button.label === 'Export zip')).toBe(false);
    await act(async () => direct.unmount());
  });
});
