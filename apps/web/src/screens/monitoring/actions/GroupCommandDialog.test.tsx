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
  paths: [] as (string | null)[],
  polls: [] as (number | undefined)[],
  reload: vi.fn(),
}));
vi.mock('@/api', async (original) => {
  const actual = await original<typeof import('@/api')>();
  return {
    ...actual,
    api: { ...actual.api, post, get },
    say,
    useLoad: (path: string | null, every?: number) => {
      load.paths.push(path);
      load.polls.push(every);
      return { data: load.data, error: load.error, loading: false, reload: load.reload };
    },
  };
});
vi.mock('@/components/ui/modal', () => ({
  Modal: ({
    open,
    title,
    footer,
    children,
  }: {
    open: boolean;
    title: string;
    footer: React.ReactNode;
    children: React.ReactNode;
  }) =>
    open ? (
      <div role="dialog" aria-label={title}>
        <h2>{title}</h2>
        <div>{children}</div>
        <footer>{footer}</footer>
      </div>
    ) : null,
}));

import { GroupCommandDialog } from './GroupCommandDialog';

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
const text = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');
const body = (root: ReactTestRenderer) => text(root.root);
const button = (root: ReactTestRenderer, label: string) =>
  root.root.findAllByType('button').find((one) => text(one) === label);

