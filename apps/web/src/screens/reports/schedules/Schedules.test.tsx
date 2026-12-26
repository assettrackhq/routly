import type { ReactElement } from 'react';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me, ReportSchedule, ReportScheduleBody, ReportScheduleRun } from '@/api';
import { Button, CloseButton } from '@/components/ui/button';
import { Confirm } from '@/components/ui/modal';
import { m } from '@/paraglide/messages.js';
import { ReportScheduleHistory } from './History';
import { Schedules } from './index';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const state = vi.hoisted(() => ({
  schedule: null as unknown,
  runs: [] as unknown[],
  mail: true,
  loading: false,
  error: null as string | null,
  form: undefined as
    | {
        mailReady: boolean;
        mayWrite: boolean;
        onSave: (body: ReportScheduleBody) => Promise<boolean>;
      }
    | undefined,
  put: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  reload: vi.fn(),
}));

vi.mock('@/api', async (original) => ({
  ...(await original<typeof import('@/api')>()),
  api: {
    ...(await original<typeof import('@/api')>()).api,
    put: state.put,
    post: state.post,
    del: state.del,
  },
  useLoad: (path: string | null) => ({
    data:
      path === '/users'
        ? {
            users: [
              { id: 'owner', name: 'Owner', email: 'owner@example.test' },
              { id: 'member', name: 'Member', email: 'member@example.test' },
            ],
          }
        : path === '/settings'
          ? { timezone: 'UTC', mail: { configured: state.mail } }
          : path?.endsWith('/runs')
            ? { runs: state.runs }
            : path
              ? state.schedule
              : null,
    error: state.error,
    loading: state.loading,
    reload: state.reload,
  }),
}));
vi.mock('./Form', () => ({
  ReportScheduleForm: (props: NonNullable<typeof state.form>) => {
    state.form = props;
    return null;
  },
}));

const me = { id: 'owner', name: 'Owner', role: 'owner' } as Me;
const body: ReportScheduleBody = {
  cadence: 'weekly',
  atTime: '09:05',
  dayOfWeek: 3,
  zone: 'UTC',
  recipientIds: ['owner'],
  enabled: true,
};
const schedule: ReportSchedule = {
  ...body,
  dayOfWeek: 3,
  zone: 'UTC',
  recipientIds: ['owner'],
  id: 'scheduled',
  reportId: 'report',
  dayOfMonth: null,
  zoneSource: 'organization',
  nextRunAt: '2026-09-02T09:05:00.000Z',
  nextWall: '2026-09-02T09:05',
  nextDst: 'normal',
  lastRunAt: null,
  lastStatus: null,
  lastError: null,
  lastRunId: null,
  principalId: 'owner',
  principalName: 'Owner',
  createdBy: 'owner',
  createdByName: 'Owner',
  updatedBy: 'owner',
  updatedByName: 'Owner',
  createdAt: '2026-09-01T09:05:00.000Z',
  updatedAt: '2026-09-01T09:05:00.000Z',
};

async function render(element: ReactElement) {
  let root: ReactTestRenderer | undefined;
  await act(async () => {
    root = create(element);
    await Promise.resolve();
  });
  if (!root) throw new Error('The schedule did not render');
  return root;
}

beforeEach(() => {
  state.schedule = { schedule: null };
  state.runs = [];
  state.mail = true;
  state.loading = false;
  state.error = null;
  state.form = undefined;
  state.put.mockReset().mockResolvedValue({ schedule });
  state.post.mockReset();
  state.del.mockReset().mockResolvedValue({ schedule: null });
  state.reload.mockReset();
});

