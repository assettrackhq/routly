import { fromA } from './default-type-a.js';

export default 'b';
export const fromB = (): string => fromA();
