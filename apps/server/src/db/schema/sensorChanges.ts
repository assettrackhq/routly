import { boolean, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { byOrg, orgId, stamp } from './shared.js';

/**
 * Each report of a stored parameter, even when unchanged, and the restorations late intake adds.
 * A value holds from `at` until the next row for the same key. Before the retention cut only the
 * last row and the last genuine report survive; they coincide unless the last row is a restoration.
 */
export const sensorChange = pgTable(
  'sensor_change',
  {
    orgId: orgId(),
    ident: text('ident').notNull(),
    key: text('key').notNull(),
    at: stamp('at').notNull(),
    /// False when late intake restored the previous value at a message that omitted this key.
    /// True on each genuine report, including an unchanged one whose telemetry later expires.
    reported: boolean('reported').notNull().default(true),
    /// Null says the key had no value from here on: written where a late message's change has to
    /// end before the messages already stored after it, which never carried the key.
    value: jsonb('value').$type<number | string | boolean>(),
  },
  (t) => [primaryKey({ columns: [t.ident, t.key, t.at, t.orgId] }), byOrg('sensor_change', t)],
);
