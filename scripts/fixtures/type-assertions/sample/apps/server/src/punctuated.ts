declare function identity<T>(value: T): T;
declare const value: unknown;

export const casted = identity<string> as (one: string) => string;
export const asserted = value! as string;
export const instantiated = identity<string>!;
export const picked = (flag: boolean, row: { id: string } | undefined, other: string) =>
  flag ? row!.id : other;
export const reserved = (obj: { default: () => string }) => obj.default!();
