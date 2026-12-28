import type {
  Dashboard,
  DashboardDefinitionIn,
  ReportRecipientOutcome,
  ReportSchedule,
  ReportScheduleBody,
  ReportScheduleRun,
  ReportTemplate,
  RunReportBody,
  SavedReport,
} from '@/api';
import { readIn, runScreen, screenShares, screens } from '../dashboards';
import { catalog } from '../fields';
import { back, DAY, me, saved, users, ymd } from '../fixtures';
import { page } from '../query';
import { runReport } from '../reports';
import { catalogue, templates } from '../templates';
import type { Body } from './index.js';
import { refusal, settings } from './settings.js';

const schedules = new Map<string, ReportSchedule>();
const scheduleRuns = new Map<string, ReportScheduleRun[]>();

/// The boundary the demo records when a schedule is first enabled. The first recipient fails so the
/// history and the retry path have something real to show.
function seededRun(schedule: ReportSchedule): ReportScheduleRun {
  const reason = 'The mail provider refused the message.';
  const recipients: ReportRecipientOutcome[] = (schedule.recipientIds ?? []).map((id, index) => {
    const user = users.find((one) => one.id === id);
    const failed = index === 0;
    return {
      userId: id,
      name: user?.name ?? 'Removed member',
      email: user?.email ?? '',
      role: user?.role ?? null,
      status: failed ? 'failed' : 'sent',
      providerAttempted: true,
      outcome: { sent: !failed, attempted: true, ...(failed ? { detail: reason } : {}) },
      ...(failed ? { error: reason } : {}),
    };
  });
  const now = new Date().toISOString();
  const wall = schedule.nextWall ?? `${ymd(0)}T${schedule.atTime}`;
  return {
    id: `${schedule.id}-run1`,
    scheduleId: schedule.id,
    reportId: schedule.reportId,
    cadence: schedule.cadence,
    zone: schedule.zone,
    boundaryKey: `${wall}/${schedule.zone}`,
    wall,
    scheduledAt: now,
    dst: 'normal',
    from: back(DAY),
    to: now,
    status: recipients.some((one) => one.status === 'failed') ? 'partial' : 'sent',
    error: null,
    subject: `Scheduled report: ${saved.find((one) => one.id === schedule.reportId)?.name ?? schedule.reportId}`,
    body: '# Scheduled report\n\nThis run was rendered by the demo fleet.',
    recipients,
    tries: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export function handleBoards(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  seg: string[],
): unknown {
  if (root === 'reports') {
    if (one === 'fields') return catalog;
    if (one === 'run') {
      const ran = runReport(body as unknown as RunReportBody);
      return 'error' in ran ? undefined : ran;
    }
    if (one === 'saved' && two && seg[3] === 'schedule') {
      const at = saved.findIndex((row) => row.id === two);
      const report = saved[at];
      if (!report) return undefined;
      const schedule = schedules.get(report.id);
      if (seg[4] === 'runs') {
        if (seg[5]) {
          if (method === 'POST' && seg[6] === 'retry') {
            const runs = scheduleRuns.get(report.id) ?? [];
            const runAt = runs.findIndex((row) => row.id === seg[5]);
            const run = runs[runAt];
            if (!run || !schedule) return undefined;
            if (run.status === 'sent')
              return refusal('This run was already sent; it is never sent again.', 409);
            const retried: ReportScheduleRun = {
              ...run,
              status: 'sent',
              error: null,
              recipients: run.recipients.map((one) =>
                one.status === 'failed'
                  ? {
                      ...one,
                      status: 'sent' as const,
                      outcome: { sent: true, attempted: true },
                      error: undefined,
                    }
                  : one,
              ),
              tries: run.tries + 1,
              updatedAt: new Date().toISOString(),
            };
            runs[runAt] = retried;
            const next: ReportSchedule = {
              ...schedule,
              lastStatus: retried.status,
              lastError: null,
              lastRunAt: retried.updatedAt,
              lastRunId: retried.id,
              updatedAt: new Date().toISOString(),
            };
            schedules.set(report.id, next);
            return { run: retried, schedule: next };
          }
          return undefined;
        }
        if (method === 'GET') return { runs: scheduleRuns.get(report.id) ?? [] };
        return undefined;
      }
      if (method === 'GET') return schedule ? { schedule } : undefined;
      if (method === 'PUT') {
        const input = body as unknown as ReportScheduleBody;
        if (input.zone && input.zone !== settings.timezone)
          return refusal('The schedule must use the organisation time zone.', 400);
        const existing = schedule;
        const now = new Date().toISOString();
        const zone = input.zone || settings.timezone;
        const enabled = input.enabled === true;
        const wall = `${ymd(0)}T${input.atTime}`;
        const made: ReportSchedule = {
          id: existing?.id ?? `sch${schedules.size + 1}`,
          reportId: report.id,
          cadence: input.cadence,
          atTime: input.atTime,
          dayOfWeek: input.cadence === 'weekly' ? (input.dayOfWeek ?? 1) : null,
          dayOfMonth: input.cadence === 'monthly' ? (input.dayOfMonth ?? 1) : null,
          zone,
          zoneSource: 'organization',
          recipientIds:
            input.recipientIds !== undefined
              ? input.recipientIds
              : (existing?.recipientIds ?? null),
          enabled,
          nextRunAt: enabled ? new Date(Date.parse(`${wall}:00Z`)).toISOString() : null,
          nextWall: enabled ? wall : null,
          nextDst: enabled ? 'normal' : null,
          lastRunAt: existing?.lastRunAt ?? null,
          lastStatus: existing?.lastStatus ?? null,
          lastError: existing?.lastError ?? null,
          lastRunId: existing?.lastRunId ?? null,
          principalId: existing?.principalId ?? me.id,
          principalName: existing?.principalName ?? me.name,
          createdBy: existing?.createdBy ?? me.id,
          createdByName: existing?.createdByName ?? me.name,
          updatedBy: me.id,
          updatedByName: me.name,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        if (!existing && !scheduleRuns.has(report.id)) {
          const run = seededRun(made);
          scheduleRuns.set(report.id, [run]);
          made.lastRunAt = run.createdAt;
          made.lastStatus = run.status;
          made.lastError = run.error;
          made.lastRunId = run.id;
        }
        schedules.set(report.id, made);
        return { schedule: made };
      }
      if (method === 'DELETE') {
        schedules.delete(report.id);
        scheduleRuns.delete(report.id);
        return { ok: true };
      }
      return undefined;
    }
    if (one === 'saved' && method === 'POST') {
      const made: SavedReport = {
        id: `sr${saved.length + 1}`,
        name: String(body.name ?? 'Report'),
        spec: body.spec as ReportTemplate,
        lastRunAt: null,
      };
      saved.push(made);
      return made;
    }
    const at = saved.findIndex((row) => row.id === two);
    const found = saved[at];
    if (one === 'saved' && two && !found) return undefined;
    if (one === 'saved' && found && method === 'PATCH') {
      const next: SavedReport = {
        ...found,
        ...(body.name === undefined ? {} : { name: String(body.name) }),
        ...(body.spec === undefined ? {} : { spec: body.spec as ReportTemplate }),
      };
      saved[at] = next;
      return next;
    }
    if (one === 'saved' && found && method === 'DELETE') {
      saved.splice(at, 1);
      return { ok: true };
    }
    if (one === 'saved') return { reports: saved };
  }

  /// A screen in somebody else's hands: the demo answers the first one, live or as a snapshot taken
  /// three days ago, so both halves of the link can be seen.
  if (root === 'shared' && two === 'open') {
    const link = screenShares.find((row) => row.token === one);
    const screen = screens.find((one) => one.id === link?.dashboardId) ?? screens[0]!;
    const ran = runScreen(screen.definition, {});
    return {
      name: screen.name,
      mode: link?.mode ?? 'live',
      widgets: ran.widgets,
      takenAt: link?.mode === 'snapshot' ? back(3 * DAY) : null,
      expiresAt: back(-4 * DAY),
    };
  }

  if (root === 'dashboards') {
    const over = {
      from: body.from as string | undefined,
      to: body.to as string | undefined,
      unitIds: Array.isArray(body.unitIds) ? (body.unitIds as string[]) : undefined,
      groupIds: Array.isArray(body.groupIds) ? (body.groupIds as string[]) : undefined,
      groupBy: typeof body.groupBy === 'string' ? body.groupBy : undefined,
    };
    /// A screen still being built is answered from the definition the console is holding, which is
    /// the one call the builder makes between keystrokes.
    if (one === 'run' && method === 'POST')
      return runScreen(body.definition as DashboardDefinitionIn, over);
    if (one === 'shares' && two) return {};
    if (one === 'shares') {
      const active = screenShares.filter(
        (l) => !l.revokedAt && Date.parse(l.expiresAt) > Date.now(),
      );
      return { ...page(screenShares, query, 'links', 100), active: active.length };
    }
    if (two === 'share') {
      const days = Number(body.days ?? settings.sharing.defaultExpiryDays);
      const mode = body.mode === 'snapshot' ? 'snapshot' : 'live';
      return {
        id: `ss${screenShares.length + 1}`,
        token: 'demo9',
        password: 'plain-heron-620',
        mode,
        url: `${location.origin}/shared/demo9`,
        expiresAt: back(-days * DAY),
      };
    }
    if (one === 'templates' && two === undefined) return catalogue;
    /// Taking a copy, which the demo does exactly as the server does: the widgets of the template
    /// with today's window stamped into each of them, kept as a screen of the person's own.
    if (one === 'templates' && method === 'POST') {
      const found = templates.find((item) => item.id === two);
      if (!found) return { error: 'no such template' };
      /// `ymd` counts back from the demo's fixed today, so zero is today and the rest is the span.
      const window = { from: ymd((found.days - 1) * DAY), to: ymd(0) };
      const definition = readIn({
        parameters: window,
        widgets: found.widgets.map((widget, index) => ({
          ...widget,
          id: `w${index + 1}`,
          ...(widget.query ? { query: { ...widget.query, window } } : {}),
        })),
      } as DashboardDefinitionIn);
      const made: Dashboard = {
        id: `d${screens.length + 1}`,
        name: found.name,
        visibility: 'install',
        definition,
        version: 1,
        createdBy: me.id,
        createdByName: me.name,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      screens.unshift(made);
      return made;
    }
    if (one === undefined && method === 'POST') {
      const made: Dashboard = {
        id: `d${screens.length + 1}`,
        name: String(body.name ?? 'Screen'),
        visibility: body.visibility === 'private' ? 'private' : 'install',
        definition: readIn(body.definition as DashboardDefinitionIn),
        version: 1,
        createdBy: me.id,
        createdByName: me.name,
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      screens.unshift(made);
      return made;
    }
    if (one === undefined) return { dashboards: screens };

    const at = screens.findIndex((row) => row.id === one);
    const found = screens[at];
    if (!found) return undefined;
    if (two === 'run' && method === 'POST') return runScreen(found.definition, over, found.name);
    if (method === 'PATCH') {
      if (body.version !== found.version)
        return refusal(
          `the dashboard "${found.name}" changed since you opened it: reload and try again`,
          409,
        );
      const next: Dashboard = {
        ...found,
        ...(body.name === undefined ? {} : { name: String(body.name) }),
        ...(body.visibility === undefined
          ? {}
          : { visibility: body.visibility === 'private' ? 'private' : 'install' }),
        ...(body.definition === undefined
          ? {}
          : { definition: readIn(body.definition as DashboardDefinitionIn) }),
        version: found.version + 1,
        updatedAt: new Date().toISOString(),
      };
      screens[at] = next;
      return next;
    }
    if (method === 'DELETE') {
      screens.splice(at, 1);
      return { ok: true };
    }
    return found;
  }

  return undefined;
}
