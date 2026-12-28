import { fromA } from './a.js';

export interface Shape {
  name: string;
}

export const fromB = (shape: Shape): string => fromA(shape).toUpperCase();
