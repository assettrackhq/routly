import type {
  CommandTemplate,
  CommandTemplateGroupPreview,
  CommandTemplateRun,
} from '@routly/contract';
import { MemoryRouter } from 'react-router-dom';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import { GroupSaved } from './GroupSaved';

const calls = vi.hoisted(() => ({ preview: vi.fn(), run: vi.fn(), cancel: vi.fn() }));
vi.mock('./groupRun', () => ({
  previewSavedGroup: calls.preview,
  runSavedGroup: calls.run,
}));
vi.mock('@/api', async (original) => {
  const existing = await original<typeof import('@/api')>();
  return { ...existing, api: { ...existing.api, post: calls.cancel } };
});

const template: CommandTemplate = {
  id: 'saved',
  name: 'Morning reboot',
  command: 'reboot',
  protocol: 'jt808',
  profiles: ['JT board'],
  properties: {},
  revision: 2,
  ownerId: null,
  ownerName: null,
  createdBy: null,
  createdByName: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};
const queued = (id: string) => ({
  id,
  vehicleId: 'jt',
  name: 'reboot' as const,
  properties: {},
  state: 'queued' as const,
  attempts: 0,
  askedBy: 'Owner',
  template: null,
  group: null,
  removedBy: null,
  reply: null,
  error: null,
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt: null,
  sentAt: null,
  answeredAt: null,
  rttMs: null,
});
const replacing: CommandTemplateGroupPreview['units'][number]['queue'] = {
  commands: [queued('removal-2'), queued('removal-1')],
  waiting: [queued('removal-2'), queued('removal-1')],
  waitingLimit: 1,
  total: 2,
  page: 1,
  pageSize: 3,
};
const empty = { commands: [], waiting: [], waitingLimit: 100, total: 0, page: 1, pageSize: 3 };
const preview: CommandTemplateGroupPreview = {
  groupId: 'fleet',
  templateRevision: 2,
  templateName: 'Morning reboot',
  group: 'Mixed fleet',
  units: [
    {
      unitId: 'jt',
      unitName: 'JT Truck',
      protocol: 'jt808',
      compatible: true,
      refusal: null,
      delivery: 'queued',
      removalIds: ['removal-2', 'removal-1'],
      queue: replacing,
    },
    {
      unitId: 'tel',
      unitName: 'Teltonika Van',
      protocol: 'jt808',
      compatible: false,
      refusal: 'The unit does not support this command.',
      delivery: null,
      removalIds: [],
      queue: empty,
    },
  ],
  total: 2,
};
const plain = { ...preview.units[0]!, removalIds: [], queue: empty };
const target = (
  unitId: string,
  unitName: string,
  state: 'queued' | 'failed',
  error: string | null,
): CommandTemplateRun['targets'][number] => ({
  unitId,
  unitName,
  protocol: 'jt808',
  compatible: true,
  commandId: unitId,
  state,
  reply: null,
  error,
  refusal: null,
});
const submitted: CommandTemplateRun = {
  ...template,
  id: 'run',
  templateId: template.id,
  templateName: template.name,
  templateRevision: template.revision,
  groupId: 'fleet',
  unitIds: ['jt', 'failed'],
  actorId: 'owner',
  actorName: 'Owner',
  createdAt: '2026-01-01T00:00:00Z',
  targets: [
    target('jt', 'Alpha', 'queued', null),
    target('failed', 'Zulu', 'failed', 'The gateway refused it.'),
  ],
};

const dialog = async (overrides = template) => {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <MemoryRouter>
        <GroupSaved template={overrides} groupId="fleet" onClose={vi.fn()} />
      </MemoryRouter>,
    );
  });
  return root;
};
const click = (root: ReactTestRenderer, label: string) =>
  act(async () => {
    root.root
      .findAllByType('button')
      .filter((one) => one.children.includes(label))
      .at(-1)!
      .props.onClick();
  });
