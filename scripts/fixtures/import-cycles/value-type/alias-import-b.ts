import { fromA } from './alias-import-a.js';

const value = 'b';

export { value as type };
export const fromB = (): string => fromA();
