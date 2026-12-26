import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  assertKeychainEntitlements,
  assertSimulatorEntitlements,
  decodeOtoolSection,
} from './ios-entitlements.mjs';

const valid = (prefix = 'V86687CW7Z') => `<?xml version="1.0" encoding="UTF-8"?>
<plist><dict>
  <key>application-identifier</key><string>${prefix}.app.routly.mobile</string>
  <key>keychain-access-groups</key><array><string>${prefix}.app.routly.mobile</string></array>
</dict></plist>`;

const dump = (xml, arm64 = false) => {
  const bytes = [...Buffer.from(xml, 'utf8')];
  const words = arm64
    ? Array.from({ length: Math.ceil(bytes.length / 4) }, (_, offset) => {
        const chunk = Buffer.from(bytes.slice(offset * 4, offset * 4 + 4));
        return chunk.length === 4
          ? [chunk.reverse().toString('hex')]
          : [...chunk].map((byte) => byte.toString(16).padStart(2, '0'));
      }).flat()
    : bytes.map((byte) => byte.toString(16).padStart(2, '0'));
  const columns = arm64 ? 4 : 16;
  let address = BigInt(`0x${arm64 ? '100012000' : '1000'}`);
  const rows = [];
  for (let offset = 0; offset < words.length; offset += columns) {
    const row = words.slice(offset, offset + columns);
    rows.push([address.toString(16).padStart(16, '0'), ...row].join(' '));
    address += BigInt(row.reduce((total, word) => total + word.length / 2, 0));
  }
  return `Contents of (__TEXT,__entitlements) section\n${rows.join('\n')}`;
};

test('decodes native byte tokens, ARM64 words, addresses and NUL padding', () => {
  for (const tail of [1, 2, 3]) {
    const unaligned = valid().padEnd(valid().length + (4 + tail - (valid().length % 4)), ' ');
    assert.equal(Buffer.byteLength(unaligned) % 4, tail);
    assert.equal(decodeOtoolSection(dump(unaligned)), unaligned);
    assert.equal(decodeOtoolSection(dump(unaligned, true)), unaligned);
  }
  assert.equal(decodeOtoolSection(dump(`${valid()}\0`)), valid());
  assert.equal(decodeOtoolSection(dump(valid()).replace(/^Contents.*\n/, '')), valid());
});

test('rejects malformed otool words rather than interpreting arbitrary hex as XML', () => {
  for (const output of [
    'Contents of (__TEXT,__entitlements) section\n0000000000001000 3c3f78z1',
    'Contents of (__TEXT,__entitlements) section\n0000000000001000 6c207665',
    'Contents of (__TEXT,__entitlements) section\n0000000000001000 3c3f786d6c',
  ]) {
    assert.throws(() => decodeOtoolSection(output));
  }
});

test('validates both real x86_64 and ARM64 entitlement slices without joining their XML', () => {
  // Hosted job 160633618556 produced this literal, unlabelled universal `otool -X` dump.
  const hostedOutput = readFileSync(
    new URL('./fixtures/multi-architecture.otool.txt', import.meta.url),
    'utf8',
  );
  const sections = assertSimulatorEntitlements('/build/Routly.app', () => hostedOutput);
  assert.equal(sections.length, 2);
  const hostedPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>application-identifier</key>
	<string>V86687CW7Z.app.routly.mobile</string>
	<key>keychain-access-groups</key>
	<array>
		<string>V86687CW7Z.app.routly.mobile</string>
	</array>
</dict>
</plist>
`;
  assert.deepEqual(
    sections.map(({ format, plist }) => ({ format, plist })),
    [
      { format: 'byte tokens', plist: hostedPlist },
      { format: 'ARM64 little-endian words', plist: hostedPlist },
    ],
  );
  assert.throws(() => decodeOtoolSection(hostedOutput), /each architecture/);

  const wrongGroup = valid().replace(
    '<string>V86687CW7Z.app.routly.mobile</string></array>',
    '<string>NOTRIGHT0.app.routly.mobile</string></array>',
  );
  const badSecond = dump(wrongGroup, true).replace(/^Contents.*\n/, '');
  assert.throws(
    () => assertSimulatorEntitlements('/build/Routly.app', () => `${dump(valid())}\n${badSecond}`),
    (error) => {
      assert.equal(error.actual, 'NOTRIGHT0.app.routly.mobile');
      assert.equal(error.expected, 'V86687CW7Z.app.routly.mobile');
      return true;
    },
  );
});

test('the runtime executable supplies XML entitlements with the application-owned group', () => {
  let command;
  assert.doesNotThrow(() =>
    assertSimulatorEntitlements('/build/Routly.app', (file, args, options) => {
      command = { file, args, options };
      return dump(valid(), true);
    }),
  );
  assert.deepEqual(command, {
    file: 'otool',
    args: ['-X', '-s', '__TEXT', '__entitlements', '/build/Routly.app/Routly'],
    options: { encoding: 'utf8' },
  });
});

test('the installed app has a substituted application prefix in both keychain identifiers', () => {
  assert.doesNotThrow(() => assertKeychainEntitlements(valid()));
  assert.doesNotThrow(() => assertKeychainEntitlements(valid('OTHER-TEAM123')));
});

for (const [label, plist] of [
  ['empty entitlements', '<?xml version="1.0"?><plist><dict /></plist>'],
  ['unsigned executable output', ''],
  ['malformed executable output', 'not an XML property list'],
  ['an empty application prefix', valid('')],
  [
    'an unexpanded prefix',
    '<key>application-identifier</key><string>$(AppIdentifierPrefix)app.routly.mobile</string>',
  ],
  [
    'an application without its own Keychain group',
    '<key>application-identifier</key><string>V86687CW7Z.app.routly.mobile</string>',
  ],
  [
    'a Keychain group outside the application identity',
    valid().replace(
      '<key>keychain-access-groups</key><array><string>V86687CW7Z',
      '<key>keychain-access-groups</key><array><string>ANOTHERAPP1',
    ),
  ],
]) {
  test(label, () => {
    assert.throws(() => decodeOtoolSection(plist));
    assert.throws(() => assertSimulatorEntitlements('/build/Routly.app', () => dump(plist)));
  });
}

test('a failed native entitlement query is visible', () => {
  assert.throws(() =>
    assertSimulatorEntitlements('/build/Routly.app', () => {
      throw new Error('otool: cannot open executable');
    }),
  );
});
