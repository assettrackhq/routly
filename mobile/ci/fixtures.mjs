// The collector compares this sanitized manifest with observations from the app, not with CSV text.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const document = JSON.parse(readFileSync(resolve(root, 'packages/contract/openapi.json'), 'utf8'));
const request = (method, path, status = 200, contractPath = path, query = []) => {
  const answer = document.paths[contractPath]?.[method.toLowerCase()]?.responses[String(status)];
  if (!answer) throw new Error('The management manifest does not follow the contract.');
  return { method, path, query, status };
};
// One preview and one apply are the same real import route. Their two UI states are asserted
// separately; these observations deliberately never include either request's body.
const expected = [
  request('GET', '/v1/auth/me', 401),
  request('POST', '/v1/auth/sign-in'),
  // The shared tab layout polls this read on relaunch, before management is opened.
  request('GET', '/v1/events', 200, '/v1/events', [
    ['page', '1'],
    ['pageSize', '1'],
    ['review', 'new'],
  ]),
  request('GET', '/v1/vehicles'),
  // The default Fleet tab loads zones both after sign-in and after the authenticated relaunch.
  request('GET', '/v1/zones'),
  request('GET', '/v1/auth/me'),
  request('GET', '/v1/users/allowed'),
  request('GET', '/v1/unit-groups'),
  request('POST', '/v1/unit-groups', 201),
  request('PATCH', '/v1/unit-groups/g1', 200, '/v1/unit-groups/{id}'),
  request('DELETE', '/v1/unit-groups/g1', 409, '/v1/unit-groups/{id}'),
  request('POST', '/v1/vehicles/import'),
];
const output = resolve(
  process.argv[2] ?? join(mkdtempSync(join(tmpdir(), 'routly-management-')), 'expected.json'),
);
writeFileSync(output, JSON.stringify(expected, null, 2));
console.log(`Expected management requests written to ${output}`);
