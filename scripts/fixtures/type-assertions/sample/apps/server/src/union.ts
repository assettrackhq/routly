declare const value: unknown;

export const narrowed = value as
  | Record<string, { behavior?: { maxInactiveS?: number } }>
  | CalculatorDocument
  | undefined;
