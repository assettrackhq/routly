import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdCookie } from '@/api/client';
import { LIMITS } from '@/config/limits';
import { openLive } from './liveRequest';

const stalled = (reading?: () => void) => {
  const answer = Response.json({ error: 'gateway not ready' }, { status: 502 });
  vi.spyOn(answer, 'json').mockImplementation(() => {
    reading?.();
    return new Promise(() => {});
  });
  return answer;
};

describe('live error-body ownership uses the real client', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    holdCookie('routly.session=secret');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    holdCookie(null);
  });

  it('cancels each delivered retry body before the next attempt', async () => {
    const retryable = [502, 409].map((status) => {
      const answer = Response.json({ error: 'gateway not ready' }, { status });
      return { answer, cancel: vi.spyOn(answer.body!, 'cancel') };
    });
    const fetched = vi
      .fn()
      .mockResolvedValueOnce(retryable[0]!.answer)
      .mockResolvedValueOnce(retryable[1]!.answer)
      .mockResolvedValueOnce(Response.json({ error: 'not available' }, { status: 503 }));
    vi.stubGlobal('fetch', fetched);
    const pending = openLive('https://fleet.example.com', 'unit-1', { channel: 1 });
    const failed = pending.catch((reason: unknown) => reason);
    await vi.runAllTimersAsync();
    expect(await failed).toMatchObject({ status: 503 });
    expect(retryable[0]!.cancel).toHaveBeenCalledOnce();
    expect(retryable[1]!.cancel).toHaveBeenCalledOnce();
  });

  it('aborts a delivered response when its body outlasts the shared deadline', async () => {
    const fetched = vi.fn().mockResolvedValue(stalled());
    vi.stubGlobal('fetch', fetched);
    const pending = openLive('https://fleet.example.com', 'unit-1', { channel: 1 });
    const failed = pending.catch((reason: unknown) => reason);
    await vi.runAllTimersAsync();
    expect(await failed).toMatchObject({
      status: 0,
      message: 'The install did not answer in time.',
    });
    expect(fetched).toHaveBeenCalledTimes(LIMITS.startTries);
    expect(fetched.mock.calls.at(-1)?.[1].signal.aborted).toBe(true);
  });

  it('cancels a delivered body and never retries after its viewer leaves', async () => {
    let body!: () => void;
    const reading = new Promise<void>((resolve) => {
      body = resolve;
    });
    const fetched = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          stalled(fetched.mock.calls.length === LIMITS.startTries ? body : undefined),
        ),
      );
    vi.stubGlobal('fetch', fetched);
    const gone = new AbortController();
    const pending = openLive('https://fleet.example.com', 'unit-1', { channel: 1 }, gone.signal);
    await vi.advanceTimersByTimeAsync(LIMITS.startAgainMs * (LIMITS.startTries - 1));
    await reading;
    gone.abort();
    await expect(pending).rejects.toMatchObject({ message: 'The view was closed.' });
    expect(fetched).toHaveBeenCalledTimes(LIMITS.startTries);
    expect(fetched.mock.calls.at(-1)?.[1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
