// Holds .github/workflows/ci.yml to what the ruleset and the scopes rely on. The files are read as
// they are checked in and their scripts are run, with `gh` replaced by one that answers a fixture.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { load, loadAll } from 'js-yaml';
import { remaining } from './postgres-tests.mjs';

const root = resolve(import.meta.dirname, '..');
const yaml = (path) => load(readFileSync(join(root, path), 'utf8'));
const { jobs, on: triggers } = yaml('.github/workflows/ci.yml');
const action = yaml('.github/actions/scope/action.yml');
const diff = action.runs.steps.find((step) => step.id === 'diff');

const temp = mkdtempSync(join(tmpdir(), 'ci-test-'));
after(() => rmSync(temp, { recursive: true }));
writeFileSync(
  join(temp, 'gh'),
  `#!/usr/bin/env bash
[ "$1" = api ] && [ "$2" = "$EXPECT" ] && [ "$3" = --jq ] || { echo "unexpected: $*" >&2; exit 2; }
[ -n "$ANSWER" ] || exit 1
jq -r "$4" "$ANSWER"
`,
);
chmodSync(join(temp, 'gh'), 0o755);

/** The part of the expression language these files use; an unknown name reads as null, as there. */
const evaluate = (expression, context, hashes = {}) => {
  const source = expression
    .replace(/^\$\{\{|\}\}$/g, '')
    .replace(
      /\b(?:github|needs|steps|matrix)(?:\.[\w-]+)+/g,
      (path) => `get(${JSON.stringify(path)})`,
    );
  const get = (path) => path.split('.').reduce((at, key) => at?.[key] ?? null, context);
  return new Function('get', 'always', 'failure', 'hashFiles', `return (${source});`)(
    get,
    () => true,
    () => false,
    (glob) => hashes[`hashFiles('${glob}')`] ?? '',
  );
};

const ZERO = '0'.repeat(40);
const EVENTS = {
  pull_request: {
    sha: 'merge',
    event: { pull_request: { draft: false, base: { sha: 'base' }, head: { sha: 'head' } } },
  },
  push: { sha: 'head', event: { before: 'base' } },
  merge_group: {
    sha: 'head',
    event: { merge_group: { base_sha: 'base', head_sha: 'head' } },
  },
};

const run = (script, env) =>
  spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    encoding: 'utf8',
    env: { PATH: `${temp}${delimiter}${process.env.PATH}`, ...env },
  });

let runs = 0;
/** What the action answers for a list of files, or for a compare that failed when it is null. */
const scopeOf = (github, files) => {
  const dir = join(temp, `${runs++}`);
  mkdirSync(dir);
  const output = join(dir, 'output');
  const answer = files === null ? '' : join(dir, 'compare.json');
  if (answer) {
    const entries = files.map((file) => (typeof file === 'string' ? { filename: file } : file));
    writeFileSync(answer, JSON.stringify({ files: entries }));
  }
  writeFileSync(output, '');
  const env = Object.fromEntries(
    ['BASE', 'HEAD'].map((name) => [name, evaluate(diff.env[name], { github }) ?? '']),
  );
  const done = run(diff.run, {
    ...env,
    ANSWER: answer,
    EXPECT: 'repos/o/r/compare/base...head',
    GITHUB_OUTPUT: output,
    GITHUB_REPOSITORY: 'o/r',
  });
  assert.equal(done.status, 0, done.stderr);
  assert.doesNotMatch(done.stderr, /unexpected/);
  const emitted = readFileSync(output, 'utf8').trim().split('\n');
  const outputs = Object.fromEntries(emitted.map((line) => line.split('=')));
  assert.equal(emitted.length, Object.keys(outputs).length, 'an output is written once');
  assert.deepEqual(Object.keys(outputs).sort(), Object.keys(action.outputs).sort());
  for (const value of Object.values(outputs)) assert.match(value, /^(true|false)$/);
  return outputs;
};

