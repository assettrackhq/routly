// The device-model catalogue over HTTP. The console reads the catalogue from the contract package
// itself, while the phone takes nothing but the contract's wire shapes, so the server serves the
// same list here for both and neither keeps a copy of its own.
import { z } from 'zod';
import { MODEL_BRANDS, MODEL_KINDS } from './plain/unitModels.js';
import { answer, apiError } from './primitives.js';
import type { Route } from './route.js';
import { UNIT_PROTOCOLS } from './unitProtocols.js';

const modelEntry = answer({
  id: z.string().describe('Stable across releases; a saved choice is the name, not this id.'),
  brand: z.enum(MODEL_BRANDS),
  model: z.string().describe('The model as an installer writes it, without the brand.'),
  kind: z
    .enum(MODEL_KINDS)
    .describe('`model` is one device; `family` stands for a range the catalogue does not list.'),
  protocol: z
    .enum(UNIT_PROTOCOLS)
    .describe(
      'The protocol units of it join as, written on the entry and never read from the brand.',
    ),
  profile: z
    .string()
    .nullable()
    .describe('What the gateway must be told about the device, or null for none.'),
  note: z
    .string()
    .nullable()
    .describe('One sentence on what sets it apart or where support stops.'),
}).meta({ id: 'UnitModel' });
export type UnitModel = z.infer<typeof modelEntry>;

export const unitModels = answer({ models: z.array(modelEntry) }).meta({ id: 'UnitModels' });
export type UnitModels = z.infer<typeof unitModels>;

export const UNIT_MODEL_ROUTES: Route[] = [
  {
    method: 'get',
    path: '/v1/unit-models',
    summary: 'Device models the catalogue offers for each protocol, for unit forms and templates.',
    action: null,
    answers: { 200: unitModels, 401: apiError, 413: apiError },
  },
];
