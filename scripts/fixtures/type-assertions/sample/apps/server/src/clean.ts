export const pick = (value: unknown) => value as string;

export const last = (row: { id: string } | undefined) => row!.id;
