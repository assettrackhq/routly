import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { TachoFile } from '@/api/schema';
import { TACHO_FILES } from '@/api/tachoFiles.fixture';
import { AssignTachoFile } from './AssignTachoFile';
import { assignTachoFile } from './files';

vi.hoisted(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }));

type RowProps = {
  title?: string;
  subtitle?: string;
  onPress?: () => void;
  chevron?: boolean;
};
type PickerProps = {
  visible: boolean;
  allowNone?: boolean;
  onChoose: (driver: { id: string; name: string } | null) => void;
  onClose: () => void;
};

const probe = vi.hoisted(() => ({
  allowed: ['tacho.upload', 'drivers.read'] as string[],
  rows: [] as RowProps[],
  scrolls: [] as { contentContainerStyle?: Record<string, unknown> }[],
  safeBottom: 0,
  picker: null as PickerProps | null,
  lost: vi.fn(),
}));

const unmatchedVu = TACHO_FILES[2] as TachoFile;
const unmatchedCard = { ...(TACHO_FILES[1] as TachoFile), driver: null } as TachoFile;
const unmatchedCompany = { ...(TACHO_FILES[3] as TachoFile) } as TachoFile;
const assigned = (file: TachoFile, body: { vehicleId?: string; driverId?: string }) => ({
  ...file,
  vehicle: body.vehicleId ? { id: body.vehicleId, name: 'Van 1' } : null,
  driver: body.driverId ? { id: body.driverId, name: 'Ana' } : null,
});

vi.mock('@/api/access', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/access')>();
  return {
    ...actual,
    useAccess: () => ({
      loading: false,
      error: null,
      answer: { role: 'manager', actions: probe.allowed, allowed: probe.allowed },
      can: (action: string) => probe.allowed.includes(action),
    }),
  };
});
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('@/api/hooks', () => ({
  usePoll: () => ({
    data: { vehicles: [{ id: 'unit-1', name: 'Van 1' }], total: 1, page: 1, pageSize: 20 },
    loading: false,
    error: null,
  }),
}));
vi.mock('./files', () => ({ assignTachoFile: vi.fn() }));
vi.mock('./DriverPicker', () => ({
  DriverPicker: (props: PickerProps) => {
    probe.picker = props;
    return props.visible ? (
      <button
        type="button"
        aria-label="choose-driver"
        onClick={() => props.onChoose({ id: 'driver-1', name: 'Ana' })}
      />
    ) : null;
  },
}));
vi.mock('react-native', () => ({
  Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
    visible ? <div>{children}</div> : null,
  ScrollView: (props: {
    children?: ReactNode;
    contentContainerStyle?: Record<string, unknown>;
  }) => {
    probe.scrolls.push(props);
    return <div>{props.children}</div>;
  },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: { hairlineWidth: 0.5 },
}));
vi.mock('@/theme', () => ({
  GUTTER: 16,
  SPACE: { md: 12, xxl: 32 },
  useTheme: () => ({ c: { card: '#fff', background: '#fff' } }),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: probe.safeBottom, left: 0 }),
}));
vi.mock('@/ui', () => {
  const box = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Busy: ({ label }: { label?: string }) => <span>{label}</span>,
    Button: ({ label }: { label?: string }) => <button type="button">{label}</button>,
    Empty: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Group: box,
    Refusal: box,
    ListRow: (props: RowProps) => {
      probe.rows.push(props);
      return (
        <button type="button" onClick={props.onPress}>
          {props.title}
          {props.subtitle}
        </button>
      );
    },
  };
});

const row = (title: string) => probe.rows.find((entry) => entry.title === title);
const text = (screen: ReactTestRenderer) => JSON.stringify(screen.toJSON());

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(file: TachoFile, onAssigned = vi.fn()): Promise<ReactTestRenderer> {
  let screen: ReactTestRenderer | undefined;
  await act(async () => {
    screen = create(<AssignTachoFile file={file} onAssigned={onAssigned} />);
  });
  await settle();
  return screen!;
}

