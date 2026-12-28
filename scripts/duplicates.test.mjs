// The duplicate gate is exercised with the repository's own .jscpd.json thresholds on small
// fixtures: unchanged baseline copies and unrelated edits pass, a new copy fails, removing one
// passes, a missing baseline or ref is an error rather than a warning, and --update rewrites it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

const script = resolve(import.meta.dirname, 'duplicates.mjs');
const repo = resolve(import.meta.dirname, '..');
const temp = mkdtempSync(join(tmpdir(), 'duplicates-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const source = (name) => `export interface Reading {
  at: number;
  speed: number;
  ignition: boolean;
  valid: boolean;
}
export interface Summary {
  count: number;
  total: number;
  peak: number;
  lowest: number;
  average: number;
}
export function ${name}(rows: Reading[], floor: number): Summary {
  let count = 0;
  let total = 0;
  let peak = 0;
  let lowest = Number.MAX_SAFE_INTEGER;
  for (const row of rows) {
    if (!row.valid) continue;
    const speed = Math.max(row.speed, floor);
    count += 1;
    total += speed;
    if (speed > peak) peak = speed;
    if (speed < lowest) lowest = speed;
  }
  const average = count === 0 ? 0 : Math.round(total / count);
  return { count, total, peak, lowest, average };
}
`;

const run = (args, options = {}) =>
  spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    cwd: options.cwd ?? repo,
    env: { ...process.env, ...options.env },
  });
const output = (done) => `${done.stdout}\n${done.stderr}`;

let cases = 0;
const workspace = () => {
  const dir = join(temp, `case-${cases++}`);
  const root = join(dir, 'scan');
  mkdirSync(root, { recursive: true });
  return { root, baseline: join(dir, 'baseline.json') };
};
const writePair = (root) => {
  writeFileSync(join(root, 'a.ts'), source('summarize'));
  writeFileSync(join(root, 'b.ts'), source('summarize'));
};
const check = (spot, ...extra) => run(['--root', spot.root, '--baseline', spot.baseline, ...extra]);
const update = (spot) => run(['--update', '--root', spot.root, '--baseline', spot.baseline]);
const fingerprints = (spot) =>
  Object.keys(JSON.parse(readFileSync(spot.baseline, 'utf8')).fingerprints).length;
const commitPair = (spot) => {
  const git = (...args) =>
    spawnSync('git', ['-C', spot.root, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid',
      },
    });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('add', '.').status, 0);
  assert.equal(git('commit', '-q', '-m', 'base').status, 0);
};

test('the baseline accepts existing copies, refuses a new one, and allows removal', () => {
  const spot = workspace();
  writePair(spot.root);
  const recorded = update(spot);
  assert.equal(recorded.status, 0, output(recorded));
  assert.ok(fingerprints(spot) > 0);

  const unchanged = check(spot);
  assert.equal(unchanged.status, 0, output(unchanged));

  writeFileSync(join(spot.root, 'a.ts'), `// an unrelated edit\n${source('summarize')}`);
  const edited = check(spot);
  assert.equal(edited.status, 0, output(edited));

  writeFileSync(join(spot.root, 'c.ts'), source('summarize'));
  const added = check(spot);
  assert.equal(added.status, 1, output(added));
  assert.match(output(added), /\[NEW\]/);
  assert.match(output(added), /new clones not in the baseline/);

  rmSync(join(spot.root, 'c.ts'));
  const back = check(spot);
  assert.equal(back.status, 0, output(back));

  rmSync(join(spot.root, 'b.ts'));
  const removed = check(spot);
  assert.equal(removed.status, 0, output(removed));
});

test('--update records the clones present now and drops removed ones', () => {
  const spot = workspace();
  writePair(spot.root);
  assert.equal(update(spot).status, 0);
  assert.equal(fingerprints(spot), 1);
  rmSync(join(spot.root, 'b.ts'));
  const rewritten = update(spot);
  assert.equal(rewritten.status, 0, output(rewritten));
  assert.equal(fingerprints(spot), 0);
  assert.equal(check(spot).status, 0);
});

test('a missing baseline or git ref fails instead of warning', () => {
  const spot = workspace();
  writePair(spot.root);
  const missing = check(spot);
  assert.notEqual(missing.status, 0, output(missing));
  assert.match(output(missing), /baseline/i);

  commitPair(spot);
  const badRef = check(spot, 'no-such-ref-924');
  assert.notEqual(badRef.status, 0, output(badRef));
  assert.match(output(badRef), /not found|git/i);
});

test('a git ref compares the tree with that commit instead of the baseline', () => {
  const spot = workspace();
  writePair(spot.root);
  commitPair(spot);

  const committed = check(spot, 'HEAD');
  assert.equal(committed.status, 0, output(committed));

  writeFileSync(join(spot.root, 'c.ts'), source('summarize'));
  const added = check(spot, 'HEAD');
  assert.equal(added.status, 1, output(added));
});

test('the checked-in baseline accepts the repository tree', () => {
  const done = run([]);
  assert.equal(done.status, 0, output(done));
});
