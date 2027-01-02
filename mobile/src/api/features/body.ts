// Request bodies reach a feature reply as JSON text; these narrow them without type assertions.
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const readBody = (init?: RequestInit): Record<string, unknown> | null => {
  try {
    const body: unknown = JSON.parse(String(init?.body ?? '{}'));
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
};

export const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;
