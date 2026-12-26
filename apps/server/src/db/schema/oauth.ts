// A chat app a person connected to Routly: the app's cached metadata document, the grant the person
// gave it, and the short-lived code and opaque tokens behind that grant. Every secret is kept as a
// SHA-256 only, like a key, so a stolen database is not a stolen sign-in.
import { OAUTH_ACCESS, OAUTH_TOKEN_KINDS } from '@routly/contract';
import { index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { user } from './access.js';
import { byOrg, orgId, type Row, stamp } from './shared.js';

/**
 * The Client ID Metadata Document of an app, cached for the organisation: its own name and the
 * redirect URIs it may be sent back to. Fetched again once older than `FS_OAUTH_CLIENT_CACHE_MINUTES`.
 */
export const oauthClient = pgTable(
  'oauth_client',
  {
    orgId: orgId(),
    /// The document's URL, which is also the `client_id` the app sends.
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    redirectUris: jsonb('redirect_uris').notNull().$type<string[]>(),
    fetchedAt: stamp('fetched_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.clientId] }), byOrg('oauth_client', t)],
);

/**
 * One person's permission for one app to act as them over OAuth: what it may do (`read` or
 * `write`), against which resource, and whether it is still live. Access tokens carry the grant's
 * access and the person's role is read at each call, never stored here.
 */
export const oauthGrant = pgTable(
  'oauth_grant',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /// The app's `client_id` (its metadata document URL) and the name it gave, kept as a snapshot
    /// so the grant survives the cache row and Account can name the app without a fetch.
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull().default(''),
    /// The protected resource the grant was issued for, checked on every call.
    resource: text('resource').notNull(),
    access: text('access', { enum: OAUTH_ACCESS }).notNull().default('read'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    lastUsedAt: stamp('last_used_at'),
    /// Set when the person disconnects the app, a code or refresh token is reused, or the grant is
    /// revoked through the revocation endpoint. Every token behind it stops at once.
    revokedAt: stamp('revoked_at'),
  },
  (t) => [index('oauth_grant_user').on(t.userId), byOrg('oauth_grant', t)],
);

/**
 * An authorisation code handed to the app's redirect URI. It lives for seconds, is spent once, and
 * carries the PKCE challenge the token exchange must answer. A code presented twice ends the grant.
 */
export const oauthCode = pgTable(
  'oauth_code',
  {
    orgId: orgId(),
    /// The SHA-256 of the code the app was handed, never the code itself.
    hash: text('hash').primaryKey(),
    grantId: text('grant_id')
      .notNull()
      .references(() => oauthGrant.id, { onDelete: 'cascade' }),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    usedAt: stamp('used_at'),
  },
  (t) => [index('oauth_code_grant').on(t.grantId), byOrg('oauth_code', t)],
);

/**
 * An opaque token behind a grant: an access token for the MCP server, or a refresh token that is
 * rotated on every use. A refresh token already rotated and presented again ends the whole grant.
 */
export const oauthToken = pgTable(
  'oauth_token',
  {
    orgId: orgId(),
    /// The SHA-256 of the token the app was handed, never the token itself.
    hash: text('hash').primaryKey(),
    grantId: text('grant_id')
      .notNull()
      .references(() => oauthGrant.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: OAUTH_TOKEN_KINDS }).notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    /// Set when a refresh token has been exchanged for its successor; a second exchange is reuse.
    rotatedAt: stamp('rotated_at'),
  },
  (t) => [
    index('oauth_token_grant').on(t.grantId),
    index('oauth_token_expiry').on(t.expiresAt),
    byOrg('oauth_token', t),
  ],
);

/**
 * One authorisation request waiting on the person's decision at the consent page: everything the
 * app asked for, kept server-side so the form's POST carries only the random id the page was handed
 * — the form's CSRF token too. Only its SHA-256 is stored; it is spent once, by the person it
 * names, before `limits.oauth.consentLife`.
 */
export const oauthPending = pgTable(
  'oauth_pending',
  {
    orgId: orgId(),
    /// The SHA-256 of the single-use request id the consent form carries, never the id itself.
    hash: text('hash').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    clientName: text('client_name').notNull(),
    redirectUri: text('redirect_uri').notNull(),
    codeChallenge: text('code_challenge').notNull(),
    resource: text('resource').notNull(),
    /// The most the app asked for: `read`, or `write` when it asked to change things.
    access: text('access', { enum: OAUTH_ACCESS }).notNull(),
    /// The app's own `state`, handed back on the redirect untouched.
    state: text('state'),
    createdAt: stamp('created_at').notNull().defaultNow(),
    expiresAt: stamp('expires_at').notNull(),
    usedAt: stamp('used_at'),
  },
  (t) => [
    index('oauth_pending_user').on(t.userId),
    index('oauth_pending_expiry').on(t.expiresAt),
    byOrg('oauth_pending', t),
  ],
);

export type OAuthClient = Row<typeof oauthClient>;
export type OAuthGrant = Row<typeof oauthGrant>;
export type OAuthPending = Row<typeof oauthPending>;
