// The device-model catalogue over HTTP: a signed-in read every role may do, answering from the
// contract's own list so the phone and the console show the same models.

import { UNIT_MODELS } from '@routly/contract';
import { Hono } from 'hono';
import { signedIn, type Vars } from './kit.js';

export const unitModels = new Hono<Vars>();

unitModels.get('/', signedIn, (c) => c.json({ models: UNIT_MODELS }));