const checks = (root: ReactTestRenderer) =>
  root.root.findAllByType('input').filter((one) => one.props.type === 'checkbox');
const results = async () => {
  calls.preview.mockResolvedValue({ ...preview, units: [plain] });
  const page = await dialog();
  await click(page, 'Send to one unit');
  await act(async () => checks(page)[0]!.props.onChange({ currentTarget: { checked: true } }));
  await click(page, 'Send to one unit');
  await act(async () => undefined);
  return page;
};

const text = (root: ReactTestRenderer) => JSON.stringify(root.toJSON());

beforeEach(() => {
  calls.preview.mockReset().mockResolvedValue(preview);
  calls.run.mockReset().mockResolvedValue(submitted);
  calls.cancel.mockReset();
});

it('explains delivery separately from destructive confirmation', async () => {
  const page = await dialog();
  expect(
    page.root.findAllByProps({ 'aria-label': 'Queued until the device can take it' }),
  ).toHaveLength(1);
  await click(page, 'Send to one unit');
  expect(
    page.root.findAllByProps({ 'aria-label': 'Queued until the device can take it' }),
  ).toHaveLength(0);
  const first = checks(page)[0]!;
  expect(first.props.checked).toBe(false);
  await act(async () => first.props.onChange({ currentTarget: { checked: true } }));
  await click(page, 'Send to one unit');
  expect(calls.run).toHaveBeenCalledWith('saved', preview, { jt: ['removal-2', 'removal-1'] }, [
    'jt',
  ]);
});

it('keeps a zero-removal confirmation disabled and carries each exact list', async () => {
  const mixed = {
    ...preview,
    units: [...preview.units, { ...plain, unitId: 'empty', unitName: 'Empty queue' }],
  } satisfies CommandTemplateGroupPreview;
  calls.preview.mockResolvedValue(mixed);
  const page = await dialog();
  await click(page, 'Send to 2 units');
  const queueChecks = checks(page);
  expect(queueChecks[1]!.props.checked).toBe(true);
  expect(queueChecks[1]!.props.disabled).toBe(true);
  await act(async () => queueChecks[0]!.props.onChange({ currentTarget: { checked: true } }));
  await click(page, 'Send to 2 units');
  expect(calls.run).toHaveBeenLastCalledWith(
    'saved',
    mixed,
    {
      jt: ['removal-2', 'removal-1'],
      empty: [],
    },
    ['jt', 'empty'],
  );
});

it('disables sending with no compatible target and initially focuses Cancel', async () => {
  calls.preview.mockResolvedValue({ ...preview, units: [preview.units[1]!] });
  const page = await dialog();
  expect(
    page.root.findAllByType('button').find((one) => one.children.includes('Send to 0 units'))!.props
      .disabled,
  ).toBe(true);
  expect(page.root.findByProps({ children: 'Cancel' }).props['data-autofocus']).toBe(true);
});

it('asks for each output target name, independently of its queue check', async () => {
  const output = {
    ...template,
    command: 'output.set' as const,
    properties: { index: 1, on: true },
  };
  const mixed = {
    ...preview,
    units: [plain, { ...plain, unitId: 'second', unitName: 'Second truck' }],
  };
  calls.preview.mockResolvedValue(mixed);
  const page = await dialog(output);
  await click(page, 'Send to 2 units');
  const names = page.root.findAllByType('input').filter((one) => one.props.type !== 'checkbox');
  expect(names).toHaveLength(2);
  const send = () => page.root.findByProps({ children: 'Send to 2 units' });
  expect(send().props.disabled).toBe(true);
  await act(async () => names[0]!.props.onChange({ currentTarget: { value: 'JT Truck' } }));
  expect(send().props.disabled).toBe(true);
  await act(async () => names[1]!.props.onChange({ currentTarget: { value: 'Second truck' } }));
  expect(send().props.disabled).toBe(false);
});

