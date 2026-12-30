// The catalogue is the contract's list served whole to a signed-in reader, and to none else.

import { UNIT_MODELS } from '@routly/contract';
import { expect, it } from 'vitest';
import type { User } from '../db/schema.js';

process.env.FS_CONTRACT_CHECK = 'on';

const { db } = await import('../db/client.js');
const { user } = await import('../db/schema.js');
const { hashPassword } = await import('../auth/password.js');
const { deps } = await import('../ports/index.js');
const { buildApp } = await import('../app.js');

const PASSWORD = 'a password long enough';
const HASH = await hashPassword(PASSWORD);
const person: User = {
  id: 'reader',
  email: 'reader@example.com',
  name: 'Reader',
  role: 'viewer',
  firstName: '',
  lastName: '',
  passwordHash: HASH,
  totpSecret: null,
  totpBackupHashes: null,
  signInVersion: 1,
  appearance: null,
  measurement: null,
  timezone: null,
  notifying: null,
  createdAt: new Date(0),
  lastSeenAt: null,
};
await db.insert(user).values(person);

const app = buildApp(deps());

const signIn = await app.request('/v1/auth/sign-in', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'reader@example.com', password: PASSWORD }),
});
const signedIn = signIn.headers.get('set-cookie') ?? '';

it('answers a signed-in reader with the whole catalogue', async () => {
  const res = await app.request('/v1/unit-models', { headers: { cookie: signedIn } });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ models: UNIT_MODELS });
});

it('refuses a request with no session', async () => {
  const res = await app.request('/v1/unit-models');
  expect(res.status).toBe(401);
});