beforeEach(() => {
  vi.clearAllMocks();
  probe.allowed = ['tacho.upload', 'drivers.read'];
  probe.rows.length = 0;
  probe.scrolls.length = 0;
  probe.safeBottom = 0;
  probe.picker = null;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tachograph file assignment', () => {
  it('keeps the vehicle picker buttons above a three-button navigation bar', async () => {
    probe.safeBottom = 48;
    const screen = await mount(unmatchedVu);
    await act(async () => row('Assign to vehicle')?.onPress?.());
    await settle();
    const sheet = probe.scrolls.find((props) => props.contentContainerStyle !== undefined);
    expect(sheet?.contentContainerStyle?.paddingBottom).toBe(32 + 48);
    await act(async () => screen.unmount());
  });

  it('offers only vehicles for a VU file and patches the chosen vehicle', async () => {
    const onAssigned = vi.fn();
    vi.mocked(assignTachoFile).mockResolvedValue(
      assigned(unmatchedVu, { vehicleId: 'unit-1' }) as TachoFile,
    );
    const screen = await mount(unmatchedVu, onAssigned);
    expect(row('Assign to vehicle')?.onPress).toBeTypeOf('function');
    expect(row('Assign to driver')).toBeUndefined();
    await act(async () => row('Assign to vehicle')?.onPress?.());
    await settle();
    const vehicle = row('Van 1');
    expect(vehicle?.onPress).toBeTypeOf('function');
    await act(async () => vehicle?.onPress?.());
    await settle();
    expect(assignTachoFile).toHaveBeenCalledWith(
      'https://fleet.test',
      unmatchedVu.id,
      { vehicleId: 'unit-1' },
      expect.any(AbortSignal),
    );
    expect(onAssigned).toHaveBeenCalledWith(
      expect.objectContaining({ vehicle: { id: 'unit-1', name: 'Van 1' } }),
    );
    await act(async () => screen.unmount());
  });

  it('offers only drivers for a driver card file and patches the chosen driver', async () => {
    const onAssigned = vi.fn();
    vi.mocked(assignTachoFile).mockResolvedValue(
      assigned(unmatchedCard, { driverId: 'driver-1' }) as TachoFile,
    );
    const screen = await mount(unmatchedCard, onAssigned);
    expect(row('Assign to driver')?.onPress).toBeTypeOf('function');
    expect(row('Assign to vehicle')).toBeUndefined();
    await act(async () => row('Assign to driver')?.onPress?.());
    await settle();
    expect(probe.picker?.visible).toBe(true);
    expect(probe.picker?.allowNone).toBe(false);
    const choose = screen.root
      .findAllByType('button')
      .find((button) => button.props['aria-label'] === 'choose-driver');
    expect(choose).toBeDefined();
    await act(async () => choose?.props.onClick());
    await settle();
    expect(assignTachoFile).toHaveBeenCalledWith(
      'https://fleet.test',
      unmatchedCard.id,
      { driverId: 'driver-1' },
      expect.any(AbortSignal),
    );
    expect(onAssigned).toHaveBeenCalledWith(
      expect.objectContaining({ driver: { id: 'driver-1', name: 'Ana' } }),
    );
    await act(async () => screen.unmount());
  });

  it('says why assigning to a driver is unavailable without drivers.read', async () => {
    probe.allowed = ['tacho.upload'];
    const screen = await mount(unmatchedCard);
    const control = row('Assign to driver');
    expect(control?.onPress).toBeUndefined();
    expect(control?.subtitle).toContain('Choosing a driver needs drivers.read');
    expect(text(screen)).toContain('drivers.read');
    await act(async () => screen.unmount());
  });

  it('does not offer a driver for a card file that is not a driver card', async () => {
    const screen = await mount(unmatchedCompany);
    const control = row('Assign to driver');
    expect(control?.onPress).toBeUndefined();
    expect(control?.subtitle).toContain('Only a driver card file can be assigned to a driver.');
    await act(async () => screen.unmount());
  });

  it('says why assigning is unavailable without tacho.upload', async () => {
    probe.allowed = ['tacho.read'];
    const screen = await mount(unmatchedVu);
    const control = row('Assign to vehicle');
    expect(control?.onPress).toBeUndefined();
    expect(control?.subtitle).toContain('Assigning a file needs tacho.upload');
    await act(async () => screen.unmount());
  });

  it('shows the refusal when the assignment PATCH is refused', async () => {
    vi.mocked(assignTachoFile).mockRejectedValue(new ApiError(403, 'your role'));
    const screen = await mount(unmatchedVu);
    await act(async () => row('Assign to vehicle')?.onPress?.());
    await settle();
    await act(async () => row('Van 1')?.onPress?.());
    await settle();
    expect(text(screen)).toContain('Your role does not allow this record.');
    await act(async () => screen.unmount());
  });
});
