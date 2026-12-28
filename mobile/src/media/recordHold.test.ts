import { describe, expect, it, vi } from 'vitest';
import { holdRecording, settleRecordings } from './recordHold';

const BASE = 'https://fleet.example.com';

describe('recording session ownership', () => {
  it('drains only the captured cookie and releases a finished owner once', async () => {
    const old = Promise.withResolvers<void>();
    const cancel = vi.fn(() => old.promise);
    const replacement = vi.fn(() => Promise.resolve());
    const release = holdRecording(BASE, 'fs_session=old', cancel);
    holdRecording(BASE, 'fs_session=new', replacement);
    let settled = false;
    const draining = settleRecordings(BASE, 'old').then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
    expect(replacement).not.toHaveBeenCalled();
    expect(settled).toBe(false);
    release();
    release();
    old.resolve();
    await draining;
    expect(settled).toBe(true);
    await settleRecordings(BASE, 'old');
    expect(cancel).toHaveBeenCalledOnce();
    await settleRecordings(BASE, 'new');
    expect(replacement).toHaveBeenCalledOnce();
  });

  it('settles after failed compensation instead of blocking the next session', async () => {
    holdRecording(BASE, 'fs_session=old', () => Promise.reject(new Error('camera unavailable')));
    await expect(settleRecordings(BASE, 'old')).resolves.toBeUndefined();
  });
});
