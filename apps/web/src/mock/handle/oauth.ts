// The demo's consent page: an app that is not really there asks to connect to the demo fleet.
import type { Body } from './index.js';
import { refusal, settings } from './settings.js';

const APP = { name: 'Example chat', domain: 'chat.example.com' };

export function handleOAuth(
  root: string | undefined,
  method: string,
  one: string | undefined,
  _two: string | undefined,
  query: URLSearchParams,
  body: Body,
  _seg: string[],
): unknown {
  if (root !== 'oauth') return undefined;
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
