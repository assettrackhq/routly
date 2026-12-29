import * as safe from './safe.js';
import { kinds as names } from './safe.js';

export { kinds as exportKinds } from './safe.js';
export const count = Object.keys(safe).length + names.length;
