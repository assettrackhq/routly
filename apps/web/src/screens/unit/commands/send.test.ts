import { describe, expect, it, vi } from 'vitest';
import type { Unit } from '@/api';
import { useRemoval } from './send';

// A refused call: `send` says why and answers undefined.
vi.mock('@/api', () => ({
  api: { post: vi.fn() },
  useSend: () => ({ send: async () => undefined, busy: false, error: null }),
}));

describe('a refused removal', () => {
  const unit = { id: 'u1', connected: true } as Unit;

  it('asks the history again all the same', async () => {
    const done = vi.fn();
    await useRemoval(unit, done).remove('c1');
    expect(done).toHaveBeenCalledOnce();
  });
});
