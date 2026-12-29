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
const check: CommandTemplateCheck = {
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
) {
  if (answer instanceof Error) post.mockRejectedValueOnce(answer);
  else post.mockResolvedValueOnce(answer);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<GroupCommandDialog group={group} template={shown} onClose={() => {}} />);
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

it('sends only queued confirmed removals for every checked unit and shows the refused reason', async () => {
  const root = await open();
  post.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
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
  const rows = root.root.findAllByType('tr').map((row) => text(row));
  const refused = rows.find((one) => one.includes('Van 2'))!;
  expect(refused).toContain('Refused');
  expect(refused).toContain(
    'Its queue changed, so nothing was sent to it. Send it from the unit itself.',
  );
  expect(refused).not.toContain(changedQueue);
  const other = rows.find((one) => one.includes('Van 3'))!;
  expect(other).toContain('Van 3 is model Other, not FMB tracker. No command was sent.');
  act(() => root.unmount());
});

it('tells sent, queued and not received apart in the group receipt', () => {
  const receipt = (targets: CommandTemplateRun['targets'][number][]) =>
    receiptOf({ ...run, targets });
  const sent = () => target('s', { commandId: 's', state: 'answered', reply: 'ok' });
  const sentTwo = () => target('t', { commandId: 't', state: 'sent' });
  const queued = () => target('q', { commandId: 'q', state: 'queued' });
  const failed = () => target('f', { state: 'failed' });
  const refused = () => target('r', { compatible: false, refusal: 'no' });
  const cancelled = () => target('c', { commandId: 'c', state: 'cancelled' });
  const cases: [string, CommandTemplateRun['targets'][number][], boolean][] = [
    ['Sent to the group.', [sent(), sentTwo()], false],
    ['Queued for 1 unit.', [queued()], false],
    ['Queued for 2 units.', [queued(), queued()], false],
    ['Sent to 1 unit, queued for 1.', [sent(), queued()], false],
    ['Sent to 2 units, queued for 1.', [sent(), sentTwo(), queued()], false],
    ['Sent to 1 unit, queued for 2.', [sent(), queued(), queued()], false],
    ['Sent to 2 units, queued for 2.', [sent(), sentTwo(), queued(), queued()], false],
    ['Sent to 1 unit, not received by 1.', [sent(), failed()], false],
    ['Sent to 2 units, not received by 2.', [sent(), sentTwo(), failed(), cancelled()], false],
    ['Queued for 1, not received by 1.', [queued(), refused()], false],
    ['Queued for 2, not received by 2.', [queued(), queued(), failed(), cancelled()], false],
    ['Sent to 1 unit, queued for 1, not received by 1.', [sent(), queued(), refused()], false],
    [
      'Sent to 2 units, queued for 1, not received by 2.',
      [sent(), sentTwo(), queued(), failed(), cancelled()],
      false,
    ],
    ['No unit received it: 1 unit refused or failed.', [cancelled()], true],
    ['No unit received it: 2 units refused or failed.', [failed(), refused()], true],
  ];
  for (const [expected, targets, failedFlag] of cases) {
    const answer = receipt(targets);
    expect(answer.text).toBe(expected);
    expect(answer.failed).toBe(failedFlag);
  }
});

it('hides the lost warning once every unit in the table has a final state', async () => {
  const root = await open();
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  get.mockResolvedValueOnce({
    ...run,
    targets: [
      target('u1', { commandId: 'cmd-1', state: 'answered', reply: 'ok' }),
      target('u2', { compatible: false, refusal: changedQueue }),
    ],
  });
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(body(root)).not.toContain('The answer was lost. Some units may have received it.');
  expect(body(root)).toContain('Van 1');
  act(() => root.unmount());
});

it('keeps the lost warning while a unit in the table still waits', async () => {
  const root = await open();
  post.mockRejectedValueOnce(new Error('The console cannot reach the server.'));
  get.mockResolvedValueOnce(run);
  await act(async () => {
    button(root, 'Send to 2')!.props.onClick();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(body(root)).toContain('The answer was lost. Some units may have received it.');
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

it('names the moving units that will receive an output switch, and only for the switch', async () => {
  const output: CommandTemplate = {
    ...template,
    id: 'output',
    name: 'Night mode',
    command: 'output.set' as const,
    properties: { index: 1, on: false },
  };
  const moving: CommandTemplateCheck = {
    ...check,
    templateId: output.id,
    templateName: output.name,
    command: 'output.set',
    properties: output.properties,
    receivesNow: [unit('u1', 'Van 1', { speed: 54 })],
    queued: [unit('u2', 'Van 2', { speed: 12 }), unit('u4', 'Van 4', { speed: 0 })],
    refused: [unit('u3', 'Van 3', { speed: 80, refusal: 'Model Other, not FMB tracker' })],
  };
  const root = await open(moving, output);
  expect(body(root)).toContain('2 units that will receive it are moving.');
  const list = root.root.findByProps({ 'aria-labelledby': 'moving-units' });
  const rows = list.findAllByType('li').map((row) => text(row));
  expect(rows).toHaveLength(2);
  expect(rows.find((one) => one.includes('Van 1'))).toContain('54 km/h');
  expect(rows.find((one) => one.includes('Van 2'))).toContain('12 km/h');
  expect(text(list)).not.toContain('Van 3');
  expect(text(list)).not.toContain('Van 4');
  act(() => root.unmount());

  const one = await open(
    {
      ...moving,
      queued: [unit('u2', 'Van 2', { speed: 0 }), unit('u4', 'Van 4', { speed: 0 })],
    },
    output,
  );
  expect(body(one)).toContain('1 unit that will receive it is moving.');
  act(() => one.unmount());

  const still = await open(
    {
      ...moving,
      receivesNow: [unit('u1', 'Van 1', { speed: 0 })],
      queued: [unit('u2', 'Van 2', { speed: 0 }), unit('u4', 'Van 4', { speed: 0 })],
    },
    output,
  );
  expect(body(still)).not.toContain('that will receive it are moving.');
  expect(body(still)).not.toContain('that will receive it is moving.');
  expect(still.root.findAllByProps({ 'aria-labelledby': 'moving-units' })).toHaveLength(0);
  act(() => still.unmount());

  const restart = await open(
    { ...moving, command: template.command, properties: template.properties },
    template,
  );
  expect(body(restart)).not.toContain('that will receive it are moving.');
  expect(body(restart)).not.toContain('that will receive it is moving.');
  expect(restart.root.findAllByProps({ 'aria-labelledby': 'moving-units' })).toHaveLength(0);
  act(() => restart.unmount());
});