const LANE = {
  check: 'node',
  web: 'tests',
  server: 'tests',
  playwright: 'console',
  'report-schedule': 'console',
  gateway: 'gateway',
  'mobile-scope': 'mobile',
};
// What runs whatever the scope says, the traces of a run that failed, and the evidence a finished
// console run produced. The latter's hash is false without a console step, so GitHub skips it too.
const UNGATED = [
  'node scripts/doc-paths.mjs',
  'sh scripts/max-lines.sh',
  'node scripts/import-cycles.mjs',
  'node --test scripts/import-cycles.test.mjs',
  'test "$DUPLICATES" = success',
  'node scripts/type-assertions.mjs',
  'node --test scripts/type-assertions.test.mjs',
];
// Each evidence upload also holds its own console gate and file hash; without files none is empty.
const isEvidence = (step) =>
  step.with?.name === 'report-schedule-evidence' ||
  step.with?.name?.startsWith('command-template-evidence');
const isUngated = (step, lane) =>
  UNGATED.includes(step.run) ||
  step.run === 'pnpm --filter @routly/web e2e:report-schedule' ||
  step.if === 'failure()' ||
  step.if === `failure() && steps.scope.outputs.${lane} == 'true'` ||
  step.if === `always() && steps.scope.outputs.${lane} == 'true'` ||
  isEvidence(step);

const workspace = ['console', 'node', 'tests'];
const every = ['console', 'gateway', 'mobile', 'node', 'tests'];
const many = (count) => Array.from({ length: count }, (_, at) => `mobile/src/${at}.ts`);
const CHANGES = [
  ['mobile source', ['mobile/app/(app)/_layout.tsx', 'mobile/package-lock.json'], ['mobile']],
  ['mobile prose', ['mobile/README.md'], ['mobile']],
  ['mobile and the gateway', ['mobile/src/a.ts', 'gateway/main.go'], ['gateway', 'mobile']],
  ['the gateway', ['gateway/main.go'], ['gateway']],
  [
    'the error codes',
    ['gateway/internal/api/testdata/error-codes.json'],
    ['gateway', 'node', 'tests'],
  ],
  ['docs', ['docs/performance.md'], ['node']],
  ['root prose', ['README.md'], ['node', 'tests']],
  ['the console', ['apps/web/src/main.tsx'], workspace],
  ['the contract', ['packages/contract/openapi.json'], [...workspace, 'mobile']],
  ['the contract fixtures', ['packages/contract/fixtures/event-types.json'], every],
  ['a workflow', ['.github/workflows/ci.yml'], every],
  ['the scope action', ['.github/actions/scope/action.yml'], every],
  ['a root script', ['scripts/max-lines.sh'], [...workspace, 'mobile']],
  ['root config', ['biome.json'], [...workspace, 'mobile']],
  ['the root lockfile', ['pnpm-lock.yaml'], [...workspace, 'mobile']],
  ['an unknown folder', ['tools/new.ts'], every],
  ['an unknown root file', ['go.work'], every],
  ['mobile and an unknown file', ['mobile/src/a.ts', 'Makefile'], every],
  [
    'a file moved into mobile',
    [{ filename: 'mobile/src/a.ts', previous_filename: 'apps/web/src/a.ts' }],
    [...workspace, 'mobile'],
  ],
  ['299 mobile files', many(299), ['mobile']],
  ['300 mobile files', many(300), every],
  ['an empty compare', [], every],
  ['a failed compare', null, every],
];

for (const [name, github] of Object.entries(EVENTS)) {
  test(`${name}: each change does the work of its own scopes and no other`, () => {
    for (const [change, files, expected] of CHANGES) {
      const outputs = scopeOf(github, files);
      const context = { github, steps: { scope: { outputs } } };
      for (const [id, lane] of Object.entries(LANE)) {
        assert.equal(evaluate(jobs[id].if, context), true, `${id} runs for ${change}`);
        const gated = jobs[id].steps.filter((step) => step.if && !isUngated(step, lane));
        const working = gated.filter((step) => evaluate(step.if, context));
        const wanted = expected.includes(lane) ? gated.length : 0;
        assert.equal(working.length, wanted, `${change}: ${id}`);
      }
    }
  });
}

test('a push with no usable base changes every scope', () => {
  for (const before of [ZERO, '', undefined]) {
    const outputs = scopeOf({ sha: 'head', event: { before } }, ['mobile/src/a.ts']);
    assert.deepEqual(new Set(Object.values(outputs)), new Set(['true']));
  }
});

