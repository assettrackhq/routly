import type { Shape } from './b.js';
// biome-ignore lint/style/useImportType: exercises the inline type clause the checker must ignore.
import { type Other } from './b.js';

export type { Shape } from './b.js';
// biome-ignore lint/style/useExportType: exercises the inline type clause the checker must ignore.
export { type Other } from './b.js';

export const fromA = (shape: Shape, other: Other): string => shape.name + other.name;
