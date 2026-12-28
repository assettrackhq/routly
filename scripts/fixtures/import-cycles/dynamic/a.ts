import { fromB } from './b.js';

export const fromA = (): string => `a${fromB()}`;
