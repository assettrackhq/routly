import type { ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UnitCard } from '@/api/schema';
import { noteCard, reportCard, sensorCard, videoCard } from './fixtures';
import { useUnitViewRun } from './useUnitViewRun';

const probe = vi.hoisted(() => ({
  access: 'ready' as 'ready' | 'denied' | 'unavailable' | 'loading',
  requests: [] as {
    method: string;
    path: string;
    body?: unknown;
    resolve: (answer: unknown) => void;
    reject: (error: Error) => void;
  }[],
  lost: vi.fn(),
}));
vi.mock('@/api/client', () => ({
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
      public cancelled = false,
    ) {
      super(message);
    }
  },
  call: (_base: string, method: string, path: string, options: { body?: unknown }) => {
    if (method !== 'get' && !(method === 'post' && path === '/v1/dashboards/run')) {
      throw new Error(`Read-only unit views must not ${method} ${path}`);
    }
    return new Promise((resolve, reject) =>
      probe.requests.push({ method, path, ...options, resolve, reject }),
    );
  },
  lost: vi.fn(),
}));
vi.mock('@/api/session', () => ({
  useSession: () => ({ base: 'https://fleet.test', lost: probe.lost }),
}));
vi.mock('@/api/access', () => ({
  accessDecision: (_access: unknown, action: string) =>
    probe.access === 'ready'
      ? { state: 'ready', message: null }
      : probe.access === 'loading'
        ? { state: 'loading', message: null }
        : { state: probe.access, message: `This card needs ${action}.` },
  useAccess: () => ({ can: () => probe.access === 'ready', error: null, loading: false }),
}));

function Probe({
  card,
  children,
}: {
  card: UnitCard;
  children: (answer: ReturnType<typeof useUnitViewRun>) => ReactNode;
}) {
  return children(useUnitViewRun(card, ['u1'], ['g1']));
}
async function mounted(card: UnitCard) {
  let question: ReturnType<typeof useUnitViewRun> | undefined;
  let renderer!: ReturnType<typeof create>;
  const element = () => (
    <Probe card={card}>
      {(answer) => {
        question = answer;
        return null;
      }}
    </Probe>
  );
  await act(async () => {
    renderer = create(element());
    await Promise.resolve();
  });
  return {
    question: () => question!,
    unmount: () => renderer.unmount(),
    access: async (state: typeof probe.access) => {
      probe.access = state;
      await act(async () => {
        renderer.update(element());
        await Promise.resolve();
      });
    },
    update: async (next: UnitCard) => {
      await act(async () => {
        renderer.update(
          <Probe card={next}>
            {(answer) => {
              question = answer;
              return null;
            }}
          </Probe>,
        );
        await Promise.resolve();
      });
    },
  };
}

beforeEach(() => {
  probe.requests = [];
  probe.access = 'ready';
  probe.lost.mockClear();
});

