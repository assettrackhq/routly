import { useState } from 'react';
import { can } from '@/access';
import {
  ApiError,
  api,
  type Me,
  type People,
  type ReportSchedule,
  type ReportScheduleBody,
  type ReportScheduleRuns,
  type Settings,
  useLoad,
  useSend,
} from '@/api';
import { Button, CloseButton } from '@/components/ui/button';
import { FailedState, Skeletons } from '@/components/ui/feedback';
import { Confirm } from '@/components/ui/modal';
import { Problem } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';
import { ReportScheduleForm } from './Form';
import { ReportScheduleHistory } from './History';
import { cadenceText, personText, runStateText, wallClock, weekdayText } from './labels';

type ScheduleAnswer = { schedule: ReportSchedule | null };

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 border-b border-border px-4 py-2 text-label last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function Schedules({
  reportId,
  me,
  onClose,
}: {
  reportId: string;
  me: Me;
  onClose?: () => void;
}) {
  const path = `/reports/saved/${reportId}/schedule`;
  const saved = useLoad<ScheduleAnswer>(path, undefined, undefined, async (requestPath) => {
    try {
      return await api.get<ScheduleAnswer>(requestPath);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) return { schedule: null };
      throw cause;
    }
  });
  const schedule = saved.data?.schedule ?? null;
  const history = useLoad<ReportScheduleRuns>(schedule ? `${path}/runs` : null);
  const people = useLoad<People>('/users');
  const config = useLoad<Settings>('/settings');
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { send, busy, error } = useSend();
  const mayWrite = can(me, 'report.save');

  async function write(action: () => Promise<unknown>, close = false) {
    const answer = await send(action);
    if (!answer) return false;
    saved.reload();
    history.reload();
    if (close) setEditing(false);
    return true;
  }

  const heading = (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-heading font-medium">{m.reports_title_schedule_schedules()}</h3>
      {onClose ? <CloseButton className="lg:hidden" onClose={onClose} /> : null}
    </div>
  );
  const pane = (content: React.ReactNode) => (
    <div className="grid gap-5 border-t border-border pt-5" data-testid="report-schedules">
      {heading}
      {content}
    </div>
  );

  if (saved.loading || ((people.loading || config.loading) && (!schedule || editing)))
    return pane(<Skeletons n={3} />);
  const failed = saved.error ?? (schedule ? history.error : null) ?? people.error ?? config.error;
  if (failed)
    return pane(
      <FailedState
        title={m.reports_title_schedule_schedules()}
        error={failed}
        onRetry={() => {
          saved.reload();
          people.reload();
          config.reload();
          history.reload();
        }}
      />,
    );
  if (!people.data || !config.data) return pane(<Skeletons n={3} />);

  const names = new Map(people.data.users.map((one) => [one.id, one]));
  const recipients = schedule?.recipientIds ?? [];
  const zone = config.data.timezone;
  const last = history.data?.runs.find((one) => one.id === schedule?.lastRunId);
  const pauseResume = () => {
    if (!schedule) throw new Error(m.common_error_save());
    return api.put(path, {
      cadence: schedule.cadence,
      atTime: schedule.atTime,
      ...(schedule.cadence === 'weekly' ? { dayOfWeek: schedule.dayOfWeek ?? 1 } : {}),
      ...(schedule.cadence === 'monthly' ? { dayOfMonth: schedule.dayOfMonth ?? 1 } : {}),
      zone,
      recipientIds: recipients,
      enabled: !schedule.enabled,
    });
  };
  return (
    <div className="grid gap-5 border-t border-border pt-5" data-testid="report-schedules">
      {heading}
      {schedule && !editing ? (
        <section data-testid="schedule-summary">
          <dl className="overflow-hidden rounded-md border border-border bg-card">
            <Detail label={m.reports_table_schedule_next_wall_clock()}>
              {schedule.enabled && schedule.nextWall
                ? wallClock(schedule.nextWall, schedule.zone)
                : m.reports_text_schedule_not_scheduled()}
            </Detail>
            <Detail label={m.reports_field_schedule_cadence()}>
              {cadenceText(schedule.cadence)} {schedule.atTime}
              {schedule.cadence === 'weekly'
                ? ` · ${weekdayText(schedule.dayOfWeek ?? 1)}`
                : schedule.cadence === 'monthly'
                  ? ` · ${m.reports_text_schedule_monthday({ day: schedule.dayOfMonth ?? 1 })}`
                  : ''}{' '}
              ({schedule.zone})
            </Detail>
            <Detail label={m.reports_table_schedule_last_wall_clock()}>
              {last ? wallClock(last.wall, last.zone) : m.reports_text_schedule_never_run()}
              {schedule.lastStatus ? ` · ${runStateText(schedule.lastStatus)}` : ''}
            </Detail>
            <Detail label={m.reports_table_schedule_acting_as()}>
              {schedule.principalName} ·{' '}
              {names.has(schedule.principalId)
                ? m.reports_term_schedule_active()
                : m.reports_term_schedule_not_active()}
            </Detail>
            <Detail label={m.reports_field_schedule_recipients()}>
              <div className="grid gap-1">
                {recipients.length
                  ? recipients.map((id) => (
                      <span key={id}>
                        {names.has(id)
                          ? personText(names.get(id)!)
                          : m.reports_badge_schedule_person_unavailable()}
                      </span>
                    ))
                  : m.reports_text_schedule_no_recipients_while_paused()}
              </div>
            </Detail>
          </dl>
          {mayWrite ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setEditing(true)}>
                {m.common_button_edit()}
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void write(pauseResume)}>
                {schedule.enabled
                  ? m.reports_button_schedule_pause()
                  : m.reports_button_schedule_resume()}
              </Button>
              <Button size="sm" disabled={busy} onClick={() => setDeleting(true)}>
                {m.common_button_delete()}
              </Button>
            </div>
          ) : null}
          {schedule.lastError ? (
            <p className="mt-3 text-body text-danger">{schedule.lastError}</p>
          ) : null}
          <Problem error={error} />
        </section>
      ) : null}
      {!schedule || editing ? (
        <section className="grid gap-3" data-testid="schedule-editor">
          <ReportScheduleForm
            key={schedule?.updatedAt ?? 'new'}
            schedule={schedule}
            people={people.data.users}
            zone={zone}
            mailReady={config.data.mail.configured}
            mayWrite={mayWrite}
            busy={busy}
            error={error}
            onSave={(body: ReportScheduleBody) => write(() => api.put(path, body), true)}
          />
          {schedule && mayWrite ? (
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {m.common_button_back()}
            </Button>
          ) : null}
        </section>
      ) : (
        <Problem error={error} />
      )}
      <section aria-label={m.reports_title_schedule_history()}>
        <h3 className="mb-2 text-heading font-medium">{m.reports_title_schedule_history()}</h3>
        <ReportScheduleHistory
          runs={history.data?.runs ?? []}
          reportId={reportId}
          mayWrite={mayWrite}
          onRetry={() => {
            saved.reload();
            history.reload();
          }}
        />
      </section>
      <Confirm
        open={deleting}
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          void write(() => api.del(path)).then((removed) => {
            if (removed) {
              setDeleting(false);
              setEditing(false);
            }
          });
        }}
        title={m.common_dialog_delete_name({ name: m.reports_title_schedule_schedule() })}
        verb={m.common_dialog_delete_confirm()}
        body={m.reports_dialog_schedule_delete_body()}
        danger
        busy={busy}
      />
    </div>
  );
}
