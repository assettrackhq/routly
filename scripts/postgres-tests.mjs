// A skipped server test must pass on the other database. Discover cases from the actual
// shard so new pooled tests need neither a file list nor another workflow change.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

function cases(path, passed) {
  const tests = new Set();
  for (const file of JSON.parse(readFileSync(path, 'utf8')).testResults) {
    // Parameterized cases can share a title. Match each occurrence in declaration order.
    const counts = new Map();
    for (const test of file.assertionResults) {
      const index = counts.get(test.fullName) ?? 0;
      counts.set(test.fullName, index + 1);
      if ((test.status === 'passed') !== passed) continue;
      tests.add(JSON.stringify([file.name, test.fullName, index]));
    }
  }
  return tests;
}

export function remaining(first, second) {
  const pending = cases(first, false);
  const passed = second ? cases(second, true) : new Set();
  return [...pending].filter((key) => !passed.has(key)).map((key) => JSON.parse(key).slice(0, 2));
}

function run(first) {
  const files = new Set(remaining(first).map(([file]) => file));
  if (!files.size) return;
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const dir = mkdtempSync(join(tmpdir(), 'routly-'));
  const env = { ...process.env, PGHOST: dir, PGUSER: 'postgres', PGDATA: join(dir, 'data') };
  const pg = (cmd, ...args) => execFileSync(join(bin, cmd), args, { env, stdio: 'inherit' });
  const second = join(dir, 'results.json');
  try {
    pg(
      'initdb',
      '--no-sync',
      '--auth-local=trust',
      '--auth-host=reject',
      '-U',
      'postgres',
      '--locale=C',
      '-E',
      'UTF8',
    );
    pg('pg_ctl', '-o', `-F -h '' -k ${dir}`, '-l', join(dir, 'log'), '-w', 'start');
    try {
      pg('createuser', '--createrole', '--no-superuser', 'routly_app');
      let i = 0;
      // Each test file expects a fresh database and an owner subject to row security.
      for (const file of files) {
        const db = `test${++i}`;
        pg('createdb', '-O', 'routly_app', db);
        execFileSync(
          'pnpm',
          [
            '--filter',
            '@routly/server',
            'test',
            relative('apps/server', file),
            '--reporter=default',
            '--reporter=json',
            `--outputFile.json=${second}`,
          ],
          {
            stdio: 'inherit',
            env: {
              ...process.env,
              FS_TEST_DATABASE_URL: `postgresql://routly_app@localhost/${db}?host=${encodeURIComponent(dir)}`,
            },
          },
        );
        const missed = remaining(first, second).filter(([name]) => name === file);
        if (missed.length) throw new Error(`Server tests never passed: ${JSON.stringify(missed)}`);
      }
    } finally {
      pg('pg_ctl', '-m', 'fast', '-w', 'stop');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) run(process.argv[2]);
