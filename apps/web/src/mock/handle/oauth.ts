// The demo's consent page and Account: an app that is not really there asks to connect to the demo
// fleet, and two live grants give Account something real to list and disconnect.
import type { OAuthGrantInfo } from '@routly/contract';
import { back, DAY, HOUR, me } from '../fixtures/index.js';
import type { Body } from './index.js';
import { refusal, settings } from './settings.js';

const APP = { name: 'Example chat', domain: 'chat.example.com' };

const grants: OAuthGrantInfo[] = [
  {
    id: 'demo-grant-chat',
    clientName: 'Example Chat',
    clientDomain: 'chat.example.com',
    person: { id: me.id, name: me.name },
    access: 'write',
    createdAt: back(5 * DAY),
    lastUsedAt: back(2 * HOUR),
  },
  {
    id: 'demo-grant-assistant',
    clientName: 'Fleet Assistant',
    clientDomain: 'assistant.example.com',
    person: { id: 'demo-dispatcher', name: 'Dana Dispatcher' },
    access: 'read',
    createdAt: back(12 * DAY),
    lastUsedAt: null,
  },
];

export function handleOAuth(
  root: string | undefined,
  method: string,
  one: string | undefined,
  two: string | undefined,
  query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root !== 'oauth') return undefined;
  if (one === 'grants' && method === 'GET') {
    return { grants: two === 'all' ? grants : grants.filter((grant) => grant.person.id === me.id) };
  }
  if (one === 'grants' && two && method === 'DELETE') {
    const index = grants.findIndex((grant) => grant.id === two);
    if (index === -1) return refusal('no such connected app', 404);
    grants.splice(index, 1);
    return { ok: true };
  }
  if (one === 'request' && method === 'GET') {
    if (!query.get('client_id')) return refusal('client_id is required', 400);
    if (!query.get('redirect_uri')) return refusal('redirect_uri is required', 400);
    const asked = (query.get('scope') ?? '').split(/\s+/).filter(Boolean);
    return {
      pending: 'demo-pending',
      redirect: null,
      app: APP,
      fleet: settings.fleetName,
      choices: asked.includes('write') ? ['read', 'write'] : ['read'],
    };
  }
  if (one === 'consent' && method === 'POST') {
    const back = new URL(`https://${APP.domain}/callback`);
    back.searchParams.set('state', 'demo');
    if (body.decision === 'deny') back.searchParams.set('error', 'access_denied');
    else back.searchParams.set('code', 'demo-code');
    return { redirect: back.toString() };
  }
  return undefined;
}