test('the action hands out exactly what its step writes', () => {
  for (const [name, output] of Object.entries(action.outputs)) {
    assert.equal(output.value, `\${{ steps.diff.outputs.${name} }}`);
  }
});

test('the workflow runs for pull requests, pushes to main and the merge queue', () => {
  assert.deepEqual(Object.keys(triggers).sort(), ['merge_group', 'pull_request', 'push']);
  assert.deepEqual(triggers.push.branches, ['main']);
});

test('the names the ruleset requires, and the mobile ones, are reported', () => {
  const names = Object.entries(jobs).flatMap(([id, job]) => {
    const matrix = job.strategy?.matrix;
    if (matrix?.include) {
      return matrix.include.map((leg) => `${id} (${Object.values(leg).join(', ')})`);
    }
    return matrix?.shard ? matrix.shard.map((shard) => `${id} (${shard})`) : [job.name ?? id];
  });
  const servers = [1, 2, 3, 4].map((shard) => `server (${shard})`);
  const required = ['check', 'web', ...servers, 'commits', 'gateway', 'e2e'];
  for (const name of [...required, 'Mobile / Linux', 'Mobile']) {
    assert.equal(names.filter((one) => one === name).length, 1, name);
  }
  assert.equal(names.includes('Mobile / iOS'), false);
  assert.equal(jobs.server.name, undefined);
});

test('a scoped job skips step by step and never as a whole', () => {
  const scoped = Object.entries(jobs).filter(([, job]) =>
    job.steps.some((step) => step.uses === './.github/actions/scope'),
  );
  assert.deepEqual(scoped.map(([id]) => id).sort(), Object.keys(LANE).sort());
  for (const [id, job] of scoped) {
    if (id === 'check') {
      assert.deepEqual(job.needs, ['duplicates'], id);
      assert.equal(job.if, 'always() && github.event.pull_request.draft != true', id);
    } else {
      assert.equal(job.if, 'github.event.pull_request.draft != true', id);
      assert.equal(job.needs, undefined, id);
    }
    assert.equal(job['continue-on-error'], undefined, id);
    const [checkout, scope, ...rest] = job.steps;
    assert.match(checkout.uses, /^actions\/checkout@/, id);
    assert.deepEqual(scope, { id: 'scope', uses: './.github/actions/scope' }, id);
    for (const step of rest) {
      assert.equal(step['continue-on-error'], undefined, id);
      if (isUngated(step, LANE[id])) continue;
      assert.equal(step.if, `steps.scope.outputs.${LANE[id]} == 'true'`, id);
    }
  }
});

/** Scheduled-mail evidence covers actual persisted SMTP results at both responsive widths. */
test('the report-schedule job uploads preserved screenshots on success or failure', () => {
  const job = jobs['report-schedule'];
  assert.ok(job);
  assert.equal(job.env.E2E_SUITE, 'report-schedule');
  const evidence = job.steps.findIndex(
    (one) => one.run === 'pnpm --filter @routly/web e2e:report-schedule',
  );
  assert.ok(evidence >= 0);
  assert.equal(job.steps[evidence].name, 'Scheduled report visual evidence');
  assert.equal(job.steps[evidence].if, "steps.scope.outputs.console == 'true'");
  for (const enabled of ['true', 'false']) {
    assert.equal(
      evaluate(job.steps[evidence].if, { steps: { scope: { outputs: { console: enabled } } } }),
      enabled === 'true',
    );
  }
  const step = job.steps.find((one) => one.with?.name === 'report-schedule-evidence');
  assert.ok(step);
  assert.ok(evidence < job.steps.indexOf(step));
  const hash = "hashFiles('apps/web/test-results/report-schedule-evidence/**/*.png') != ''";
  assert.equal(step.if, `always() && steps.scope.outputs.console == 'true' && ${hash}`);
  assert.equal(step.with.path, 'apps/web/test-results/report-schedule-evidence/');
  assert.equal(step.with['if-no-files-found'], 'error');
  assert.equal(step.with['retention-days'], 7);
  const outputs = { steps: { scope: { outputs: { console: 'true' } } } };
  const matching = {
    "hashFiles('apps/web/test-results/report-schedule-evidence/**/*.png')": 'one.png',
  };
  assert.equal(evaluate(step.if, outputs, matching), true);
  assert.equal(evaluate(step.if, outputs), false);
  outputs.steps.scope.outputs.console = 'false';
  assert.equal(evaluate(step.if, outputs, matching), false);
  const traces = job.steps.find((one) => one.with?.name === 'e2e-traces-report-schedule');
  assert.ok(traces);
  assert.equal(traces.if, 'failure()');
  assert.equal(traces.with.path, 'apps/web/test-results/');
  assert.equal(step.uses, traces.uses);
  assert.equal(
    jobs.playwright.steps.some((one) => one.run?.includes('e2e:report-schedule')),
    false,
  );
  assert.equal(
    jobs.playwright.steps.some((one) => one.with?.name === 'report-schedule-evidence'),
    false,
  );
});
/** Evidence is captured in Playwright's output directories. A broken condition must not silently
 * turn this into an empty upload.
 */
