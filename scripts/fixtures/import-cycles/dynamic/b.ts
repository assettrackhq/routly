// Module-level awaited dynamic imports are outside the static check, like lazy ones.
const a = await import('./a.js');

export const fromB = (): string => `b${a.fromA()}`;
