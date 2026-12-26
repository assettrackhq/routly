import type { UnitGroupPatch } from '@/api/schema';

export const sameMembers = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length &&
  new Set(left).size === left.length &&
  left.every((id) => right.includes(id));

export function groupPatch(
  original: { name: string; unitIds: string[] },
  draft: { name: string; unitIds: string[] },
): { patch: UnitGroupPatch | null; error: string | null } {
  const name = draft.name.trim();
  if (!name) return { patch: null, error: 'Enter a group name.' };
  const patch: UnitGroupPatch = {
    ...(name === original.name ? {} : { name }),
    // Membership is a replacement, but an unchanged search/selection must not rewrite the list.
    ...(sameMembers(original.unitIds, draft.unitIds) ? {} : { unitIds: draft.unitIds }),
  };
  return { patch: Object.keys(patch).length ? patch : null, error: null };
}

export const unitMatches = (
  unit: { name: string; ident: string; plate: string; model: string },
  search: string,
): boolean => {
  const needle = search.trim().toLocaleLowerCase();
  return (
    !needle ||
    [unit.name, unit.ident, unit.plate, unit.model].some((value) =>
      value.toLocaleLowerCase().includes(needle),
    )
  );
};