test('a completed console run uploads the command-template screenshots', () => {
  const step = jobs.playwright.steps.find(
    (one) =>
      one.with?.name === `command-template-evidence-\${{ matrix.suite }}-\${{ matrix.shard }}`,
  );
  assert.ok(step);
  assert.equal(
    step.if,
    "steps.scope.outputs.console == 'true' && hashFiles('apps/web/test-results/**/command-templates-*.png') != ''",
  );
  assert.equal(step.with.path, 'apps/web/test-results/**/command-templates-*.png');
  assert.equal(step.with['if-no-files-found'], 'ignore');
  assert.equal(
    evaluate(
      step.if,
      { steps: { scope: { outputs: { console: 'true' } } } },
      {
        "hashFiles('apps/web/test-results/**/command-templates-*.png')": 'one.png',
      },
    ),
    true,
  );
  assert.equal(evaluate(step.if, { steps: { scope: { outputs: { console: 'false' } } } }), false);
  const traces = jobs.playwright.steps.find(
    (one) => one.with?.name === `e2e-traces-\${{ matrix.suite }}-\${{ matrix.shard }}`,
  );
  assert.ok(traces);
  assert.equal(traces.if, 'failure()');
  assert.equal(traces.with.path, 'apps/web/test-results/');
  assert.equal(step.uses, traces.uses);
});

test('a draft starts none of the scoped jobs, nor the mobile verdict', () => {
  const github = { event: { pull_request: { draft: true } } };
  for (const id of [...Object.keys(LANE), 'mobile']) {
    assert.equal(evaluate(jobs[id].if, { github }), false, id);
  }
});

