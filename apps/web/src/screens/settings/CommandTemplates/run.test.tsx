import type { CommandTemplate, Unit, UnitCommands, UnitGroups, Units } from '@routly/contract';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';

const template: CommandTemplate = {
  id: 't1',
  name: 'Restart',
  command: 'reboot',
  protocol: 'teltonika',
  profiles: ['FMB'],
  properties: {},
  revision: 1,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  updatedAt: '2026-12-25T05:19:45.561Z',
};
const fitting = {
  id: 'fit',
  name: 'Fits',
  protocol: 'teltonika',
  expectedProtocol: null,
  model: 'FMB',
} as Unit;
const otherModel = { ...fitting, id: 'model', name: 'Other model', model: 'Other' } as Unit;
const otherProtocol = {
  ...fitting,
  id: 'protocol',
  name: 'Other protocol',
  protocol: 'jt808',
} as Unit;
const units = { vehicles: [fitting, otherModel, otherProtocol] } as Units;
const queue = {
  commands: [],
  total: 0,
  page: 1,
  pageSize: 1,
  waiting: [
    {
      id: 'w1',
      vehicleId: 'fit',
      name: 'reboot',
      properties: {},
      state: 'queued',
      attempts: 0,
      askedBy: 'Sam',
      template: { id: 'old', name: 'Old' },
      group: null,
      removedBy: null,
      reply: null,
      error: null,
      createdAt: '2026-12-25T05:19:45.561Z',
      expiresAt: null,
      sentAt: null,
      answeredAt: null,
      rttMs: null,
    },
  ],
  waitingLimit: 1,
} as UnitCommands;

const read = vi.hoisted(() => ({
  queue: (): Promise<unknown> => Promise.reject(new Error('unset')),
}));

const { post } = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock('@/components/ui/field/select', () => ({
  Select: ({ children, ...props }: React.ComponentProps<'select'>) => (
    <select {...props}>{children}</select>
  ),
}));

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', {
  addEventListener() {},
  removeEventListener() {},
});
vi.stubGlobal('document', {
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
});
vi.mock('@/api', async (load) => {
  const actual = await load<typeof import('@/api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      post,
      get: (path: string) =>
        path.startsWith('/vehicles/') && path.includes('/commands')
          ? read.queue()
          : Promise.reject(new Error(path)),
    },
    useLoad: (path: string | null) => {
      const data =
        path === '/vehicles'
          ? units
          : path === '/unit-groups'
            ? ({ groups: [] } as UnitGroups)
            : null;
      return { data, loading: false, error: null, reload() {} };
    },
    say: vi.fn(),
  };
});

import { POLL_MS } from '@/api/rhythm';
import { m } from '@/paraglide/messages.js';
import { RunTemplate } from './run';

const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');
const bodyText = (root: ReactTestRenderer) => text(root.root);

async function open() {
  const onClose = vi.fn();
  const onRun = vi.fn();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <RunTemplate template={template} revision={1} onClose={onClose} onRun={onRun} />,
    );
  });
  const pick = (id: string) =>
    act(async () => {
      const target = renderer.root.findAllByType('select')[1]!;
      target.props.onChange({ target: { value: id }, currentTarget: { value: id } });
    });
  const runOff = () =>
    renderer.root.findAll(
      (one) => one.type === 'button' && one.props['aria-label'] === m.settings_command_button_run(),
    )[0]!.props.disabled;
  return { renderer, pick, runOff, onClose, onRun };
}

it('warns of a full queue only for a unit that takes the command', async () => {
  read.queue = () => Promise.resolve(queue);
  const { renderer, pick } = await open();
  await pick(fitting.id);
  expect(bodyText(renderer)).toContain('The queue is full.');
  await pick(otherModel.id);
  expect(bodyText(renderer)).not.toContain('The queue is full.');
  await pick(otherProtocol.id);
  expect(bodyText(renderer)).not.toContain('The queue is full.');
  await pick(fitting.id);
  expect(bodyText(renderer)).toContain('The queue is full.');
  act(() => renderer.unmount());
});

it('names what its warning showed, or explicitly names nothing', async () => {
  read.queue = () => Promise.resolve(queue);
  post.mockResolvedValue({ id: 'run1', targets: [] });
  const { renderer, pick } = await open();
  await pick(fitting.id);
  const run = () => renderer.root.findByProps({ variant: 'primary' });
  await act(async () => run().props.onClick());
  expect(post).toHaveBeenLastCalledWith('/commands/templates/t1/run', {
    kind: 'unit',
    unitId: fitting.id,
    revision: 1,
    expectedRemovals: ['w1'],
  });

  // A cached ineligible target has no warning; the server will reject it if its model changed.
  await pick(otherModel.id);
  await act(async () => run().props.onClick());
  expect(post).toHaveBeenLastCalledWith('/commands/templates/t1/run', {
    kind: 'unit',
    unitId: otherModel.id,
    revision: 1,
    expectedRemovals: [],
  });
  act(() => renderer.unmount());
});

