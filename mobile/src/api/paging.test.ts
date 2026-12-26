import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelRequests } from './client';
import { pagedReader } from './paging';

const BASE = 'https://fleet.example.com';
const fetched = vi.fn<typeof fetch>();
const page = (ids: string[], total = 4) =>
  Response.json({ drivers: ids.map((id) => ({ id })), total, page: 1, pageSize: 2 });
const ids = (rows: unknown) => (rows as { id: string }[]).map(({ id }) => id);
const pagesAsked = () =>
  fetched.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('page'));

beforeEach(() => vi.stubGlobal('fetch', fetched));
afterEach(() => {
  vi.unstubAllGlobals();
  fetched.mockReset();
  cancelRequests();
});

describe('paged reader', () => {
  it('reads first and next, stops at total, refreshes and keeps rows on a later failure', async () => {
    const lost = vi.fn();
    const reader = pagedReader(BASE, '/v1/drivers', { pageSize: 2, lost });
    fetched.mockResolvedValueOnce(page(['one', 'two']));
    await reader.first();
    expect(ids(reader.state.rows)).toEqual(['one', 'two']);
    const asked = new URL(String(fetched.mock.calls[0]?.[0]));
    expect(asked.searchParams.get('page')).toBe('1');
    expect(asked.searchParams.get('pageSize')).toBe('2');

    fetched.mockResolvedValueOnce(Response.json({ error: 'not allowed' }, { status: 403 }));
    await reader.next();
    expect(ids(reader.state.rows)).toEqual(['one', 'two']);
    expect(reader.state).toMatchObject({ page: 1, error: 'Not allowed', busy: false });
    expect(lost).not.toHaveBeenCalled();

    fetched.mockResolvedValueOnce(page(['three', 'four']));
    await reader.next();
    expect(ids(reader.state.rows)).toEqual(['one', 'two', 'three', 'four']);
    expect(reader.state).toMatchObject({ page: 2, total: 4, end: true, error: null });
    await reader.next();
    expect(fetched).toHaveBeenCalledTimes(3);

    fetched.mockResolvedValueOnce(page(['fresh'], 1));
    await reader.refresh();
    expect(ids(reader.state.rows)).toEqual(['fresh']);
    expect(reader.state).toMatchObject({ page: 1, total: 1, end: true });
  });

  it('reloads every explicitly loaded page and retries the failed reload', async () => {
    const reader = pagedReader(BASE, '/v1/drivers', { pageSize: 2 });
    fetched.mockResolvedValueOnce(page(['one', 'two'], 4));
    await reader.first();
    fetched.mockResolvedValueOnce(page(['three', 'four'], 4));
    await reader.next();
    expect(reader.state).toMatchObject({ page: 2, total: 4, end: true });
    expect(pagesAsked()).toEqual(['1', '2']);

    fetched.mockResolvedValueOnce(page(['a', 'b'], 4));
    fetched.mockResolvedValueOnce(Response.json({ error: 'not allowed' }, { status: 403 }));
    await reader.reload();
    expect(pagesAsked()).toEqual(['1', '2', '1', '2']);
    expect(ids(reader.state.rows)).toEqual(['one', 'two', 'three', 'four']);
    expect(reader.state).toMatchObject({ page: 2, total: 4, end: true, error: 'Not allowed' });

    fetched.mockResolvedValueOnce(page(['fresh-1', 'fresh-2'], 4));
    fetched.mockResolvedValueOnce(page(['fresh-3', 'fresh-4'], 4));
    await reader.retry();
    expect(pagesAsked()).toEqual(['1', '2', '1', '2', '1', '2']);
    expect(ids(reader.state.rows)).toEqual(['fresh-1', 'fresh-2', 'fresh-3', 'fresh-4']);
    expect(reader.state).toMatchObject({ page: 2, total: 4, end: true, error: null });
  });

  it('retries the same failed page for a first or next read', async () => {
    const reader = pagedReader(BASE, '/v1/drivers', { pageSize: 2 });
    fetched.mockResolvedValueOnce(Response.json({ error: 'not allowed' }, { status: 403 }));
    await reader.first();
    expect(reader.state).toMatchObject({ page: 0, error: 'Not allowed' });
    fetched.mockResolvedValueOnce(page(['one', 'two'], 4));
    await reader.retry();
    expect(pagesAsked()).toEqual(['1', '1']);
    fetched.mockResolvedValueOnce(Response.json({ error: 'not allowed' }, { status: 403 }));
    await reader.next();
    fetched.mockResolvedValueOnce(page(['three', 'four'], 4));
    await reader.retry();
    expect(pagesAsked()).toEqual(['1', '1', '2', '2']);
    expect(ids(reader.state.rows)).toEqual(['one', 'two', 'three', 'four']);
    expect(reader.state).toMatchObject({ page: 2, error: null });
  });

  it('lets a newer reload supersede an older one whose answer lands last', async () => {
    const waiting: ((answer: Response) => void)[] = [];
    fetched.mockResolvedValueOnce(page(['old'], 1));
    const reader = pagedReader(BASE, '/v1/drivers');
    await reader.first();
    fetched.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
    const older = reader.reload();
    const newer = reader.reload();
    expect(waiting).toHaveLength(2);
    expect(fetched.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    waiting[1]?.(page(['new'], 1));
    await newer;
    waiting[0]?.(page(['late'], 1));
    await older;
    expect(ids(reader.state.rows)).toEqual(['new']);
    expect(reader.state).toMatchObject({ page: 1, total: 1, busy: false, error: null });
  });

  it('drops a late answer after a newer refresh, even when fetch ignores abort', async () => {
    const waiting: ((answer: Response) => void)[] = [];
    fetched.mockImplementation(() => new Promise((resolve) => waiting.push(resolve)));
    const reader = pagedReader(BASE, '/v1/drivers');
    const old = reader.first();
    const fresh = reader.refresh();
    expect(waiting).toHaveLength(2);
    expect(fetched.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    waiting[1]?.(page(['new'], 1));
    await fresh;
    waiting[0]?.(page(['old'], 1));
    await old;
    expect(ids(reader.state.rows)).toEqual(['new']);
    expect(reader.state.busy).toBe(false);
  });

  it('cancels on the screen lifetime and ignores a late answer', async () => {
    let answer: (value: Response) => void = () => {};
    fetched.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const screen = new AbortController();
    const reader = pagedReader(BASE, '/v1/drivers', { signal: screen.signal });
    const reading = reader.first();
    screen.abort();
    expect(fetched.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    answer(page(['late'], 1));
    await reading;
    expect(reader.state.rows).toEqual([]);
    expect(reader.state.busy).toBe(false);
  });

  it('ends only its session on a 401', async () => {
    const lost = vi.fn();
    const reader = pagedReader(BASE, '/v1/drivers', { lost });
    fetched.mockResolvedValue(Response.json({ error: 'signed out' }, { status: 401 }));
    await reader.first();
    expect(lost).toHaveBeenCalledOnce();
    expect(reader.state.error).toBe('Signed out');
  });
});