test('the mobile job installs clean and runs every gate on exact versions', () => {
  const job = jobs['mobile-linux'];
  const commands = job.steps.map((step) => step.run ?? '').join('\n');
  for (const command of [
    'npm ci',
    'npm run contract:check',
    'npm run type-check',
    'npm run lint',
    'npm test',
  ]) {
    assert.match(commands, new RegExp(`^${command}( |$)`, 'm'));
  }
  assert.match(job.env.NODE_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(job.env.NPM_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(job.defaults.run['working-directory'], 'mobile');
  const fixtures = job.steps.find((step) => step.run?.includes('mobile-navigation'));
  assert.equal(fixtures['working-directory'], '.');
  assert.equal(fixtures.env.EXPO_PUBLIC_MOBILE_FIXTURE, 'navigation');
  assert.equal(fixtures.env.EXPO_PUBLIC_ROUTLY_URL, 'http://routly-fixture.invalid');
  for (const file of ['evidence', 'ios-entitlements', 'bundle']) {
    assert.match(commands, new RegExp(`node --test .*ci/${file}\\.test\\.mjs`));
  }
});

test('hosted navigation restores its persisted session before opening the tabs', () => {
  const flow = loadAll(readFileSync(join(root, 'mobile/ci/navigation.yaml'), 'utf8')).at(-1);
  assert.deepEqual(flow[0], { launchApp: { clearState: true } });
  const fleet = flow.findIndex((step) => step.takeScreenshot === '06-fleet');
  assert.deepEqual(flow.slice(fleet + 1, fleet + 4), [
    'stopApp',
    { launchApp: { clearState: false } },
    { extendedWaitUntil: { visible: { id: 'Fleet' }, timeout: 90000 } },
  ]);
  const events = flow.findIndex((step) => step.takeScreenshot === '07-events');
  assert.ok(fleet >= 0 && events > fleet + 4);
});

test('hosted navigation finds the current passage action below the first viewport', () => {
  const flow = loadAll(readFileSync(join(root, 'mobile/ci/navigation.yaml'), 'utf8')).at(-1);
  const scroll = flow.findIndex(
    (step) => step.scrollUntilVisible?.element?.text === 'Find passages',
  );
  assert.ok(scroll > 0, 'the current passage action is reached by a native scroll gesture');
  assert.equal(flow[scroll - 1].extendedWaitUntil.visible, 'Place entry');
  assert.equal(flow[scroll].scrollUntilVisible.direction, 'DOWN');
  assert.ok(flow[scroll].scrollUntilVisible.timeout > 0);
  assert.equal(flow[scroll + 1].extendedWaitUntil.visible, 'Find passages');
});

test('no macOS runner is requested by any job', () => {
  for (const [id, job] of Object.entries(jobs)) {
    assert.doesNotMatch(job['runs-on'] ?? '', /^macos-/, id);
  }
  assert.equal(jobs['mobile-ios'], undefined);
});

test('Linux decides whether the mobile host needs to start', () => {
  assert.equal(jobs['mobile-scope']['runs-on'], 'ubuntu-latest');
  assert.equal(jobs['mobile-scope'].outputs.mobile, `\${{ steps.scope.outputs.mobile }}`);
  const job = jobs['mobile-linux'];
  assert.deepEqual(job.needs, ['mobile-scope']);
  assert.equal(
    job.steps.some((step) => step.uses === './.github/actions/scope'),
    false,
  );
  for (const selected of ['true', 'false', undefined]) {
    const context = { needs: { 'mobile-scope': { outputs: { mobile: selected } } } };
    assert.equal(evaluate(job.if, context), selected === 'true', selected);
  }
  for (const step of job.steps) assert.doesNotMatch(step.if ?? '', /steps\.scope/);
});

test('the mobile verdict passes only a selected run or an intended skip', () => {
  const { needs, if: when, steps } = jobs.mobile;
  assert.deepEqual(needs, ['mobile-scope', 'mobile-linux']);
  assert.match(when, /^always\(\) && /);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].env.SCOPE, `\${{ needs.mobile-scope.result }}`);
  assert.equal(steps[0].env.LINUX, `\${{ needs.mobile-linux.result }}`);
  assert.equal(steps[0].env.SELECTED, `\${{ needs.mobile-scope.outputs.mobile }}`);
  assert.equal(steps[0].env.IOS, undefined);
  const verdict = (scope, results) => {
    const [scopeResult, linux] = results.split(' ');
    return run(steps[0].run, { SELECTED: scope, SCOPE: scopeResult, LINUX: linux }).status === 0;
  };
  assert.equal(verdict('true', 'success success'), true);
  assert.equal(verdict('false', 'success skipped'), true);
  for (const bad of ['failure', 'cancelled']) {
    for (const selected of ['true', 'false', '']) {
      assert.equal(verdict(selected, `${bad} skipped`), false, `${selected}: ${bad}`);
    }
  }
  for (const [selected, results] of [
    ['true', 'success skipped'],
    ['false', 'success success'],
    ['', 'success skipped'],
    ['unknown', 'success skipped'],
  ]) {
    assert.equal(verdict(selected, results), false, `${selected}: ${results}`);
  }
});

test('the console project runs in two shards beside the screens leg', () => {
  assert.deepEqual(jobs.playwright.strategy.matrix.include, [
    { suite: 'console', shard: 1 },
    { suite: 'console', shard: 2 },
    { suite: 'screens', shard: 1 },
  ]);
  assert.equal(jobs.playwright.env.E2E_SUITE, `\${{ matrix.suite }}`);
  const run = jobs.playwright.steps.find((step) =>
    step.run?.startsWith('pnpm --filter @routly/web e2e --project='),
  );
  assert.ok(run);
  assert.equal(
    run.run,
    `pnpm --filter @routly/web e2e --project=\${{ matrix.suite }} --shard=\${{ matrix.shard }}/\${{ matrix.suite == 'console' && 2 || 1 }}`,
  );
  assert.equal(run.if, "steps.scope.outputs.console == 'true'");
});