describe('Schedules', () => {
  it('saves cadence, wall time, organization zone, current members and enabled state', async () => {
    const root = await render(createElement(Schedules, { reportId: 'report', me }));
    await act(async () => {
      await state.form?.onSave(body);
    });
    expect(state.put).toHaveBeenCalledWith('/reports/saved/report/schedule', body);
    expect(state.reload).toHaveBeenCalled();
    expect(state.form?.mailReady).toBe(true);
    await act(async () => root.unmount());
  });

  it('pauses and resumes the same schedule, including after its creator left', async () => {
    state.schedule = { schedule: { ...schedule, principalId: 'former' } };
    const root = await render(createElement(Schedules, { reportId: 'report', me }));
    const pause = root.root.findByProps({ children: m.reports_button_schedule_pause() });
    expect(JSON.stringify(root.toJSON())).toContain(m.reports_term_schedule_not_active());
    await act(async () => pause.props.onClick());
    expect(state.put).toHaveBeenLastCalledWith('/reports/saved/report/schedule', {
      cadence: 'weekly',
      atTime: '09:05',
      dayOfWeek: 3,
      zone: 'UTC',
      recipientIds: ['owner'],
      enabled: false,
    });
    await act(async () => root.unmount());
    state.schedule = { schedule: { ...schedule, enabled: false, nextRunAt: null, nextWall: null } };
    const resumed = await render(createElement(Schedules, { reportId: 'report', me }));
    await act(async () =>
      resumed.root.findByProps({ children: m.reports_button_schedule_resume() }).props.onClick(),
    );
    expect(state.put).toHaveBeenLastCalledWith('/reports/saved/report/schedule', {
      cadence: 'weekly',
      atTime: '09:05',
      dayOfWeek: 3,
      zone: 'UTC',
      recipientIds: ['owner'],
      enabled: true,
    });
    await act(async () => resumed.unmount());
  });

  it('lets a phone close its full-screen schedule pane', async () => {
    const onClose = vi.fn();
    const root = await render(createElement(Schedules, { reportId: 'report', me, onClose }));
    const close = root.root.findByType(CloseButton);
    expect(close.props.className).toBe('lg:hidden');
    await act(async () => close.props.onClose());
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
  });

  it('lets a phone leave either loading or failed schedule state', async () => {
    state.loading = true;
    const onClose = vi.fn();
    const loading = await render(createElement(Schedules, { reportId: 'report', me, onClose }));
    expect(loading.root.findByType(CloseButton).props.className).toBe('lg:hidden');
    await act(async () => loading.root.findByType(CloseButton).props.onClose());
    expect(onClose).toHaveBeenCalledOnce();
    await act(async () => loading.unmount());
    state.loading = false;
    state.error = 'The schedule request failed';
    const failed = await render(createElement(Schedules, { reportId: 'report', me, onClose }));
    await act(async () => failed.root.findByType(CloseButton).props.onClose());
    expect(onClose).toHaveBeenCalledTimes(2);
    await act(async () => failed.unmount());
  });

  it('deletes the selected schedule only after the delete confirmation', async () => {
    state.schedule = { schedule };
    const root = await render(createElement(Schedules, { reportId: 'report', me }));
    expect(root.root.findByType(Confirm).props.open).toBe(false);
    await act(async () =>
      root.root.findByProps({ children: m.common_button_delete() }).props.onClick(),
    );
    const confirmation = root.root.findByType(Confirm);
    expect(confirmation.props.open).toBe(true);
    expect(state.del).not.toHaveBeenCalled();
    await act(async () => {
      confirmation.props.onConfirm();
      await Promise.resolve();
    });
    expect(state.del).toHaveBeenCalledWith('/reports/saved/report/schedule');
    expect(root.root.findByType(Confirm).props.open).toBe(false);
    await act(async () => root.unmount());
  });

  it('refuses missing SMTP before a save and offers no retry or edit to a viewer', async () => {
    state.mail = false;
    const root = await render(createElement(Schedules, { reportId: 'report', me }));
    expect(state.form?.mailReady).toBe(false);
    expect(state.put).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    state.schedule = { schedule };
    const readOnly = await render(
      createElement(Schedules, { reportId: 'report', me: { ...me, role: 'viewer' } }),
    );
    expect(readOnly.root.findAllByType(Button)).toHaveLength(0);
    await act(async () => readOnly.unmount());
    const operator = await render(
      createElement(Schedules, { reportId: 'report', me: { ...me, role: 'operator' } }),
    );
    expect(operator.root.findAllByType(Button).length).toBeGreaterThan(0);
    await act(async () => operator.unmount());
  });

  it('never describes an empty recipient selection as every organization member', async () => {
    state.schedule = { schedule: { ...schedule, enabled: false, recipientIds: null } };
    const root = await render(createElement(Schedules, { reportId: 'report', me }));
    const html = JSON.stringify(root.toJSON());
    expect(html).toContain(m.reports_text_schedule_no_recipients_while_paused());
    expect(html).not.toContain(m.common_select_all());
    await act(async () => root.unmount());
  });
});

describe('retained delivery history', () => {
  const run: ReportScheduleRun = {
    id: 'run-one',
    scheduleId: 'scheduled',
    reportId: 'report',
    cadence: 'daily',
    zone: 'UTC',
    boundaryKey: '2026-09-02T09:05',
    wall: '2026-09-02T09:05',
    scheduledAt: '2026-09-02T09:05:00.000Z',
    dst: 'normal',
    from: '2026-08-26T00:00:00.000Z',
    to: '2026-09-02T09:05:00.000Z',
    status: 'partial',
    error: 'One recipient was refused.',
    subject: 'Weekly fleet',
    body: '## Fleet',
    tries: 1,
    createdAt: '2026-09-02T09:05:00.000Z',
    updatedAt: '2026-09-02T09:05:00.000Z',
    recipients: [
      {
        userId: 'owner',
        name: 'Owner',
        email: 'owner@example.test',
        role: 'owner',
        status: 'sent',
        providerAttempted: true,
        outcome: { sent: true, attempted: true },
      },
      {
        userId: 'member',
        name: 'Member',
        email: 'member@example.test',
        role: 'operator',
        status: 'failed',
        providerAttempted: true,
        error: 'Refused by relay',
      },
      {
        userId: 'former',
        name: 'Former',
        email: '',
        role: null,
        status: 'skipped',
        providerAttempted: false,
      },
    ],
  };

  it('hides retry from a viewer with a retryable retained run', async () => {
    state.schedule = { schedule };
    state.runs = [run];
    const root = await render(
      createElement(Schedules, { reportId: 'report', me: { ...me, role: 'viewer' } }),
    );
    expect(JSON.stringify(root.toJSON())).toContain(run.subject);
    expect(root.root.findAllByType(Button)).toHaveLength(0);
    await act(async () => root.unmount());
  });

  it('shows actual outcomes and retries only the same failed run', async () => {
    state.post.mockResolvedValue({ run: { ...run, tries: 2, status: 'sent' }, schedule });
    const root = await render(
      createElement(ReportScheduleHistory, {
        runs: [run],
        reportId: 'report',
        onRetry: state.reload,
        mayWrite: true,
      }),
    );
    const html = JSON.stringify(root.toJSON());
    expect(html).toContain(run.error);
    expect(html).not.toContain(m.common_error_save());
    expect(html).toContain(m.reports_badge_schedule_not_delivered());
    expect(html).toContain('Refused by relay');
    await act(async () =>
      root.root
        .findByProps({ 'aria-label': m.reports_button_schedule_retry_run({ id: run.id }) })
        .props.onClick(),
    );
    expect(state.post).toHaveBeenCalledWith(
      '/reports/saved/report/schedule/runs/run-one/retry',
      {},
    );
    expect(JSON.stringify(root.toJSON())).toContain('2');
    expect(state.reload).toHaveBeenCalled();
    await act(async () => root.unmount());
  });
});
