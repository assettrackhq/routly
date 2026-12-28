// The server's runtime import graph is acyclic: a cycle makes initialization order depend on which
// module is loaded first. Type-only imports and exports are absent from the emitted JavaScript.
// All dynamic import() expressions -- lazy ones and module-level `await import()` alike -- are
// outside this static check, so neither is an edge here.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const DEFAULT_ROOT = 'apps/server/src';
const BASELINE = resolve(import.meta.dirname, 'import-cycles.baseline.json');
const SOURCE = /\.(?:ts|tsx)$/;

function sourceFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && SOURCE.test(entry.name)) files.push(path);
    }
  };
  walk(root);
  return files.sort();
}

/// Comments mention imports too; remove them without touching string literals so their contents
/// survive for the parser below.
function stripComments(source) {
  let out = '';
  let quote = '';
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (quote) {
      out += char;
      if (char === '\\') out += source[++i] ?? '';
      else if (char === quote) quote = '';
    } else if (char === "'" || char === '"' || char === '`') {
      quote = char;
      out += char;
    } else if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i++;
    } else {
      out += char;
    }
  }
  return out;
}

/// A specifier is type-only when `type` modifies its imported name. `type as t` and `type as as`
/// import a value named `type`, while `type as as as` is a type-only import of `as` as `as`.
function specifierOnlyTypes(specifier) {
  const words = specifier.trim().split(/\s+/);
  if (words.length < 2 || words[0] !== 'type') return false;
  return !(words[1] === 'as' && words.length === 3);
}

/// A clause emits no JavaScript import when every binding it names is type-only. A default import
/// or export binding named `type` (`import type from`, `import type, { X } from`) is a value.
function onlyTypes(clause) {
  const match = /^(?:import|export)\s+([\s\S]+)$/.exec(clause.trim());
  if (!match) return false;
  const body = match[1].trim();
  if (body === 'type' || /^type\s*,/.test(body)) return false;
  if (/^type(?:\s+|(?=\{)|(?=\*))/.test(body)) return true;
  const named = /^\{([\s\S]*)\}$/.exec(body);
  if (!named) return false;
  const specifiers = named[1]
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return specifiers.length > 0 && specifiers.every(specifierOnlyTypes);
}

function specsOf(source) {
  const clean = stripComments(source);
  const specs = [];
  for (const match of clean.matchAll(
    /(?:^|[\n;])\s*((?:import|export)\b[^;]*?)\bfrom\s*(['"])([^'"]+)\2/g,
  )) {
    if (!onlyTypes(match[1])) specs.push(match[3]);
  }
  for (const match of clean.matchAll(/(?:^|[\n;])\s*import\s*(['"])([^'"]+)\1/g)) {
    specs.push(match[2]);
  }
  return specs.filter((spec) => spec.startsWith('.'));
}

function targetOf(from, spec) {
  const base = resolve(dirname(from), spec);
  const candidates = [base];
  if (base.endsWith('.js')) {
    const stem = base.slice(0, -3);
    candidates.unshift(`${stem}.ts`, `${stem}.tsx`);
  }
  return candidates.find((candidate) => existsSync(candidate) && SOURCE.test(candidate));
}

/// The runtime edges between source files under one root, with absolute keys and sorted targets.
export function graphOf(root = DEFAULT_ROOT) {
  const files = sourceFiles(resolve(root));
  const known = new Set(files);
  const graph = new Map();
  for (const file of files) {
    const targets = new Set();
    for (const spec of specsOf(readFileSync(file, 'utf8'))) {
      const target = targetOf(file, spec);
      if (target && known.has(target)) targets.add(target);
    }
    graph.set(file, [...targets].sort());
  }
  return graph;
}

const nameOf = (file, root) => relative(resolve(root), file).split(sep).join('/');
const edgeOf = (from, to, root) => `${nameOf(from, root)} -> ${nameOf(to, root)}`;

/// Every cycle edge that existed when this check landed. A cycle whose every edge is listed here
/// predates the check, so removing an edge only removes cycles and never asks for a baseline edit.
/// Closing a cycle through any other edge fails: that is the new cycle the check exists to refuse.
export function baselineEdges(path = BASELINE) {
  const rows = JSON.parse(readFileSync(path, 'utf8'));
  return new Set(
    Object.entries(rows).flatMap(([from, targets]) => targets.map((to) => `${from} -> ${to}`)),
  );
}

/// The shortest path from `start` to `goal` along runtime edges, or null when there is none.
function pathBetween(graph, start, goal) {
  if (start === goal) return [start];
  const before = new Map([[start, null]]);
  const queue = [start];
  for (let at = 0; at < queue.length; at++) {
    const node = queue[at];
    for (const target of graph.get(node) ?? []) {
      if (before.has(target)) continue;
      before.set(target, node);
      if (target === goal) {
        const path = [goal];
        for (let step = node; step !== null; step = before.get(step)) path.unshift(step);
        return path;
      }
      queue.push(target);
    }
  }
  return null;
}

/// The canonical spelling of a cycle, rotated so the same ring always reads the same way.
function cycleName(ring, root) {
  const names = ring.map((file) => nameOf(file, root));
  let best = names;
  for (let at = 1; at < names.length; at++) {
    const rotated = [...names.slice(at), ...names.slice(0, at)];
    if (rotated.join('\0') < best.join('\0')) best = rotated;
  }
  return [...best, best[0]].join(' -> ');
}

/// Every cycle that uses at least one edge outside the baseline. Removing edges cannot add one.
export function newCycles(graph, { allowed = new Set(), root = DEFAULT_ROOT } = {}) {
  const found = new Set();
  for (const from of [...graph.keys()].sort()) {
    for (const to of graph.get(from) ?? []) {
      if (allowed.has(edgeOf(from, to, root))) continue;
      const back = pathBetween(graph, to, from);
      if (!back) continue;
      const ring = from === to ? [from] : [from, ...back.slice(0, -1)];
      found.add(cycleName(ring, root));
    }
  }
  return [...found].sort();
}

function main() {
  const root = resolve(process.argv[2] ?? DEFAULT_ROOT);
  const cycles = newCycles(graphOf(root), { allowed: baselineEdges(), root });
  if (!cycles.length) return;
  console.error(`Runtime import cycles:\n${cycles.join('\n\n')}`);
  console.error(
    '\nBreak each cycle by moving what both sides need into an independent module, by making the' +
      ' one-way reference type-only, or by loading it lazily with `await import()` (dynamic imports' +
      ' are outside this check). Import a domain module through its index.ts only.',
  );
  process.exit(1);
}

if (import.meta.main) main();
