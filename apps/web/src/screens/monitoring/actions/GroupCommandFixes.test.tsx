import type {
  CommandTemplate,
  CommandTemplateCheck,
  CommandTemplateCheckUnit,
  CommandTemplateRun,
  UnitCommand,
} from '@routly/contract';
import { TEMPLATE_REVISION_CONFLICT } from '@routly/contract/plain';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import { POLL_MS } from '@/api/rhythm';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', {
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
});
vi.stubGlobal('document', {
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
});

const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const say = vi.hoisted(() => vi.fn());
const load = vi.hoisted(() => ({
  data: null as CommandTemplateRun | null,
  error: null as string | null,
  reload: vi.fn(),
}));
vi.mock('@/api', async (original) => {
  const actual = await original<typeof import('@/api')>();
  return {
    ...actual,
    api: { ...actual.api, post, get },
    say,
    useLoad: () => ({ data: load.data, error: load.error, loading: false, reload: load.reload }),
  };
});
vi.mock('@/components/ui/modal', () => ({
  Modal: ({
    open,
    title,
    hint,
    footer,
    children,
  }: {
    open: boolean;
    title: string;
    hint?: string;
    footer: React.ReactNode;
    children: React.ReactNode;
  }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {hint ? <p>{hint}</p> : null}
        <div>{children}</div>
        <footer>{footer}</footer>
      </div>
    ) : null,
}));

import { GroupCommandDialog } from './GroupCommandDialog';
import { receiptOf } from './GroupCommandReceipt';

const template: CommandTemplate = {
  id: 't1',
  name: 'Restart after service',
  command: 'reboot',
  protocol: 'teltonika',
  profiles: ['FMB tracker'],
  properties: {},
  revision: 3,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  updatedAt: '2026-12-25T05:19:45.561Z',
};
const group = { id: 'g1', name: 'North depot' };
const changedQueue =
  'The command could not be queued: The queue changed before the command was sent. Read the updated warning and confirm again.';
const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');
const body = (root: ReactTestRenderer) => text(root.root);
const button = (root: ReactTestRenderer, label: string) =>
  root.root.findAllByType('button').find((one) => text(one) === label);

const command = (id: string, state: UnitCommand['state'] = 'queued'): UnitCommand => ({
  id,
  vehicleId: 'u2',
  name: 'config.get',
  properties: { keys: ['0x0029'] },
  state,
  attempts: 0,
  askedBy: 'Ada',
  template: { id: 't0', name: 'Read settings' },
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
});
const unit = (
  unitId: string,
  unitName: string,
  over: Partial<CommandTemplateCheckUnit> = {},
): CommandTemplateCheckUnit => ({
  unitId,
  unitName,
  protocol: 'teltonika',
  speed: 0,
  refusal: null,
  removed: [],
  replaced: [],
  ...over,
});
const withQueue: CommandTemplateCheck = {
  templateId: template.id,
  templateName: template.name,
  templateRevision: template.revision,
  groupId: group.id,
  command: template.command,
  protocol: template.protocol,
  profiles: template.profiles,
  properties: {},
  receivesNow: [unit('u1', 'Van 1')],
  queued: [
    unit('u2', 'Van 2', {
      removed: [command('removed-old')],
      replaced: [command('replaced-queued'), command('replaced-sent', 'sent')],
    }),
  ],
  refused: [unit('u3', 'Van 3', { refusal: 'Model Other, not FMB tracker' })],
};
const check: CommandTemplateCheck = {
  ...withQueue,
  queued: withQueue.queued.map((one) => ({ ...one, removed: [], replaced: [] })),
};
const target = (
  unitId: string,
  over: Partial<CommandTemplateRun['targets'][number]> = {},
): CommandTemplateRun['targets'][number] => ({
  unitId,
  unitName: `Van ${unitId.slice(1)}`,
  protocol: 'teltonika',
  compatible: true,
  commandId: null,
  state: null,
  reply: null,
  error: null,
  refusal: null,
  ...over,
});
const run: CommandTemplateRun = {
  id: 'r1',
  templateId: template.id,
  templateName: template.name,
  templateRevision: template.revision,
  groupId: group.id,
  unitIds: ['u1', 'u2', 'u3'],
  actorId: 'a1',
  actorName: 'Ada',
  command: template.command,
  protocol: template.protocol,
  profiles: template.profiles,
  properties: {},
  createdAt: '2026-12-25T05:20:00.000Z',
  targets: [
    target('u1', { commandId: 'cmd-1', state: 'queued' }),
    target('u2', { compatible: false, refusal: changedQueue }),
    target('u3', {
      compatible: false,
      refusal: 'Van 3 is model Other, not FMB tracker. No command was sent.',
    }),
  ],
};

