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
const withQueue: CommandTemplateCheck = {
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

const check: CommandTemplateCheck = {
  ...withQueue,
  queued: withQueue.queued.map((one) => ({ ...one, removed: [], replaced: [] })),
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

it.each([
  ['a harmless command', template],
  [
    'an output switch',
    {
      ...template,
      id: 'output',
      name: 'Night mode',
      command: 'output.set' as const,
      properties: { index: 2, on: false },
    },
  ],
])('names who will and will not receive %s, and nothing else about them', async (_, shown) => {
  const onClose = vi.fn();
  const root = await open(
    {
      ...check,
      templateId: shown.id,
      templateName: shown.name,
      command: shown.command,
      properties: shown.properties,
      receivesNow: [checkUnit('u1', 'Van 1', { speed: 54 })],
    },
    shown,
    onClose,
  );
  expect(post).toHaveBeenCalledWith(`/commands/templates/${shown.id}/check`, {
    kind: 'group',
    groupId: 'g1',
    revision: 3,
  });
  // The whole window, word for word: anything about moving, dropped commands or the server's own
  // sentence fails it. The first word is the header row, which only a screen reader gets.
  expect(body(root)).toBe(
    `${shown.name}North depotUnitWill receive (2)Van 1RemoveVan 2Remove` +
      'Won’t receive (1)Van 3CancelSend',
  );
  expect(root.root.findAllByType('input')).toHaveLength(0);
  expect(button(root, 'Cancel')?.props['data-autofocus']).toBe(true);
  expect(button(root, 'Send')?.props.disabled).toBe(false);

  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Sent to 1 unit, queued for 1. Failed for Van 2.', {
    failed: true,
  });
  expect(body(root)).not.toContain('Remove 1 queued');
  act(() => root.unmount());
});

it('uses a custom command raw text as the title', async () => {
  const custom: CommandTemplate = {
    ...template,
    id: 'raw',
    name: 'Check status',
    command: 'custom',
    properties: { text: 'AT+STATUS' },
  };
  const root = await open(
    {
      ...check,
      templateId: custom.id,
      templateName: custom.name,
      command: custom.command,
      properties: custom.properties,
    },
    custom,
  );
  expect(body(root)).toBe(
    'AT+STATUSNorth depotUnitWill receive (2)Van 1RemoveVan 2Remove' +
      'Won’t receive (1)Van 3CancelSend',
  );
  expect(body(root)).not.toContain('Check status');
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
  expect(button(root, 'Send')?.props.disabled).toBe(true);
  expect(body(root)).not.toContain('Will receive');
  expect(body(root)).toContain('Won’t receive (1)Van 3');
  act(() => root.unmount());
});

