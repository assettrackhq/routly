// What a screen remembers while a person is away from a replay. Keyed by install, viewer and unit,
// so a different person on the same phone never inherits an earlier replay.
import type { SavedReplay } from './replay';

const held = new Map<string, SavedReplay>();

/** The memory key of a replay; a trip replay names its begin so another trip starts fresh. */
export const replayKey = (
  base: string,
  viewer: string | null | undefined,
  unitId: string,
  scope = 'day',
): string => `${base}|${viewer ?? ''}|${unitId}|${scope}`;

export const rememberReplay = (key: string, value: SavedReplay): void => {
  held.delete(key);
  held.set(key, value);
};

export const recallReplay = (key: string): SavedReplay | null => held.get(key) ?? null;

export const forgetReplay = (key: string): void => {
  held.delete(key);
};

export const clearReplays = (): void => {
  held.clear();
};
