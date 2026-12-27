// Connected apps in Account: people list and disconnect their own grants, while whoever manages
// keys may see and disconnect everybody's. No token ever crosses this surface.
import { can } from '@routly/contract/plain';
import { Hono } from 'hono';
import { disconnectOAuthGrant, listOAuthGrants } from '../domain/oauthGrants/index.js';
import { audited, may, signedIn, type Vars } from './kit.js';

export const oauthGrants = new Hono<Vars>();

oauthGrants.get('/grants', signedIn, async (c) =>
  c.json({ grants: await listOAuthGrants(c.get('user')!.id) }),
);

oauthGrants.get('/grants/all', may('keys.write'), async (c) =>
  c.json({ grants: await listOAuthGrants() }),
);

oauthGrants.delete('/grants/:id', signedIn, async (c) => {
  const me = c.get('user')!;
  /// Ownership is part of the lookup for everyone else, not a filter applied after reading it.
  const found = await disconnectOAuthGrant(
    c.req.param('id'),
    can(me.role, 'keys.write') ? undefined : me.id,
  );
  if (!found) return c.json({ error: 'no such connected app' }, 404);
  if (found.revoked) {
    await audited(c, 'oauth.revoke', found.grant.id, {
      app: found.grant.clientName,
      clientId: found.grant.clientId,
      person: found.personName,
      personId: found.grant.userId,
      access: found.grant.access,
      lastUsedAt: found.grant.lastUsedAt,
    });
  }
  return c.json({ ok: true as const });
});