it('orders failed before queued results', async () => {
  const page = await results();
  await act(async () => undefined);
  expect(text(page)).toContain('The gateway refused it.');
  expect(text(page).indexOf('Failed')).toBeLessThan(text(page).indexOf('Queued'));
});

it('reads a stale queue again without sending a second snapshot', async () => {
  calls.run.mockRejectedValueOnce(new ApiError(409, 'The queue changed.'));
  const page = await dialog();
  await click(page, 'Send to one unit');
  await act(async () => checks(page)[0]!.props.onChange({ currentTarget: { checked: true } }));
  await click(page, 'Send to one unit');
  await act(async () => undefined);
  expect(calls.preview).toHaveBeenCalledTimes(2);
  expect(text(page)).toContain('Queued until the device can take it');
});

it('cancels only this run’s still-queued commands', async () => {
  calls.cancel.mockResolvedValue({
    ...queued('jt'),
    state: 'cancelled',
    error: 'Cancelled by owner',
  });
  const page = await results();
  await click(page, 'Remove 1 queued');
  await click(page, 'Remove');
  await act(async () => undefined);
  expect(calls.cancel).toHaveBeenCalledTimes(1);
  expect(calls.cancel).toHaveBeenCalledWith('/vehicles/jt/commands/jt/cancel');
  expect(calls.cancel).not.toHaveBeenCalledWith('/vehicles/failed/commands/failed/cancel');
  expect(text(page)).toContain('Cancelled');
  expect(
    page.root.findAllByType('button').some((one) => one.children.includes('Remove 1 queued')),
  ).toBe(false);
});

it('keeps a successful removal when an earlier results read arrives late', async () => {
  let stale!: () => void;
  const loaded = new Promise<void>((resolve) => {
    stale = resolve;
  });
  let firstRead = true;
  calls.cancel.mockImplementation(async (path: string) => {
    if (path.includes('/cancel'))
      return {
        ...queued(path.split('/').at(-2)!),
        state: 'cancelled',
        error: 'Cancelled by owner',
      };
    if (path === 'commands/templates/results?runId=run&page=1&pageSize=50') {
      if (firstRead) {
        firstRead = false;
        await loaded;
      }
      return {
        runs: [
          {
            ...submitted,
            targets: submitted.targets.map((one) => ({
              ...one,
              state: 'queued' as const,
              error: null,
            })),
          },
        ],
      };
    }
    return [];
  });
  calls.run.mockResolvedValue({
    ...submitted,
    targets: submitted.targets.map((one) => ({ ...one, state: 'queued' as const, error: null })),
  });
  calls.preview.mockResolvedValue({ ...preview, units: [plain] });
  const page = await dialog();
  await click(page, 'Send to one unit');
  await act(async () => checks(page)[0]!.props.onChange({ currentTarget: { checked: true } }));
  await click(page, 'Send to one unit');
  await click(page, 'Remove 2 queued');
  await click(page, 'Remove');
  await act(async () => stale());
  expect(calls.cancel).toHaveBeenCalledWith('/vehicles/jt/commands/jt/cancel');
  expect(calls.cancel).toHaveBeenCalledWith('/vehicles/failed/commands/failed/cancel');
  expect(
    page.root
      .findAllByType('span')
      .filter((one) => one.children.length === 1 && one.children.includes('Queued')),
  ).toHaveLength(0);
  expect(text(page)).toContain('Removed');
});

it('keeps cancellation retry visible after a failed request', async () => {
  calls.cancel.mockRejectedValueOnce(new Error('The connection failed.'));
  const page = await results();
  await click(page, 'Remove 1 queued');
  await click(page, 'Remove');
  await act(async () => undefined);
  expect(text(page)).toContain('The connection failed.');
  calls.cancel.mockResolvedValueOnce({ ...queued('jt'), state: 'cancelled' });
  await click(page, 'Try again');
  await act(async () => undefined);
  expect(text(page)).toContain('Removed');
  expect(calls.cancel).toHaveBeenCalledTimes(2);
});
