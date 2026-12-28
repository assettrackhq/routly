import { fromA } from './default-comma-a.js';

export default 'b';
export const X = 'b';
export const fromB = (value: string): string => fromA(value);