describe('unit-view draft runner', () => {
  it('runs each card without a dashboard save or unit-view PUT', async () => {
    const screen = await mounted(reportCard());
    const request = probe.requests[0];
    expect(probe.requests).toHaveLength(1);
    expect(request?.method).toBe('post');
    expect(request?.path).toBe('/v1/dashboards/run');
    expect(request?.body).toEqual({
      definition: {
        cards: [reportCard()],
        parameters: { range: '7d', unitIds: ['u1'], groupIds: ['g1'] },
      },
      range: '7d',
      unitIds: ['u1'],
      groupIds: ['g1'],
    });
    expect(request).not.toHaveProperty('body.definition.name');
    await act(async () => {
      request?.resolve({
        widgets: [
          { id: 'report', view: { kind: 'table' }, answer: { columns: [], rows: [], credits: [] } },
        ],
      });
      await Promise.resolve();
    });
    expect(screen.question().answer?.view.kind).toBe('table');
    expect(
      probe.requests.every((one) => one.method === 'post' && one.path === '/v1/dashboards/run'),
    ).toBe(true);
  });

  it('reports the card’s own missing saved report', async () => {
    const screen = await mounted(reportCard());
    await act(async () => {
      probe.requests[0]?.resolve({
        widgets: [
          {
            id: 'report',
            view: { kind: 'table' },
            answer: null,
            error: 'Saved report gone is missing.',
          },
        ],
      });
      await Promise.resolve();
    });
    expect(screen.question()).toMatchObject({
      answer: null,
      error: 'Saved report gone is missing.',
    });
  });

  it('reports an omitted card rather than leaving an empty successful result', async () => {
    const screen = await mounted(reportCard());
    await act(async () => {
      probe.requests[0]?.resolve({
        widgets: [{ id: 'another-card', view: { kind: 'table' }, answer: null }],
      });
      await Promise.resolve();
    });
    expect(screen.question().answer).toBeNull();
    expect(screen.question().error).toBe(
      'The install returned no answer for this card. Check its saved report in the console.',
    );
    expect(screen.question().loading).toBe(false);
  });

  it('isolates an HTTP report failure without replacing it with a native card', async () => {
    const { ApiError } = await import('@/api/client');
    const screen = await mounted(reportCard());
    await act(async () => {
      probe.requests[0]?.reject(new ApiError(500, 'The report service is unavailable.'));
      await Promise.resolve();
    });
    expect(screen.question()).toMatchObject({
      answer: null,
      error: 'The report service is unavailable.',
      loading: false,
    });
  });

  it('ends a later expired session but preserves cancellation and other local card failures', async () => {
    const { ApiError } = await import('@/api/client');
    const screen = await mounted(reportCard());
    await act(async () => {
      probe.requests[0]?.reject(new ApiError(401, 'Session expired'));
      await Promise.resolve();
    });
    expect(probe.lost).toHaveBeenCalledOnce();
    expect(screen.question().error).toBe('Session expired');
    await act(async () => screen.unmount());
  });

  it('withdraws an old answer as soon as a saved definition changes under the same key', async () => {
    const screen = await mounted(reportCard());
    await act(async () =>
      probe.requests[0]?.resolve({
        widgets: [{ id: 'report', view: { kind: 'text', text: 'Old distance' }, answer: null }],
      }),
    );
    const next: UnitCard = {
      ...reportCard(),
      config: {
        ...reportCard().config,
        widget: {
          ...reportCard().config.widget!,
          query: { source: 'fuel', columns: ['fuel'], window: { from: '', to: '' } },
        },
      },
    };
    await screen.update(next);
    expect(screen.question()).toMatchObject({ answer: null, error: null, loading: true });
    expect(probe.requests).toHaveLength(2);
    expect(probe.requests[1]?.body).toEqual({
      definition: {
        cards: [next],
        parameters: { range: '7d', unitIds: ['u1'], groupIds: ['g1'] },
      },
      range: '7d',
      unitIds: ['u1'],
      groupIds: ['g1'],
    });
  });

  it('does not run reports for denied or locally rendered cards', async () => {
    probe.access = 'denied';
    const screen = await mounted(noteCard());
    expect(screen.question().permission).toContain('report.run');
    expect(screen.question().answer).toBeNull();
    expect(probe.requests).toEqual([]);
  });

  it('skips sensor and retained-query native cards without probing the report service', async () => {
    const local = await mounted(sensorCard());
    expect(local.question()).toMatchObject({ answer: null, error: null, permission: null });
    expect(probe.requests).toEqual([]);
    await mounted(sensorCard('query', true));
    await mounted({
      ...videoCard(),
      config: { ...videoCard().config, widget: reportCard().config.widget },
    });
    expect(probe.requests).toEqual([]);
  });

  it('withdraws a loaded report and continues with a pending request when access returns', async () => {
    const screen = await mounted(reportCard());
    await act(async () => {
      probe.requests[0]?.resolve({
        widgets: [
          { id: 'report', view: { kind: 'text', text: 'Read before denial' }, answer: null },
        ],
      });
      await Promise.resolve();
    });
    expect(screen.question().answer?.view.text).toBe('Read before denial');
    await screen.access('denied');
    expect(screen.question()).toMatchObject({ answer: null, error: null });
    expect(screen.question().permission).toContain('report.run');
    expect(probe.requests).toHaveLength(1);
    await screen.access('ready');
    expect(probe.requests).toHaveLength(2);
    await act(async () => {
      probe.requests[1]?.resolve({
        widgets: [{ id: 'report', view: { kind: 'note', text: 'Granted' }, answer: null }],
      });
      await Promise.resolve();
    });
    expect(screen.question().answer?.view.text).toBe('Granted');
  });
});
