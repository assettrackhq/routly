import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const suffix = '.app.routly.mobile';
const textValue = (plist, key) =>
  plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`))?.[1];

/** A declared group is not enough: the signed app must have a substituted application prefix. */
export function assertKeychainEntitlements(plist) {
  const identifier = textValue(plist, 'application-identifier');
  assert.ok(identifier?.endsWith(suffix), 'The signed app needs its application-identifier.');
  assert.ok(!identifier.includes('$'), 'The application-identifier must be substituted by Xcode.');

  const group = plist.match(
    /<key>keychain-access-groups<\/key>\s*<array>\s*<string>([^<]+)<\/string>/,
  )?.[1];
  const prefix = identifier.slice(0, -suffix.length);
  assert.ok(prefix.length > 0, 'Xcode must substitute a non-empty application prefix.');
  assert.equal(group, identifier);
  assert.ok(group?.endsWith(suffix), 'The signed app needs its own keychain-access-group.');
}

/** Decode each architecture separately: Apple simulator Release binaries may carry two XML sections. */
function decodeRows(rows) {
  const words = rows.flatMap((row) => row.words);
  assert.ok(words.length > 0, 'The executable has no entitlement-section data.');
  assert.ok(
    words.every((word) => /^[\da-f]{2}([\da-f]{6})?$/i.test(word)),
    'Invalid otool hexadecimal words.',
  );
  const arm64 = words[0] === '6d783f3c';
  assert.ok(arm64 || words.join('').startsWith('3c3f786d'), 'The entitlement section is not XML.');
  const hex = words
    .map((word) => (arm64 && word.length === 8 ? word.match(/../g).reverse().join('') : word))
    .join('');
  return {
    address: rows[0].address.toString(16).padStart(16, '0'),
    format: arm64 ? 'ARM64 little-endian words' : 'byte tokens',
    // ARM64 reverses whole little-endian words, but emits trailing bytes in place.
    plist: Buffer.from(hex, 'hex').toString('utf8').replace(/\0+$/, ''),
  };
}

export function decodeOtoolSections(output) {
  const lines = output.trim().split(/\r?\n/);
  let architecture = 'unspecified';
  if (/^Routly(?: \([^)]+\))?:$/.test(lines[0]?.trim())) {
    architecture = lines.shift().trim();
  }
  if (/^Contents of \(__TEXT,__entitlements\) section:?$/.test(lines[0]?.trim())) lines.shift();
  const rows = lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const columns = line.split(/\s+/);
      assert.ok(/^[\da-f]{16}$/i.test(columns[0]), 'Every otool row needs its section address.');
      const words = columns.slice(1);
      assert.ok(
        words.length > 0 && words.every((word) => /^[\da-f]+$/i.test(word)),
        'Invalid otool hexadecimal data.',
      );
      return { address: BigInt(`0x${columns[0]}`), words };
    });
  const sections = [];
  let rowsInSection = [];
  const finish = () => {
    if (rowsInSection.length) sections.push(decodeRows(rowsInSection));
    rowsInSection = [];
  };
  for (const row of rows) {
    const previous = rowsInSection.at(-1);
    if (previous) {
      const previousEnd =
        previous.address +
        BigInt(
          previous.words.reduce(
            (length, word) => length + (word.length === 8 ? 4 : word.length / 2),
            0,
          ),
        );
      // `otool -X` can omit architecture labels: a new plist may start at a noncontiguous slice.
      if (row.address !== previousEnd) finish();
    }
    rowsInSection.push(row);
  }
  finish();
  assert.ok(sections.length > 0, 'The executable has no entitlement-section data.');
  return sections.map((section) => ({ ...section, architecture }));
}

/** Strictly one slice: multi-architecture callers must validate every returned record instead. */
export function decodeOtoolSection(output) {
  const sections = decodeOtoolSections(output);
  assert.equal(sections.length, 1, 'Decode and validate each architecture independently.');
  return sections[0].plist;
}

/** The linked executable carries the substituted runtime entitlement dictionary. */
export function assertSimulatorEntitlements(app, run = execFileSync) {
  const output = run('otool', ['-X', '-s', '__TEXT', '__entitlements', `${app}/Routly`], {
    encoding: 'utf8',
  });
  const sections = decodeOtoolSections(output.toString());
  for (const { plist } of sections) {
    assert.ok(
      /^<\?xml[\s\S]*<plist[ >]/.test(plist.trim()),
      'The executable has no XML entitlements.',
    );
    assertKeychainEntitlements(plist);
  }
  return sections;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.ok(process.argv[2], 'Provide the Routly.app built for the simulator.');
  process.stdout.write(
    `${JSON.stringify(assertSimulatorEntitlements(process.argv[2]), null, 2)}\n`,
  );
}