it('keeps the question open for a refreshed confirmation after a refusal', async () => {
  let offered = queue;
  read.queue = () => Promise.resolve(offered);
  const { renderer, pick, runOff, onClose } = await open();
  await pick(fitting.id);
  const run = () =>
    renderer.root.findAll(
      (one) => one.type === 'button' && one.props['aria-label'] === m.settings_command_button_run(),
    )[0]!;
  post.mockResolvedValueOnce({
    id: 'r1',
    targets: [
      {
        unitId: fitting.id,
        unitName: fitting.name,
        protocol: 'teltonika',
        compatible: false,
        commandId: null,
        state: null,
        reply: null,
        error: null,
        refusal: 'The queue changed; confirm its current removals.',
      },
    ],
  });
  let release!: (answer: typeof queue) => void;
  read.queue = () =>
    new Promise((resolve) => {
      release = resolve;
    });
  await act(async () => run().props.onClick());
  expect(onClose).not.toHaveBeenCalled();
  expect(bodyText(renderer)).toContain('The queue changed; confirm its current removals.');
  expect(runOff()).toBe(true);
  expect(post).toHaveBeenCalledWith(
    '/commands/templates/t1/run',
    expect.objectContaining({ expectedRemovals: ['w1'] }),
  );
  post.mockResolvedValue({ state: 'queued', targets: [{ commandId: 'new' }] });
  offered = { ...queue, waiting: [{ ...queue.waiting[0]!, id: 'w2' }] };
  read.queue = () => Promise.resolve(offered);
  await act(async () => release(offered));
  expect(runOff()).toBe(false);
  await act(async () => run().props.onClick());
  expect(post).toHaveBeenLastCalledWith(
    '/commands/templates/t1/run',
    expect.objectContaining({ expectedRemovals: ['w2'] }),
  );
  expect(onClose).toHaveBeenCalledOnce();
  act(() => renderer.unmount());
});

it('asks a fresh question when an ineligible cached unit refuses a queue', async () => {
  let answer!: (commands: typeof queue) => void;
  read.queue = vi.fn(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const { renderer, pick, runOff, onClose, onRun } = await open();
  await pick(otherModel.id);
  const run = () => renderer.root.findByProps({ variant: 'primary' });
  post.mockResolvedValueOnce({
    id: 'r1',
    targets: [
      {
        refusal: 'The queue changed; confirm its current removals.',
      },
    ],
  });
  await act(async () => run().props.onClick());
  expect(post).toHaveBeenLastCalledWith(
    '/commands/templates/t1/run',
    expect.objectContaining({ unitId: otherModel.id, expectedRemovals: [] }),
  );
  expect(onClose).not.toHaveBeenCalled();
  expect(onRun).not.toHaveBeenCalled();
  expect(read.queue).toHaveBeenCalledOnce();
  expect(runOff()).toBe(true);
  await act(async () => answer(queue));
  expect(bodyText(renderer)).toContain('The queue is full.');
  post.mockResolvedValue({ id: 'r2', targets: [] });
  await act(async () => run().props.onClick());
  expect(post).toHaveBeenLastCalledWith(
    '/commands/templates/t1/run',
    expect.objectContaining({ expectedRemovals: ['w1'] }),
  );
  expect(onClose).toHaveBeenCalledOnce();
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
  act(() => renderer.unmount());
});

it('keeps Run off until the queue of the chosen unit has been read', async () => {
  vi.useFakeTimers();
  try {
    let fail!: (error: Error) => void;
    read.queue = () =>
      new Promise((_, reject) => {
        fail = reject;
      });
    const { renderer, pick, runOff } = await open();
    await pick(fitting.id);
    expect(runOff()).toBe(true);
    await act(async () => fail(new Error('No queue')));
    expect(bodyText(renderer)).toContain('No queue');
    expect(runOff()).toBe(true);

    // A unit the template does not cover has no queue to wait for.
    await pick(otherModel.id);
    expect(runOff()).toBe(false);
    await pick(fitting.id);
    await act(async () => fail(new Error('No queue')));

    read.queue = () => Promise.resolve(queue);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(bodyText(renderer)).not.toContain('No queue');
    expect(bodyText(renderer)).toContain('The queue is full.');
    expect(runOff()).toBe(false);

    // Chosen again, the unit's earlier answer does not count.
    read.queue = () => new Promise(() => {});
    await pick(otherModel.id);
    await pick(fitting.id);
    expect(runOff()).toBe(true);
    expect(bodyText(renderer)).not.toContain('The queue is full.');
    act(() => renderer.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('refuses to send before the queue of its chosen unit answers', async () => {
  let answer!: (commands: typeof queue) => void;
  read.queue = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  const { renderer, pick, runOff, onClose, onRun } = await open();

  await pick(fitting.id);
  const run = () => renderer.root.findAllByType('button').at(-1)!;
  await act(async () => run().props.onClick());
  expect(post).not.toHaveBeenCalled();
  expect(runOff()).toBe(true);
  await act(async () => answer(queue));
  expect(runOff()).toBe(false);
  post.mockResolvedValue({ id: 'r2', targets: [] });
  await act(async () => run().props.onClick());
  expect(post).toHaveBeenCalledWith('/commands/templates/t1/run', {
    kind: 'unit',
    unitId: fitting.id,
    revision: 1,
    expectedRemovals: ['w1'],
  });
  expect(onClose).toHaveBeenCalledOnce();
  expect(onRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
  act(() => renderer.unmount());
});
