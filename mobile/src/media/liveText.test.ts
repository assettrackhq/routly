import { describe, expect, it } from 'vitest';
import { LIVE_SESSION_ENDED, liveFailure, playerFailure } from './liveText';

describe('live refusal explanations', () => {
  it.each([
    [409, 'offline', undefined, 'offline'],
    [409, 'quiet', undefined, 'went quiet'],
    [429, undefined, undefined, 'busy'],
    [502, undefined, undefined, 'gateway could not start'],
    [503, undefined, undefined, 'no gateway'],
  ] as const)('distinguishes status %i and fault %s', (status, fault, message, expected) => {
    expect(liveFailure(status, fault, message).toLowerCase()).toContain(expected);
  });

  it('keeps a server-supplied reason for an otherwise unclassified refusal', () => {
    expect(liveFailure(400, undefined, 'the channel is unavailable')).toBe(
      'The channel is unavailable',
    );
  });

  it('recognizes only an explicit native 401 as session expiry', () => {
    expect(playerFailure('HTTP 401 while reading playlist')).toEqual({
      error: LIVE_SESSION_ENDED,
      expired: true,
    });
    expect(playerFailure('HTTP 404 missing segment').expired).toBe(false);
  });
});