const command = (over: Partial<UnitCommand> = {}): UnitCommand => ({
  id: 'c1',
  vehicleId: 'u2',
  name: 'reboot',
  properties: {},
  state: 'queued',
  attempts: 0,
  askedBy: 'Ada',
  template: { id: 't0', name: 'Restart' },
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  createdAt: '2026-12-25T05:19:45.561Z',
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
  ...over,
});
const checkUnit = (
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
const check: CommandTemplateCheck = {
  templateId: template.id,
  templateName: template.name,
  templateRevision: template.revision,
  groupId: group.id,
  command: template.command,
  protocol: template.protocol,
  profiles: template.profiles,
  properties: {},
  receivesNow: [checkUnit('u1', 'Van 1')],
  queued: [
    checkUnit('u2', 'Van 2', {
      removed: [
        command({
          id: 'old',
          name: 'config.get',
          properties: { keys: ['0x0029'] },
          template: { id: 't0', name: 'Read settings' },
        }),
        command({
          id: 'older',
          name: 'config.get',
          properties: { keys: ['0x0022'] },
          template: { id: 't0', name: 'Read settings' },
        }),
      ],
      replaced: [
        command({
          id: 'old-switch',
          name: 'output.set',
          properties: { index: 1, on: true },
          template: { id: 't9', name: 'Night mode' },
        }),
      ],
    }),
  ],
  refused: [checkUnit('u3', 'Van 3', { refusal: 'Model Other, not FMB tracker' })],
};

const target = (
  unitId: string,
  unitName: string,
  over: Partial<CommandTemplateRun['targets'][number]> = {},
): CommandTemplateRun['targets'][number] => ({
  unitId,
  unitName,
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
  unitIds: ['u1', 'u2', 'u3', 'u4'],
  actorId: 'a1',
  actorName: 'Ada',
  command: template.command,
  protocol: template.protocol,
  profiles: template.profiles,
  properties: {},
  createdAt: '2026-12-25T05:20:00.000Z',
  targets: [
    target('u1', 'Van 1', { commandId: 'cmd-1', state: 'queued' }),
    target('u2', 'Van 2', { error: 'The gateway is away.', state: 'failed' }),
    target('u3', 'Van 3', {
      compatible: false,
      refusal: 'Van 3 is model Other. No command was sent.',
    }),
    target('u4', 'Van 4', { commandId: 'cmd-4', state: 'answered', reply: 'ok' }),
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
  load.paths = [];
  load.polls = [];
  load.reload.mockReset();
});

it('shows every unit in its one list, names what a full queue or switch removes, and sends to both kinds', async () => {
  const root = await open();
  expect(post).toHaveBeenCalledWith('/commands/templates/t1/check', {
    kind: 'group',
    groupId: 'g1',
    revision: 3,
  });
  expect(body(root)).toContain('Send “Restart after service” to the whole group North depot?');
  expect(body(root)).toContain('Reboot');
  expect(body(root)).toContain('Receives it now');
  expect(body(root)).toContain('Van 1');
  expect(body(root)).toContain('Queued');
  expect(body(root)).not.toContain('Waits for its turn, or until it connects.');
  expect(body(root)).toContain('The queue is full.');
  expect(body(root)).toMatch(/“Read settings: 0x0029” from .*, sent by Ada, will be removed\./);
  expect(body(root)).toMatch(/“Read settings: 0x0022” from .*, sent by Ada, will be removed\./);
  expect(body(root)).toMatch(
    /“Night mode: Output 1 on” from .*, sent by Ada, waits for the same output and will be replaced\./,
  );
  expect(body(root)).toContain('Will not receive it');
  expect(body(root)).toContain('Model Other, not FMB tracker');
  expect(body(root)).not.toContain('No command was sent.');
  expect(button(root, 'Cancel')?.props['data-autofocus']).toBe(true);
  expect(button(root, 'Send to 2')?.props.disabled).toBe(false);
  act(() => root.unmount());
});

it('shows the kind and carried values of a command before sending', async () => {
  const read = { ...template, command: 'config.get' as const, properties: { keys: ['0x0029'] } };
  const root = await open(
    {
      ...check,
      command: 'config.get',
      properties: { keys: ['0x0029'] },
    },
    read,
  );
  expect(body(root)).toContain('Read settings');
  expect(body(root)).toContain('0x0029');
  act(() => root.unmount());
});

it('asks for the group name before an output switches, with the same rule as one unit', async () => {
  const output = {
    ...template,
    id: 'output',
    name: 'Night mode',
    command: 'output.set' as const,
    properties: { index: 2, on: true },
  };
  const root = await open(
    { ...check, command: 'output.set', properties: output.properties },
    output,
  );
  expect(body(root)).toContain(
    'Send “Night mode” to the whole group North depot: switch output 2 on?',
  );
  expect(body(root)).toContain('Type North depot to go ahead');
  expect(button(root, 'Send to 2')?.props.disabled).toBe(true);
  const input = root.root.findByType('input');
  act(() => {
    input.props.onChange({ target: { value: 'North' } });
  });
  expect(button(root, 'Send to 2')?.props.disabled).toBe(true);
  act(() => {
    input.props.onChange({ target: { value: ' North depot ' } });
  });
  expect(button(root, 'Send to 2')?.props.disabled).toBe(false);
  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  // The result is a new window, which asks for its own focus as it opens.
  expect(button(root, 'Close')?.props['data-autofocus']).toBe(true);
  act(() => root.unmount());
});

it('turns Send off at zero units that can receive it', async () => {
  const none = {
    ...check,
    receivesNow: [],
    queued: [],
    refused: [checkUnit('u3', 'Van 3', { refusal: 'Model Other, not FMB tracker' })],
  };
  const root = await open(none);
  expect(button(root, 'Send to 0')?.props.disabled).toBe(true);
  act(() => root.unmount());
});

it('shows a refused check and Send without a number before anything can be sent', async () => {
  const root = await open(
    new Error('A command template submits at most 50 units at once. Choose a smaller group.'),
  );
  expect(body(root)).toContain(
    'A command template submits at most 50 units at once. Choose a smaller group.',
  );
  expect(button(root, 'Send')?.props.disabled).toBe(true);
  expect(button(root, 'Send to 0')).toBeUndefined();
  act(() => root.unmount());
});

it('reads the check again while the question is open, turns Send off after a failed read and on after a good one', async () => {
  vi.useFakeTimers();
  try {
    let first!: (answer: CommandTemplateCheck) => void;
    post.mockImplementationOnce(() => new Promise((resolve) => (first = resolve)));
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(<GroupCommandDialog group={group} template={template} onClose={() => {}} />);
    });
    expect(button(root, 'Send')?.props.disabled).toBe(true);
    await act(async () => {
      first(check);
      await Promise.resolve();
    });
    expect(button(root, 'Send to 2')?.props.disabled).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);

    post.mockRejectedValueOnce(new Error('The check did not answer'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(body(root)).toContain('The check did not answer');
    expect(button(root, 'Send')?.props.disabled).toBe(true);
    expect(button(root, 'Send to 2')).toBeUndefined();

    post.mockResolvedValueOnce(check);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(body(root)).not.toContain('The check did not answer');
    expect(button(root, 'Send to 2')?.props.disabled).toBe(false);
    expect(post).toHaveBeenCalledTimes(3);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('sends the checked unit ids, confirmed removals and one question id and reads the run back after a lost answer', async () => {
  const root = await open();
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  get.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const sent = post.mock.calls[1]![1] as Record<string, unknown>;
  expect(post.mock.calls[1]![0]).toBe('/commands/templates/t1/run');
  expect(sent).toMatchObject({
    kind: 'group',
    groupId: 'g1',
    revision: 3,
    checkedUnitIds: ['u1', 'u2', 'u3'],
    checkedReceiverIds: ['u1', 'u2'],
    expectedRemovals: {
      u1: [],
      u2: ['old', 'older', 'old-switch'],
      u3: [],
    },
  });
  expect(typeof sent.id).toBe('string');
  expect(get).toHaveBeenCalledWith(`/commands/templates/results/${String(sent.id)}`);
  expect(body(root)).toContain('The answer was lost. Some units may have received it.');
  expect(
    root.root.findByProps({ 'aria-label': 'Restart after service, North depot' }),
  ).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

it('keeps reading a lost run while compatible units have no state or refusal', async () => {
  const root = await open();
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  const pending: CommandTemplateRun = {
    ...run,
    targets: [
      target('u1', 'Van 1', { commandId: 'cmd-1', state: 'answered', reply: 'ok' }),
      target('u2', 'Van 2'),
      target('u3', 'Van 3'),
    ],
  };
  get.mockResolvedValueOnce(pending);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(body(root)).toContain('The answer was lost. Some units may have received it.');
  expect(load.paths.at(-1)).toBe('/commands/templates/results/r1');
  expect(load.polls.at(-1)).toBe(POLL_MS.live);
  const rows = root.root.findAllByType('tr').map((row) => text(row));
  expect(rows.find((one) => one.includes('Van 2'))).toContain('Outcome pending');
  expect(rows.find((one) => one.includes('Van 3'))).toContain('Outcome pending');

  load.data = {
    ...pending,
    targets: pending.targets.map((one) =>
      one.unitId === 'u1'
        ? one
        : { ...one, commandId: 'cmd-2', state: 'failed', error: 'No answer after 3 tries' },
    ),
  };
  await act(async () => {
    root.update(<GroupCommandDialog group={group} template={template} onClose={() => {}} />);
    await Promise.resolve();
  });
  expect(load.polls.at(-1)).toBeUndefined();
  act(() => root.unmount());
});

it('reads a lost run again every live poll until it appears, without sending again by itself', async () => {
  vi.useFakeTimers();
  try {
    const root = await open();
    post.mockResolvedValue(check);
    post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
    get.mockRejectedValueOnce(new Error('still unreachable'));
    await act(async () => {
      button(root, 'Send to 2')!.props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(body(root)).toContain('The answer was lost. Some units may have received it.');
    const runs = () => post.mock.calls.filter(([path]) => String(path).endsWith('/run'));
    expect(runs()).toHaveLength(1);

    get.mockResolvedValueOnce(run);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(get).toHaveBeenCalledTimes(2);
    expect(body(root)).toContain('The answer was lost. Some units may have received it.');
    expect(body(root)).toContain('Van 1');
    expect(button(root, 'Send to 2')).toBeUndefined();
    expect(runs()).toHaveLength(1);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('sends again under the same id and the newest check when a failed send left no run', async () => {
  vi.useFakeTimers();
  try {
    const root = await open();
    const answers: (Error | CommandTemplateRun)[] = [new ApiError(500, 'it was rolled back'), run];
    // Van 1 can no longer take it by the time the person sends again.
    const newest = { ...check, receivesNow: [], refused: [...check.refused, ...check.receivesNow] };
    post.mockImplementation(async (path: string) => {
      if (path.endsWith('/check')) return newest;
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    });
    get.mockRejectedValue(new ApiError(404, 'no such submission'));
    await act(async () => {
      button(root, 'Send to 2')!.props.onClick();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(body(root)).toContain('The answer was lost. Some units may have received it.');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });

    expect(button(root, 'Send to 1')?.props.disabled).toBe(false);
    await act(async () => {
      button(root, 'Send to 1')!.props.onClick();
      await vi.advanceTimersByTimeAsync(0);
    });
    const [first, second] = post.mock.calls.flatMap(([path, sent]) =>
      String(path).endsWith('/run') ? [sent as Record<string, unknown>] : [],
    );
    expect(second!.id).toBe(first!.id);
    expect(first!.checkedReceiverIds).toEqual(['u1', 'u2']);
    expect(second!.checkedReceiverIds).toEqual(['u2']);
    expect(root.root.findAllByType('tr').length).toBeGreaterThan(0);
    expect(body(root)).not.toContain('The answer was lost.');
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('tells a closed window the receipt for all, some and no units receiving the command', async () => {
  const all: CommandTemplateRun = {
    ...run,
    targets: [
      target('u1', 'Van 1', { commandId: 'cmd-1', state: 'sent' }),
      target('u2', 'Van 2', { commandId: 'cmd-2', state: 'answered', reply: 'ok' }),
    ],
  };
  const mixed: CommandTemplateRun = {
    ...run,
    targets: [
      target('u1', 'Van 1', { commandId: 'cmd-1', state: 'queued' }),
      target('u2', 'Van 2', { error: 'The gateway is away.', state: 'failed' }),
      target('u3', 'Van 3', {
        compatible: false,
        refusal: 'Van 3 is model Other. No command was sent.',
      }),
    ],
  };
  const none: CommandTemplateRun = {
    ...run,
    targets: [
      target('u1', 'Van 1', { error: 'The gateway is away.', state: 'failed' }),
      target('u2', 'Van 2', { error: 'The gateway is away.', state: 'failed' }),
      target('u3', 'Van 3', {
        compatible: false,
        refusal: 'Van 3 is model Other. No command was sent.',
      }),
    ],
  };
  const cases: [CommandTemplateRun, string, boolean][] = [
    [all, 'Sent to the group.', false],
    [mixed, 'Queued for 1, not received by 2.', false],
    [none, 'No unit received it: 3 units refused or failed.', true],
  ];
  for (const [answer, text, failed] of cases) {
    let settle!: (value: unknown) => void;
    const root = await open();
    post.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    act(() => {
      button(root, 'Send to 2')!.props.onClick();
    });
    act(() => root.unmount());
    await act(async () => {
      settle(answer);
      await Promise.resolve();
      await Promise.resolve();
    });
    const said = `Restart after service, North depot: ${text}`;
    if (failed) expect(say).toHaveBeenCalledWith(said, { failed: true });
    else expect(say).toHaveBeenCalledWith(said);
    say.mockReset();
  }
});

it('tells a closed window when the send itself was refused', async () => {
  let reject!: (error: Error) => void;
  const root = await open();
  post.mockImplementationOnce(
    () =>
      new Promise((_, rejectOne) => {
        reject = rejectOne;
      }),
  );
  act(() => {
    button(root, 'Send to 2')!.props.onClick();
  });
  act(() => root.unmount());
  await act(async () => {
    reject(new ApiError(409, 'not today'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(say).toHaveBeenCalledWith('Restart after service, North depot: not today', {
    failed: true,
  });
});

it('shows statuses failed first after sending and removes only the queued commands', async () => {
  const cancelled = command({
    id: 'cmd-1',
    vehicleId: 'u1',
    state: 'cancelled',
    error: null,
    template: { id: template.id, name: template.name },
    group,
  });
  const root = await open();
  post.mockResolvedValueOnce(run).mockResolvedValueOnce(cancelled);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  const runCall = post.mock.calls.find((call) => call[0] === '/commands/templates/t1/run')!;
  expect(runCall[1]).toMatchObject({
    kind: 'group',
    groupId: 'g1',
    revision: 3,
    checkedUnitIds: ['u1', 'u2', 'u3'],
    checkedReceiverIds: ['u1', 'u2'],
    id: expect.any(String),
  });
  expect(
    root.root.findByProps({ 'aria-label': 'Restart after service, North depot' }),
  ).toBeTruthy();
  expect(body(root)).not.toContain('Send “Restart after service” to the whole group North depot?');
  const rows = root.root.findAllByType('tr').map((row) => text(row));
  expect(rows[1]).toContain('Van 2');
  expect(rows[1]).toContain('Failed');
  expect(rows[2]).toContain('Van 3');
  expect(rows[2]).toContain('Refused');
  expect(rows[3]).toContain('Van 1');
  expect(rows[3]).toContain('Queued');
  expect(rows[4]).toContain('Van 4');
  expect(rows[4]).toContain('Delivered');

  await act(async () => {
    button(root, 'Remove 1 queued')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(post).toHaveBeenLastCalledWith('/vehicles/u1/commands/cmd-1/cancel');
  expect(post).toHaveBeenCalledTimes(3);
  expect(body(root)).toContain('Removed');
  expect(button(root, 'Remove 1 queued')).toBeUndefined();
  act(() => root.unmount());
});

it('reads one run while a command is open, follows fresh statuses and stops polling when settled', async () => {
  const twoQueued: CommandTemplateRun = {
    ...run,
    targets: run.targets.map((one) =>
      one.unitId === 'u4' ? { ...one, state: 'queued', reply: null } : one,
    ),
  };
  const root = await open();
  post.mockResolvedValueOnce(twoQueued);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(load.paths.at(-1)).toBe('/commands/templates/results/r1');
  expect(load.polls.at(-1)).toBe(POLL_MS.live);
  expect(button(root, 'Remove 2 queued')).toBeTruthy();

  load.data = {
    ...twoQueued,
    targets: twoQueued.targets.map((one) => {
      if (one.unitId === 'u1') return { ...one, state: 'answered', reply: 'ok' };
      if (one.unitId === 'u4') return { ...one, state: 'failed', error: 'No answer after 3 tries' };
      return one;
    }),
  };
  await act(async () => {
    root.update(<GroupCommandDialog group={group} template={template} onClose={() => {}} />);
    await Promise.resolve();
  });
  const rows = root.root.findAllByType('tr').map((row) => text(row));
  const row = (unit: string) => rows.find((one) => one.includes(unit)) ?? '';
  expect(row('Van 2')).toContain('Failed');
  expect(row('Van 4')).toContain('Failed');
  expect(row('Van 1')).toContain('Delivered');
  expect(button(root, 'Remove 2 queued')).toBeUndefined();
  expect(load.polls.at(-1)).toBeUndefined();
  act(() => root.unmount());
});

it('tells the menu to read its templates again when a check answers the revision code', async () => {
  const onStale = vi.fn();
  post.mockRejectedValueOnce(
    new ApiError(
      409,
      'the template has a newer revision; read it again',
      undefined,
      TEMPLATE_REVISION_CONFLICT,
    ),
  );
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <GroupCommandDialog group={group} template={template} onClose={() => {}} onStale={onStale} />,
    );
  });
  expect(onStale).toHaveBeenCalledTimes(1);
  expect(body(root)).toContain('This template was changed. Close and choose it again.');
  expect(body(root)).not.toContain('the template has a newer revision; read it again');
  act(() => root.unmount());
});

it('keeps the question open and asks for fresh templates when the send answers the revision code', async () => {
  const onStale = vi.fn();
  post.mockResolvedValueOnce(check);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <GroupCommandDialog group={group} template={template} onClose={() => {}} onStale={onStale} />,
    );
  });
  post.mockRejectedValueOnce(
    new ApiError(
      409,
      'the template has a newer revision; read it again',
      undefined,
      TEMPLATE_REVISION_CONFLICT,
    ),
  );
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const sent = post.mock.calls.filter((call) => call[0] === '/commands/templates/t1/run');
  expect(sent).toHaveLength(1);
  expect(onStale).toHaveBeenCalledTimes(1);
  expect(body(root)).toContain('This template was changed. Close and choose it again.');
  expect(body(root)).not.toContain('the template has a newer revision; read it again');
  expect(button(root, 'Send to 2')?.props.disabled).toBe(false);
  act(() => root.unmount());
});

it('reads a template that changed on an older server, which sends no code, by its words', async () => {
  const onStale = vi.fn();
  post.mockRejectedValueOnce(new ApiError(409, 'this template was changed; read its new revision'));
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <GroupCommandDialog group={group} template={template} onClose={() => {}} onStale={onStale} />,
    );
  });
  expect(onStale).toHaveBeenCalledTimes(1);
  expect(body(root)).toContain('This template was changed. Close and choose it again.');
  expect(body(root)).not.toContain('this template was changed; read its new revision');
  act(() => root.unmount());
});

it('shows another conflict’s own words even when they match the old template sentence', async () => {
  const root = await open();
  post.mockRejectedValueOnce(
    new ApiError(
      409,
      'this template was changed; read its new revision',
      undefined,
      'group_members_conflict',
    ),
  );
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(body(root)).toContain('this template was changed; read its new revision');
  expect(body(root)).not.toContain('This template was changed. Close and choose it again.');
  act(() => root.unmount());
});

it('shows an older server’s uncoded refusal in its own words when it is not the template sentence', async () => {
  post.mockRejectedValueOnce(
    new ApiError(409, 'the group changed since the check; check it again'),
  );
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<GroupCommandDialog group={group} template={template} onClose={() => {}} />);
  });
  expect(body(root)).toContain('the group changed since the check; check it again');
  expect(body(root)).not.toContain('This template was changed. Close and choose it again.');
  act(() => root.unmount());
});

it('shows what to do when reading the run fails with a changed template', async () => {
  const root = await open();
  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  load.error = 'this template was changed; read its new revision';
  await act(async () => {
    root.update(<GroupCommandDialog group={group} template={template} onClose={() => {}} />);
    await Promise.resolve();
  });
  expect(body(root)).toContain('This template was changed. Close and choose it again.');
  expect(body(root)).not.toContain('this template was changed; read its new revision');
  act(() => root.unmount());
});

it('sends once when Send is clicked twice before the answer comes back', async () => {
  let settle!: (value: unknown) => void;
  const root = await open();
  post.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
  await act(async () => {
    const send = button(root, 'Send to 2')!;
    send.props.onClick();
    send.props.onClick();
    await Promise.resolve();
  });
  expect(post.mock.calls.filter((call) => call[0] === '/commands/templates/t1/run')).toHaveLength(
    1,
  );
  await act(async () => {
    settle(run);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(body(root)).toContain('Van 1');
  act(() => root.unmount());
});

it('stops polling the check and a lost run once the window is closed', async () => {
  vi.useFakeTimers();
  try {
    const root = await open();
    expect(post).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live * 3);
    });
    expect(post).toHaveBeenCalledTimes(1);

    const second = await open();
    post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
    get.mockRejectedValueOnce(new Error('still unreachable'));
    await act(async () => {
      button(second, 'Send to 2')!.props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(get).toHaveBeenCalledTimes(1);
    act(() => second.unmount());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live * 3);
    });
    expect(get).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
