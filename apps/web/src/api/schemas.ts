// Runtime validation for the answers of the critical route families: device commands, permissions,
// video archives and reports. Imported lazily by the client so zod stays out of the entry chunk.

import type { Route } from '@routly/contract';
import {
  AUTH_ROUTES,
  COMMAND_ROUTES,
  COMMAND_TEMPLATE_ROUTES,
  KEY_ROUTES,
  MEDIA_ROUTES,
  PASSKEY_ROUTES,
  PEOPLE_ROUTES,
  REPORT_ROUTES,
  REPORT_SCHEDULE_ROUTES,
  reportResult,
  SD_ROUTES,
} from '@routly/contract';

const ROUTES: readonly Route[] = [
  ...AUTH_ROUTES,
  ...COMMAND_ROUTES,
  ...COMMAND_TEMPLATE_ROUTES,
  ...PEOPLE_ROUTES,
  ...KEY_ROUTES,
  ...PASSKEY_ROUTES,
  ...MEDIA_ROUTES,
  ...SD_ROUTES,
  ...REPORT_ROUTES,
  ...REPORT_SCHEDULE_ROUTES,
];

type Schema = Route['answers'][number];
type Matched = { checked: true; schemas: Schema[] } | { checked: false };

/// How well a route template matches `path`: `0` for none, else one point per part and one more
/// for every literal part, so a literal beats a parameter at the same depth, as the router prefers.
function matchScore(template: string, path: string): number {
  const wanted = template.replace(/^\/v1/, '').split('/');
  const got = path.split('/');
  if (wanted.length !== got.length) return 0;
  let score = 1;
  for (let i = 0; i < wanted.length; i += 1) {
    const part = wanted[i] ?? '';
    if (part.startsWith('{')) {
      if ((got[i]?.length ?? 0) === 0) return 0;
    } else if (part === got[i]) score += 2;
    else return 0;
  }
  return score;
}

function schemaFor(method: string, path: string, status: number): Matched {
  const clean = (path.split(/[?#]/, 1)[0] ?? path).replace(/^\/v1(?=\/)/, '');
  if (method === 'POST' && clean === '/reports/run') {
    const format = new URLSearchParams(path.split('?')[1] ?? '').get('format');
    return format && format !== 'json'
      ? { checked: false }
      : { checked: true, schemas: [reportResult] };
  }
  const lower = method.toLowerCase();
  let route: Route | undefined;
  let best = 0;
  for (const row of ROUTES) {
    if (row.method !== lower) continue;
    const score = matchScore(row.path, clean);
    if (score > best) {
      route = row;
      best = score;
    }
  }
  if (!route || route.kind === 'file' || route.kind === 'opaque') return { checked: false };
  const exact = route.answers[status];
  if (exact) return { checked: true, schemas: [exact] };
  // The demo answers every successful call with 200, while the contract names its success as 201
  // for a creation; the payload is still checked against the route's success shape.
  if (status >= 200 && status < 300) {
    const successes = Object.entries(route.answers)
      .filter(([code]) => Number(code) >= 200 && Number(code) < 300)
      .map(([, schema]) => schema);
    return { checked: true, schemas: successes };
  }
  return { checked: true, schemas: [] };
}

type AnySchema = {
  def: {
    type: string;
    shape?: Record<string, AnySchema>;
    element?: AnySchema;
    keyType?: AnySchema;
    valueType?: AnySchema;
    innerType?: AnySchema;
    options?: AnySchema[];
    getter?: () => AnySchema;
  };
  clone(def?: unknown): AnySchema;
  loose(): AnySchema;
  safeParse(value: unknown): { success: boolean };
};

const loosened = new WeakMap<object, AnySchema>();

/// A copy of the schema that accepts unknown fields at every object level, keeping every required
/// field, type, range and refinement. The contract answers use strictObject to catch its own drift;
/// the console reads a newer server's compatible extra field as forward compatibility, so it
/// loosens the objects on its own copy while still refusing a missing or mistyped one.
function loosen(schema: AnySchema): AnySchema {
  const cached = loosened.get(schema);
  if (cached) return cached;
  const d = schema.def;
  let next = schema;
  switch (d.type) {
    case 'object': {
      const shape: Record<string, AnySchema> = {};
      for (const [name, field] of Object.entries(d.shape ?? {})) shape[name] = loosen(field);
      next = schema.clone({ ...d, shape }).loose();
      break;
    }
    case 'array':
      next = schema.clone({ ...d, element: d.element && loosen(d.element) });
      break;
    case 'record':
      next = schema.clone({
        ...d,
        keyType: d.keyType && loosen(d.keyType),
        valueType: d.valueType && loosen(d.valueType),
      });
      break;
    case 'union':
      next = schema.clone({ ...d, options: (d.options ?? []).map((option) => loosen(option)) });
      break;
    case 'optional':
    case 'nullable':
      next = schema.clone({ ...d, innerType: d.innerType && loosen(d.innerType) });
      break;
    case 'lazy':
      // Resolved at parse time so recursive schemas (report filters) do not recurse here.
      next = schema.clone({
        ...d,
        getter: () => (d.getter ? loosen(d.getter()) : schema),
      });
      break;
    default:
      break;
  }
  loosened.set(schema, next);
  return next;
}

function valid(schema: Schema, value: unknown): boolean {
  return loosen(schema as unknown as AnySchema).safeParse(value).success;
}

/** Checks a successful answer against the contract's schema for its route, when it has one. */
export function checkAnswer(method: string, path: string, status: number, body: unknown): boolean {
  const matched = schemaFor(method.toUpperCase(), path, status);
  if (!matched.checked) return true;
  return matched.schemas.some((schema) => valid(schema, body));
}
