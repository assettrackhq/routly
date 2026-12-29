// A person's own ChatGPT plan, connected to this install: the issued client ID bound to the
// verified OpenAI subject and workspace, and the rotating tokens sealed with FS_SECRET_KEY under
// that person's own context. Nobody else's row opens their secret, and nothing here reaches the
// browser, a log or the audit.
import { pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { user } from './access.js';
import { byOrg, orgId, stamp } from './shared.js';

/// One person's ChatGPT plan connection. The credential belongs to the person whose user_id it
/// carries; the host it was made through is kept so a copy moved to another host is refused.
export const chatGptConnection = pgTable(
  'chatgpt_connection',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /// This install host's stable `ext_agent_host_id`, the one the deposit was made against.
    hostId: text('host_id').notNull(),
    /// Issued by OpenAI for the user and workspace: `oaiapp_…`, never `dynamic_agent_client`.
    clientId: text('client_id').notNull(),
    /// The verified ID-token subject. Identity for this connection; never an email.
    subject: text('subject').notNull(),
    /// What the person sees as their account: the validated email, when the token carries one.
    email: text('email'),
    /// The ChatGPT workspace the issued client is bound to, when the ID token names one.
    workspace: text('workspace'),
    /// Granted scopes, space-separated, as the token endpoint returned them.
    scope: text('scope').notNull(),
    /// A model this account lists at GET /v1/models, chosen at connection time; never a list in code.
    model: text('model').notNull(),
    refreshSealed: text('refresh_sealed').notNull(),
    accessSealed: text('access_sealed').notNull(),
    accessExpiresAt: stamp('access_expires_at').notNull(),
    createdAt: stamp('created_at').notNull().defaultNow(),
    updatedAt: stamp('updated_at').notNull().defaultNow(),
    lastUsedAt: stamp('last_used_at'),
  },
  (t) => [uniqueIndex('chatgpt_connection_user').on(t.userId), byOrg('chatgpt_connection', t)],
);

/// This install host's stable `ext_agent_host_id`. One row per organisation that has approved a
/// ChatGPT connection or started one; a host moved to another machine keeps its id because the
/// issued client is bound to it, and a deposit naming another host is refused.
export const chatGptHost = pgTable(
  'chatgpt_host',
  {
    orgId: orgId(),
    id: text('id').primaryKey(),
    createdAt: stamp('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('chatgpt_host_org').on(t.orgId)],
  // The unique index already leads with org_id, so the policy needs no second index.
);
