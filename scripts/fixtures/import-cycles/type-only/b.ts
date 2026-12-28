import { fromA } from './a.js';

export interface Shape {
  name: string;
}

export interface Other {
  name: string;
}

export const fromB = (shape: Shape, other: Other): string => fromA(shape, other).toUpperCase();
