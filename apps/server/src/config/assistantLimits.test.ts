import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('parses the Ask timeout only when a connected request uses it', async () => {
  vi.stubEnv('FS_ASSISTANT_TIMEOUT_SECONDS', 'not-a-number');
  const { limits } = await import('./limits.js');
  expect(limits.assistant.roundsMost).toBeGreaterThan(0);
  expect(() => limits.assistant.timeout).toThrow('FS_ASSISTANT_TIMEOUT_SECONDS is not a number');
  vi.stubEnv('FS_ASSISTANT_TIMEOUT_SECONDS', '120');
  expect(limits.assistant.timeout).toBe(120_000);
  vi.stubEnv('FS_ASSISTANT_TIMEOUT_SECONDS', '');
  expect(limits.assistant.timeout).toBe(90_000);
});
