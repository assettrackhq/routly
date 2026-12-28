// Refuses a new duplicated block while the clones that predate the check stay in the baseline.
// The baseline is a fingerprint map of whole clone pairs, so editing lines around a recorded copy
// keeps it passing and removing a copy never asks for an edit. `--update` is the one deliberate
// way to accept a clone; a git ref such as origin/main compares against that commit instead.
import { resolve } from 'node:path';

import { runJscpd } from 'jscpd';

const REPO = resolve(import.meta.dirname, '..');
const CONFIG = resolve(REPO, '.jscpd.json');
const BASELINE = resolve(import.meta.dirname, 'duplicates.baseline.json');
const USAGE = `Usage: node scripts/duplicates.mjs [--update] [<git-ref>]
  [--root DIR] [--baseline FILE]`;

function parse(argv) {
  const options = { root: REPO, baseline: BASELINE, update: false, ref: null };
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at];
    if (arg === '--update') options.update = true;
    else if (arg === '--root' || arg === '--baseline') {
      const value = argv[++at];
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg === '--root') options.root = resolve(value);
      else options.baseline = resolve(value);
    } else if (arg === '--help' || arg === '-h') {
      console.log(USAGE);
      process.exit(0);
    } else if (arg.startsWith('-')) throw new Error(`unknown option: ${arg}`);
    else if (options.ref) throw new Error(`only one git ref can be compared: ${arg}`);
    else options.ref = arg;
  }
  if (options.update && options.ref) throw new Error('--update and a git ref cannot be combined');
  return options;
}

function main() {
  let options;
  try {
    options = parse(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
  const baseline = ['--config', CONFIG, '--baseline', options.baseline];
  const args = options.update
    ? [...baseline, '--update-baseline', '--no-tips', options.root]
    : [
        ...(options.ref ? ['--config', CONFIG, '--baseline-from-ref', options.ref] : baseline),
        '--new-only',
        '--fail-on-empty',
        '--fail-on-new-clones=0',
        '--no-tips',
        options.root,
      ];
  let result;
  try {
    result = runJscpd(args, { stdio: 'inherit', cwd: options.root });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  if (result.error) {
    console.error(`jscpd: ${result.error.message}`);
    process.exit(1);
  }
  if (result.signal) process.kill(process.pid, result.signal);
  process.exit(result.status ?? 1);
}

main();
