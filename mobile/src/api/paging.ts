import { LIMITS } from '@/config/limits';
import { ApiError, call } from './client';
import type { Answer, Params, Query, Readable } from './schema';

type HasPage<P extends Readable> = 'page' extends keyof Query<P, 'get'>
  ? 'pageSize' extends keyof Query<P, 'get'>
    ? Answer<P, 'get'> extends { total: number }
      ? P
      : never
    : never
  : never;

/** Every readable route whose contract has both paging inputs and a total. */
export type PagedRoute = { [P in Readable]: HasPage<P> }[Readable];
type Row<A> = {
  [K in keyof A]: A[K] extends (infer One)[] ? One : never;
}[keyof A];
type Rows<P extends PagedRoute> = Row<Answer<P, 'get'>>[];

export interface PagedState<P extends PagedRoute> {
  rows: Rows<P>;
  page: number;
  total: number | null;
  end: boolean;
  busy: boolean;
  error: string | null;
}

export interface PagedOptions<P extends PagedRoute> {
  params?: Params<P, 'get'>;
  query?: Omit<
    Partial<Record<keyof Query<P, 'get'>, string | number | undefined>>,
    'page' | 'pageSize'
  >;
  pageSize?: number;
  /** The screen's lifetime. Signing out also cancels the shared transport underneath it. */
  signal?: AbortSignal;
  /** The same session boundary as every other mobile read; a refusal is not a lost session. */
  lost?: () => void;
}

export interface PagedReader<P extends PagedRoute> {
  readonly state: PagedState<P>;
  first: () => Promise<void>;
  next: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Re-reads every page currently loaded, keeping the explicit page count. */
  reload: () => Promise<void>;
  /** Repeats the request that failed, or the current page when nothing has failed yet. */
  retry: () => Promise<void>;
  cancel: () => void;
}

/**
 * The list owns its already-shown rows while a later page or refresh is out. Every operation
 * supersedes the previous one, so even a fetch that ignores AbortSignal cannot land out of order.
 */
export function pagedReader<P extends PagedRoute>(
  base: string,
  path: P,
  options: PagedOptions<P> = {},
  changed: (state: PagedState<P>) => void = () => {},
): PagedReader<P> {
  let state: PagedState<P> = {
    rows: [],
    page: 0,
    total: null,
    end: false,
    busy: false,
    error: null,
  };
  let sequence = 0;
  let inflight: AbortController | null = null;
  let failed: { kind: 'read'; page: number; append: boolean } | { kind: 'reload' } | null = null;

  const publish = (next: Partial<PagedState<P>>) => {
    state = { ...state, ...next };
    changed(state);
  };
  const cancel = () => {
    sequence += 1;
    inflight?.abort();
    inflight = null;
    if (state.busy) publish({ busy: false });
  };
  options.signal?.addEventListener('abort', cancel, { once: true });

  const fetchPage = async (page: number, signal: AbortSignal) => {
    const answer = await call(base, 'get', path, {
      params: options.params,
      query: {
        ...options.query,
        page,
        pageSize: options.pageSize ?? LIMITS.pageSize,
      } as Partial<Record<keyof Query<P, 'get'>, string | number | undefined>>,
      signal,
    });
    const record = answer as Record<string, unknown>;
    const rows = Object.values(record).find(Array.isArray) as Rows<P> | undefined;
    if (!rows || typeof record.total !== 'number') {
      throw new ApiError(0, 'The install returned an unreadable page.');
    }
    return { rows, total: record.total };
  };

  const fail = (reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) options.lost?.();
    publish({ error: reason instanceof Error ? reason.message : String(reason) });
  };

  const read = async (page: number, append: boolean) => {
    if (options.signal?.aborted) return;
    inflight?.abort();
    const mine = new AbortController();
    inflight = mine;
    const run = ++sequence;
    failed = null;
    publish({ busy: true, error: null });
    try {
      const answer = await fetchPage(page, mine.signal);
      if (mine.signal.aborted || run !== sequence) return;
      const shown = append ? [...state.rows, ...answer.rows] : answer.rows;
      publish({
        rows: shown,
        page,
        total: answer.total,
        end: shown.length >= answer.total,
      });
    } catch (reason) {
      if (mine.signal.aborted || run !== sequence) return;
      failed = { kind: 'read', page, append };
      fail(reason);
    } finally {
      if (run === sequence) {
        inflight = null;
        if (state.busy) publish({ busy: false });
      }
    }
  };

  const reload = async () => {
    if (options.signal?.aborted) return;
    inflight?.abort();
    const mine = new AbortController();
    inflight = mine;
    const run = ++sequence;
    const asked = Math.max(1, state.page);
    failed = null;
    publish({ busy: true, error: null });
    try {
      const rows: Rows<P> = [];
      let total = 0;
      for (let page = 1; page <= asked; page += 1) {
        const answer = await fetchPage(page, mine.signal);
        if (mine.signal.aborted || run !== sequence) return;
        rows.push(...answer.rows);
        total = answer.total;
      }
      if (mine.signal.aborted || run !== sequence) return;
      publish({ rows, page: asked, total, end: rows.length >= total });
    } catch (reason) {
      if (mine.signal.aborted || run !== sequence) return;
      failed = { kind: 'reload' };
      fail(reason);
    } finally {
      if (run === sequence) {
        inflight = null;
        if (state.busy) publish({ busy: false });
      }
    }
  };

  const first = () => read(1, false);
  const retry = () => {
    if (options.signal?.aborted) return Promise.resolve();
    if (failed?.kind === 'read') return read(failed.page, failed.append);
    if (failed?.kind === 'reload') return reload();
    return state.page === 0 ? first() : reload();
  };
  return {
    get state() {
      return state;
    },
    first,
    next: () => (state.busy || state.end ? Promise.resolve() : read(state.page + 1, true)),
    refresh: first,
    reload,
    retry,
    cancel,
  };
}
