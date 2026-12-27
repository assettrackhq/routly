// What a chat app may do once a person connects it, and the two kinds of token behind the grant.
// No zod in here, so the server's schema and the console read the same two lists.

/// Read only is the default and lets a tool that only looks at the fleet through; write reaches
/// what the person's role and the key ceiling allow, and nothing outside them.
export const OAUTH_ACCESS = ['read', 'write'] as const;
export type OAuthAccess = (typeof OAUTH_ACCESS)[number];

/// Access tokens open the MCP server for an hour; refresh tokens get a new pair and are rotated.
export const OAUTH_TOKEN_KINDS = ['access', 'refresh'] as const;
export type OAuthTokenKind = (typeof OAUTH_TOKEN_KINDS)[number];

/// An OpenAI verification token is public printable text, not a credential. Its format and size
/// bound the well-known response and the Settings editor alike; neither carries markup or a line.
export const OPENAI_CHALLENGE_MOST = 512;
