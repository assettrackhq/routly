// The device's parameters read back as the values in force at each message, for one unit or many.
import { type SQL, sql } from 'drizzle-orm';
import { rowsOf } from '../../db/client.js';
import { paramKeys, sensorChange, telemetry } from '../../db/schema.js';
import type { Params } from '../sensors/index.js';

type Value = Params[string];
interface Row {
  i: number;
  key: string;
  value: Value | null;
  at?: string | Date;
}

/// The keys `ident` has changes for, found by skipping down the (ident, key, at) index: one probe a
/// key. DISTINCT ON reads the unit's whole history to answer the same, on every batch it sends.
const keysSeen = (ident: SQL) => sql`
  with recursive seen(key) as (
    (select c.key from ${sensorChange} c where c.ident = ${ident} order by c.key limit 1)
    union all
    select (
      select c.key from ${sensorChange} c
      where c.ident = ${ident} and c.key > seen.key order by c.key limit 1
    ) from seen where seen.key is not null
  )
  select key from seen where key is not null`;

const keysAsked = (keys: string[]) =>
  sql`select distinct jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) as key`;

/// The newest change of `ident` and `key` that holds `upTo`, or the newest of all.
const newestChange = (ident: SQL, key: SQL, upTo?: SQL) => sql`
  select c.key, c.value, c.at, c.reported from ${sensorChange} c
  where c.ident = ${ident} and c.key = ${key}${upTo ? sql` and c.at <= ${upTo}` : sql``}
  order by c.at desc limit 1`;

/** Every key of every one of `idents` with its newest change, up to a moment if one is given. */
export const newestPerKey = (idents: string[], upTo?: Date) => sql`
  select i.ident, l.key, l.value, l.at, l.reported
  from jsonb_array_elements_text(${JSON.stringify(idents)}::jsonb) as i(ident)
  cross join lateral (${keysSeen(sql`i.ident`)}) k
  cross join lateral (${newestChange(
    sql`i.ident`,
    sql`k.key`,
    upTo ? sql`${upTo.toISOString()}::timestamptz` : undefined,
  )}) l`;

/**
 * The parameters in force at each time of each window, whose times run oldest first, narrowed to
 * `keys` when they are given. Two statements however many windows: what was in force at each
 * window's first time, then the changes after it up to the window's last time.
 */
export async function paramsAlongMany(
  windows: { ident: string; times: Date[] }[],
  keys?: string[],
): Promise<Params[][]> {
  if (keys?.length === 0) return windows.map((w) => w.times.map(() => ({})));
  const asked = windows.flatMap((w, i) => {
    const first = w.times[0];
    const last = w.times[w.times.length - 1];
    return first && last
      ? [{ i, ident: w.ident, first: first.toISOString(), last: last.toISOString() }]
      : [];
  });
  if (asked.length === 0) return windows.map(() => []);
  const json = JSON.stringify(asked);
  const wanted = keys ? keysAsked(keys) : keysSeen(sql`w.ident`);

  const before = await rowsOf<Row>(sql`
    select w.i, l.key, l.value
    from jsonb_to_recordset(${json}::jsonb) as w(i int, ident text, first timestamptz)
    cross join lateral (${wanted}) k
    cross join lateral (${newestChange(sql`w.ident`, sql`k.key`, sql`w.first`)}) l`);
  // A window of one time, or of several at one moment, has no changes inside it.
  const within = asked.some((w) => w.first !== w.last)
    ? await rowsOf<Row>(sql`
        select w.i, n.key, n.value, n.at
        from jsonb_to_recordset(${json}::jsonb) as w(i int, ident text, first timestamptz, last timestamptz)
        cross join lateral (${wanted}) k
        cross join lateral (
          select c.key, c.value, c.at from ${sensorChange} c
          where c.ident = w.ident and c.key = k.key and c.at > w.first and c.at <= w.last
          offset 0
        ) n
        order by w.i, n.at`)
    : [];

  const state = windows.map(() => new Map<string, Value | null>());
  for (const r of before) state[r.i]?.set(r.key, r.value ?? null);
  const changes = windows.map((): { key: string; value: Value | null; at: number }[] => []);
  for (const r of within)
    changes[r.i]?.push({
      key: r.key,
      value: r.value ?? null,
      at: new Date(r.at as Date).getTime(),
    });

  return windows.map((w, n) => {
    const now = state[n] as Map<string, Value | null>;
    const ahead = changes[n] ?? [];
    let j = 0;
    return w.times.map((t) => {
      for (; j < ahead.length && (ahead[j]?.at ?? 0) <= t.getTime(); j += 1) {
        const c = ahead[j] as (typeof ahead)[number];
        now.set(c.key, c.value);
      }
      const out: Params = {};
      for (const [k, v] of now) if (v !== null) out[k] = v;
      return out;
    });
  });
}

/** The parameters in force at each of `times`, which run oldest first. */
export async function paramsAlong(
  ident: string,
  times: Date[],
  keys?: string[],
): Promise<Params[]> {
  return (await paramsAlongMany([{ ident, times }], keys))[0] ?? [];
}

/**
 * What the unit's last message before `before` that carried each of `keys` said; a key none carried
 * is absent. A genuine report remains evidence after its telemetry expires; an unreported
 * restoration does not, unless another message carried its value while it was in force. A `bounded`
 * read looks at one message a key, so a key that message did not carry is undefined even when its
 * report remains stored.
 */
export async function lastCarried(
  ident: string,
  keys: string[],
  before: Date,
  bounded: boolean,
  includeAt = false,
): Promise<Map<string, Value | undefined>> {
  if (keys.length === 0) return new Map();
  const end = sql`${before.toISOString()}::timestamptz`;
  const rows = await rowsOf<{ key: string; value: Value; carried: boolean }>(sql`
    select k.key, l.value, l.carried
    from jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) as k(key)
    cross join lateral (
      select c.value, (m.carried is not null${bounded ? sql`` : sql` or c.reported`}) as carried
      from (
        select s.at, s.value, s.reported,
          lag(s.at) over (order by s.at desc) as until
        from ${sensorChange} s
        where s.ident = ${ident} and s.key = k.key
          and ${includeAt ? sql`s.at <= ${end}` : sql`s.at < ${end}`}
      ) c
      left join lateral (
        select true as carried from ${telemetry} t
        left join ${paramKeys} p on p.id = t.keys_id
        where t.ident = ${ident} and t.at >= c.at
          and ${
            bounded
              ? sql`t.at <= c.at`
              : includeAt
                ? sql`t.at <= ${end} and (c.until is null or t.at < c.until)`
                : sql`t.at < coalesce(c.until, ${end})`
          }
          and (t.keys_id is null or k.key = any(p.keys))
        order by t.at limit 1
      ) m on true
      where c.value is not null
        ${bounded ? sql`` : sql`and (m.carried or c.reported)`}
      order by c.at desc limit 1
    ) l`);
  return new Map(rows.map((r) => [r.key, r.carried ? r.value : undefined]));
}