async function open(
  answer: CommandTemplateCheck | Error = check,
  shown: CommandTemplate = template,
  onClose: () => void = () => {},
) {
  if (answer instanceof Error) post.mockRejectedValueOnce(answer);
  else post.mockResolvedValueOnce(answer);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<GroupCommandDialog group={group} template={shown} onClose={onClose} />);
  });
  return root;
}
beforeEach(() => {
  post.mockReset();
  get.mockReset();
  say.mockReset();
  load.data = null;
  load.error = null;
  load.reload.mockReset();
});

it('sends only queued confirmed removals for every checked unit and names an unexpected refusal', async () => {
  const onClose = vi.fn();
  const root = await open(withQueue, template, onClose);
  expect(button(root, 'Send')!.props.disabled).toBe(true);
  act(() => root.root.findByType('input').props.onChange({ currentTarget: { checked: true } }));
  expect(button(root, 'Send')!.props.disabled).toBe(false);
  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  const sent = post.mock.calls.find((call) => call[0] === '/commands/templates/t1/run')![1];
  expect(sent).toMatchObject({
    kind: 'group',
    groupId: 'g1',
    revision: 3,
    checkedUnitIds: ['u1', 'u2', 'u3'],
    checkedReceiverIds: ['u1', 'u2'],
    expectedRemovals: {
      u1: [],
      u2: ['removed-old', 'replaced-queued'],
      u3: [],
    },
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Queued for 1 unit. Failed for Van 2.', { failed: true });
  expect(say.mock.calls[0]![0]).not.toContain(changedQueue);
  expect(say.mock.calls[0]![0]).not.toContain('Van 3');
  act(() => root.unmount());
});

it('tells the queued count and names only unexpected refusals in the group toast', () => {
  const receipt = (targets: CommandTemplateRun['targets'][number][], refused: string[] = []) =>
    receiptOf(
      { ...run, unitIds: targets.map((one) => one.unitId), targets },
      refused.length
        ? { ...check, refused: refused.map((id) => unit(id, `Van ${id.slice(1)}`)) }
        : check,
    );
  const sent = () => target('s', { commandId: 's', state: 'answered', reply: 'ok' });
  const queued = () => target('q', { commandId: 'q', state: 'queued' });
  const failed = () => target('u4', { state: 'failed' });
  const refused = () => target('r', { unitName: 'Van r', compatible: false, refusal: 'no' });
  const cancelled = () => target('u5', { commandId: 'c', state: 'cancelled' });
  const cases: [string, CommandTemplateRun['targets'][number][], string[], boolean][] = [
    ['Sent to 2 units.', [sent(), sent()], ['r'], false],
    ['Queued for 1 unit.', [queued()], ['r'], false],
    ['Queued for 2 units.', [queued(), queued()], ['r'], false],
    ['Queued for 1 unit. Failed for Van r.', [queued(), refused()], [], true],
    ['Queued for 1 unit.', [queued(), refused()], ['r'], false],
    ['Sent to 1 unit, queued for 1. Failed for Van r.', [queued(), sent(), refused()], [], true],
    ['Queued for 1 unit. Failed for Van 4, Van 5.', [queued(), failed(), cancelled()], ['r'], true],
    [
      'Failed for Van 1, Van 2, Van 3 and 2 more.',
      [1, 2, 3, 4, 5].map((i) => target(`u${i}`, { state: 'failed' })),
      [],
      true,
    ],
    ['No units received the command.', [refused()], ['r'], true],
    ['Failed for Van r.', [refused()], [], true],
    ['Failed for Van 5.', [cancelled()], ['r'], true],
    ['Failed for Van 4.', [failed(), refused()], ['r'], true],
  ];
  for (const [expected, targets, expectedRefused, failedFlag] of cases) {
    const answer = receipt(targets, expectedRefused);
    expect(answer.text).toBe(expected);
    expect(answer.failed).toBe(failedFlag);
  }
});

it('keeps the lost warning and lets the send be tried again', async () => {
  const onClose = vi.fn();
  const root = await open(check, template, onClose);
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  await act(async () => {
    button(root, 'Send')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(body(root)).toContain('The answer was lost. Some units may have received it.');
  expect(onClose).not.toHaveBeenCalled();
  expect(get).toHaveBeenCalledTimes(1);
  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Queued for 1 unit. Failed for Van 2.', { failed: true });
  act(() => root.unmount());
});

it('says what to do when the template changed in the group window', async () => {
  const root = await open(
    new ApiError(
      409,
      'this template has moved on; read its new revision',
      undefined,
      TEMPLATE_REVISION_CONFLICT,
    ),
  );
  expect(body(root)).toContain('This template was changed. Close and choose it again.');
  expect(body(root)).not.toContain('this template has moved on; read its new revision');
  act(() => root.unmount());
});

/** The table's rows, each with its section heading before it. */
const lines = (root: ReactTestRenderer) =>
  root.root
    .findByType('tbody')
    .findAllByType('tr')
    .map((row) => text(row));
const press = (root: ReactTestRenderer, label: string) =>
  act(() => root.root.findByProps({ type: 'button', 'aria-label': label }).props.onClick());

it('leaves out the units the person removed, through a new check and a lost answer', async () => {
  vi.useFakeTimers();
  try {
    const runs: Record<string, unknown>[] = [];
    const onClose = vi.fn();
    const root = await open(check, template, onClose);
    post.mockImplementation(async (path: string, sent: Record<string, unknown>) => {
      if (path.endsWith('/check')) return check;
      runs.push(sent);
      if (runs.length === 1) throw new ApiError(500, 'it was rolled back');
      if (runs.length === 2) throw new ApiError(409, 'the group changed since the check');
      return { ...run, targets: [target('u1', { commandId: 'cmd-1', state: 'answered' })] };
    });
    press(root, 'Remove Van 2');
    const without = [
      'Will receive (1)',
      'Van 1Remove',
      'Won’t receive (2)',
      'Van 2Add back',
      'Van 3',
    ];
    expect(lines(root)).toEqual(without);

    for (const said of ['The answer was lost.', 'the group changed since the check']) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(POLL_MS.live);
      });
      expect(lines(root)).toEqual(without);
      await act(async () => {
        button(root, 'Send')!.props.onClick();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(body(root)).toContain(said);
    }
    expect(lines(root)).toEqual(without);
    await act(async () => {
      button(root, 'Send')!.props.onClick();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(runs).toHaveLength(3);
    for (const sent of runs)
      expect(sent).toMatchObject({
        id: runs[0]!.id,
        checkedUnitIds: ['u1', 'u2', 'u3'],
        checkedReceiverIds: ['u1', 'u2'],
        excludedUnitIds: ['u2'],
      });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith('Sent to 1 unit.');
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('turns Send off once everybody is removed and on when a unit is added back', async () => {
  const onClose = vi.fn();
  const root = await open(check, template, onClose);
  press(root, 'Remove Van 1');
  press(root, 'Remove Van 2');
  expect(lines(root)[0]).toBe('Won’t receive (3)');
  expect(button(root, 'Send')?.props.disabled).toBe(true);

  press(root, 'Add back Van 1');
  press(root, 'Add back Van 2');
  expect(lines(root)[0]).toBe('Will receive (2)');
  post.mockResolvedValueOnce(run);
  await act(async () => button(root, 'Send')!.props.onClick());
  expect(post.mock.lastCall![1]).not.toHaveProperty('excludedUnitIds');
  expect(onClose).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});

it('lists only names for incompatible and unknown device types', async () => {
  const root = await open({
    ...check,
    refused: [
      unit('u3', 'Van 3', { protocol: 'jt808', refusal: 'Speaks jt808, not teltonika' }),
      unit('u4', 'Van 4', { protocol: null, refusal: 'Speaks an unknown protocol, not teltonika' }),
    ],
  });
  expect(lines(root).slice(-2)).toEqual(['Van 3', 'Van 4']);
  act(() => root.unmount());
});

it('names an unexpected refusal when the send was accepted, and names failures even when nobody receives it', async () => {
  const gone = 'The target disappeared before its command was queued. No command was sent.';
  const refused = (id: string, over: object) => target(id, { compatible: false, ...over });
  const onClose = vi.fn();
  const root = await open(check, template, onClose);
  post.mockResolvedValueOnce({
    ...run,
    targets: [
      refused('u1', { protocol: 'jt808', refusal: 'Van 1 speaks jt808, not teltonika.' }),
      refused('u2', { protocol: null, refusal: 'Van 2 speaks an unknown protocol.' }),
      refused('u3', { refusal: gone }),
      target('u4', { state: 'failed', error: 'No answer after 3 tries' }),
      target('u5', { commandId: 'cmd-5', state: 'answered', reply: 'rebooting' }),
    ],
  });
  await act(async () => button(root, 'Send')!.props.onClick());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Sent to 1 unit. Failed for Van 1, Van 2, Van 4.', {
    failed: true,
  });
  act(() => root.unmount());

  const secondClose = vi.fn();
  const second = await open(check, template, secondClose);
  post.mockResolvedValueOnce({
    ...run,
    targets: [
      refused('u1', { protocol: 'jt808', refusal: 'Van 1 speaks jt808, not teltonika.' }),
      target('u4', { state: 'failed', error: 'No answer after 3 tries' }),
    ],
  });
  await act(async () => button(second, 'Send')!.props.onClick());
  expect(secondClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenLastCalledWith('Failed for Van 1, Van 4.', {
    failed: true,
  });
  act(() => second.unmount());
});

it('keeps a removed member excluded after it becomes incompatible without counting it against Send', async () => {
  vi.useFakeTimers();
  try {
    const root = await open(withQueue);
    press(root, 'Remove Van 2');
    expect(root.root.findAllByType('input')).toHaveLength(0);
    post.mockResolvedValueOnce({
      ...check,
      queued: [],
      refused: [unit('u2', 'Van 2', { refusal: 'incompatible' }), ...check.refused],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(button(root, 'Send')!.props.disabled).toBe(false);
    post.mockResolvedValueOnce(run);
    await act(async () => button(root, 'Send')!.props.onClick());
    expect(post.mock.lastCall![1]).toMatchObject({
      checkedReceiverIds: ['u1'],
      excludedUnitIds: ['u2'],
      expectedRemovals: { u2: [] },
    });
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('requires approval again when a poll swaps one queued command and ignores sent switches', async () => {
  vi.useFakeTimers();
  try {
    const root = await open(withQueue);
    expect(body(root)).toContain('Cancel 2 queued commands for Van 2 and send.');
    act(() => root.root.findByType('input').props.onChange({ currentTarget: { checked: true } }));
    const refresh = async (answer: CommandTemplateCheck) => {
      post.mockResolvedValueOnce(answer);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(POLL_MS.live);
      });
    };
    await refresh(withQueue);
    expect(button(root, 'Send')!.props.disabled).toBe(false);
    await refresh({
      ...withQueue,
      queued: withQueue.queued.map((one) => ({ ...one, removed: [command('different')] })),
    });
    expect(root.root.findByType('input').props.checked).toBe(false);
    expect(button(root, 'Send')!.props.disabled).toBe(true);
    await refresh({
      ...check,
      queued: [unit('u2', 'Van 2', { replaced: [command('sent', 'sent')] })],
    });
    expect(root.root.findAllByType('input')).toHaveLength(0);
    expect(button(root, 'Send')!.props.disabled).toBe(false);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});
