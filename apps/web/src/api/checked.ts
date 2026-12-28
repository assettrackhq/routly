// Which calls have their JSON answer checked against the contract's runtime schemas. This file
// stays free of zod and schema imports so the entry chunk loads them only for these routes.

const CHECKED = [
  /^\/auth(?:\/|$)/,
  /^\/users(?:\/|$)/,
  /^\/keys(?:\/|$)/,
  /^\/vehicles\/[^/]+\/commands(?:\/|$)/,
  /^\/vehicles\/[^/]+\/sd$/,
  /^\/commands\/templates(?:\/|$)/,
  /^\/unit-groups\/[^/]+\/command-templates$/,
  /^\/media(?:\/|$)/,
  /^\/sd\/requests(?:\/|$)/,
  /^\/share\/[^/]+\/open$/,
  /^\/reports(?:\/|$)/,
];

/** Whether `path` is one of the critical routes whose answer is validated at runtime. */
export function checksAnswer(path: string): boolean {
  const clean = (path.split(/[?#]/, 1)[0] ?? path).replace(/^\/v1(?=\/)/, '');
  return CHECKED.some((pattern) => pattern.test(clean));
}