it('shows a refused check and keeps Send off', async () => {
  const root = await open(
    new Error('A command template submits at most 50 units at once. Choose a smaller group.'),
  );
  expect(body(root)).toContain(
    'A command template submits at most 50 units at once. Choose a smaller group.',
  );
  expect(button(root, 'Send')?.props.disabled).toBe(true);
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
    expect(button(root, 'Send')?.props.disabled).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);

    post.mockRejectedValueOnce(new Error('The check did not answer'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(body(root)).toContain('The check did not answer');
    expect(button(root, 'Send')?.props.disabled).toBe(true);

    post.mockResolvedValueOnce(check);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });
    expect(body(root)).not.toContain('The check did not answer');
    expect(button(root, 'Send')?.props.disabled).toBe(false);
    expect(post).toHaveBeenCalledTimes(3);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('sends the checked unit ids, confirmed removals and one question id and keeps a lost answer in the window', async () => {
  const onClose = vi.fn();
  const root = await open(withQueue, template, onClose);
  expect(button(root, 'Send')!.props.disabled).toBe(true);
  act(() => root.root.findByType('input').props.onChange({ currentTarget: { checked: true } }));
  expect(button(root, 'Send')!.props.disabled).toBe(false);
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  await act(async () => {
    button(root, 'Send')!.props.onClick();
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
  expect(onClose).not.toHaveBeenCalled();
  expect(body(root)).toContain('The answer was lost. Some units may have received it.');
  expect(root.root.findByProps({ 'aria-label': 'Restart after service' })).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

it('closes with the toast when a lost run appears on the read endpoint', async () => {
  const onClose = vi.fn();
  const root = await open(check, template, onClose);
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  get.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Sent to 1 unit, queued for 1. Failed for Van 2.', {
    failed: true,
  });
  expect(body(root)).not.toContain('Outcome pending');
  // The host may not have unmounted the dialog when another key event arrives.
  await act(async () => button(root, 'Send')!.props.onClick());
  expect(post.mock.calls.filter(([path]) => String(path).endsWith('/run'))).toHaveLength(1);
  act(() => root.unmount());
});

it('sends again under the same id and the newest check when a failed send left no run', async () => {
  vi.useFakeTimers();
  try {
    const onClose = vi.fn();
    const root = await open(check, template, onClose);
    const answers: (Error | CommandTemplateRun)[] = [new ApiError(500, 'it was rolled back'), run];
    // Van 1 can no longer take it by the time the person sends again.
    const newest = { ...check, receivesNow: [], refused: [...check.refused, ...check.receivesNow] };
    post.mockImplementation(async (path: string) => {
      if (path.endsWith('/check')) return newest;
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    });
    await act(async () => {
      button(root, 'Send')!.props.onClick();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(body(root)).toContain('The answer was lost. Some units may have received it.');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live);
    });

    expect(body(root)).toContain('Will receive (1)Van 2');
    expect(button(root, 'Send')?.props.disabled).toBe(false);
    await act(async () => {
      button(root, 'Send')!.props.onClick();
      await vi.advanceTimersByTimeAsync(0);
    });
    const [first, second] = post.mock.calls.flatMap(([path, sent]) =>
      String(path).endsWith('/run') ? [sent as Record<string, unknown>] : [],
    );
    expect(second!.id).toBe(first!.id);
    expect(first!.checkedReceiverIds).toEqual(['u1', 'u2']);
    expect(second!.checkedReceiverIds).toEqual(['u2']);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith('Sent to 1 unit, queued for 1. Failed for Van 2.', {
      failed: true,
    });
    expect(get).toHaveBeenCalledWith(`/commands/templates/results/${String(first!.id)}`);
    act(() => root.unmount());
  } finally {
    vi.useRealTimers();
  }
});

it('tells a closed window the receipt for all, some and no units receiving the command', async () => {
  const all: CommandTemplateRun = {
    ...run,
    unitIds: ['u1', 'u2'],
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
    [all, 'Sent to 2 units.', false],
    [mixed, 'Queued for 1 unit. Failed for Van 2.', true],
    [none, 'Failed for Van 1, Van 2.', true],
  ];
  for (const [answer, text, failed] of cases) {
    let settle!: (value: unknown) => void;
    const root = await open();
    post.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    act(() => {
      button(root, 'Send')!.props.onClick();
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
    button(root, 'Send')!.props.onClick();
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

it('closes at once after a send with no post-send screen or bulk remove', async () => {
  const onClose = vi.fn();
  const root = await open(check, template, onClose);
  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send')!.props.onClick();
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
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Sent to 1 unit, queued for 1. Failed for Van 2.', {
    failed: true,
  });
  expect(get).not.toHaveBeenCalled();
  expect(load.paths).toEqual([]);
  // The host may not have unmounted the dialog when another key event arrives.
  await act(async () => button(root, 'Send')!.props.onClick());
  expect(post.mock.calls.filter(([path]) => String(path).endsWith('/run'))).toHaveLength(1);
  expect(button(root, 'Remove 1 queued')).toBeUndefined();
  expect(button(root, 'Remove 2 queued')).toBeUndefined();
  expect(root.root.findAllByType('table')).toHaveLength(1);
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
    button(root, 'Send')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const sent = post.mock.calls.filter((call) => call[0] === '/commands/templates/t1/run');
  expect(sent).toHaveLength(1);
  expect(onStale).toHaveBeenCalledTimes(1);
  expect(body(root)).toContain('This template was changed. Close and choose it again.');
  expect(body(root)).not.toContain('the template has a newer revision; read it again');
  expect(button(root, 'Send')?.props.disabled).toBe(false);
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
    button(root, 'Send')!.props.onClick();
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

it('sends once when Send is clicked twice before the answer comes back', async () => {
  const onClose = vi.fn();
  let settle!: (value: unknown) => void;
  const root = await open(check, template, onClose);
  post.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
  await act(async () => {
    const send = button(root, 'Send')!;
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
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(say).toHaveBeenCalledWith('Sent to 1 unit, queued for 1. Failed for Van 2.', {
    failed: true,
  });
  act(() => root.unmount());
});

it('stops polling the check once the window is closed', async () => {
  vi.useFakeTimers();
  try {
    const root = await open();
    expect(post).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS.live * 3);
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(get).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