test('the e2e aggregate needs the Playwright legs and the report-schedule job', () => {
  assert.deepEqual(jobs.e2e.needs, ['playwright', 'report-schedule']);
  assert.match(jobs.e2e.if, /^always\(\) && /);
  const { steps } = jobs.e2e;
  assert.equal(steps.length, 1);
  assert.equal(steps[0].env.PLAYWRIGHT, `\${{ needs.playwright.result }}`);
  assert.equal(steps[0].env.REPORT_SCHEDULE, `\${{ needs.report-schedule.result }}`);
  const verdict = (playwright, reportSchedule) =>
    run(steps[0].run, { PLAYWRIGHT: playwright, REPORT_SCHEDULE: reportSchedule }).status === 0;
  assert.equal(verdict('success', 'success'), true);
  for (const bad of ['failure', 'cancelled', 'skipped', '']) {
    assert.equal(verdict(bad, 'success'), false, `playwright: ${bad}`);
    assert.equal(verdict('success', bad), false, `report-schedule: ${bad}`);
  }
});

test('the duplicate scan refuses new copies and fails the required check', () => {
  const duplicates = jobs.duplicates;
  assert.equal(duplicates.if, 'github.event.pull_request.draft != true');
  assert.equal(duplicates['continue-on-error'], undefined);
  for (const step of duplicates.steps) {
    assert.equal(step['continue-on-error'], undefined);
    assert.doesNotMatch(step.run ?? '', /::warning::|if !|\|\| true/);
  }
  const scan = duplicates.steps.find((step) => step.run);
  assert.equal(scan.run, 'pnpm duplicates');
  assert.equal(scan.env, undefined);

  assert.deepEqual(jobs.check.needs, ['duplicates']);
  assert.match(jobs.check.if, /^always\(\) && /);
  const verdict = jobs.check.steps.find((step) => step.env?.DUPLICATES !== undefined);
  assert.ok(verdict, 'the required check carries the duplicate verdict');
  const firstPnpm = jobs.check.steps.findIndex((step) => step.if?.includes('steps.scope'));
  assert.ok(jobs.check.steps.indexOf(verdict) < firstPnpm);
  assert.equal(verdict.run, 'test "$DUPLICATES" = success');
  const passes = (result) => run(verdict.run, { DUPLICATES: result }).status === 0;
  assert.equal(passes('success'), true);
  for (const bad of ['failure', 'cancelled', 'skipped']) assert.equal(passes(bad), false, bad);
});

test('max-lines counts the mobile client', () => {
  const repository = join(temp, 'repository');
  mkdirSync(join(repository, 'mobile/app/(app)'), { recursive: true });
  writeFileSync(join(repository, 'mobile/app/(app)/[id].tsx'), '\n'.repeat(351));
  writeFileSync(join(repository, 'mobile/fits.ts'), '\n'.repeat(350));
  const script = `cd "$REPOSITORY" && git init -q && git add . && sh "$SCRIPT"`;
  const done = run(script, {
    REPOSITORY: repository,
    SCRIPT: join(root, 'scripts/max-lines.sh'),
  });
  assert.notEqual(done.status, 0);
  assert.match(done.stdout, /mobile\/app\/\(app\)\/\[id\]\.tsx: 351 lines/);
  assert.doesNotMatch(done.stdout, /fits\.ts/);
});

test('every skipped server case must pass in the same file on PostgreSQL', () => {
  const report = (name, file, statuses) => {
    const path = join(temp, name);
    const assertionResults = statuses.map((status) => ({ fullName: 'race', status }));
    writeFileSync(path, JSON.stringify({ testResults: [{ name: file, assertionResults }] }));
    return path;
  };
  const first = report('first', 'a', ['passed', 'skipped']);
  const missed = [['a', 'race']];
  assert.deepEqual(remaining(first, report('other', 'b', ['passed', 'passed'])), missed);
  assert.deepEqual(remaining(first, report('partial', 'a', ['passed', 'pending'])), missed);
  assert.deepEqual(remaining(first, report('missing', 'a', ['passed'])), missed);
  assert.deepEqual(remaining(first, report('both', 'a', ['passed', 'passed'])), []);
  assert.match(
    jobs.server.steps.map((step) => step.run).join('\n'),
    /node scripts\/postgres-tests\.mjs/,
  );
});
