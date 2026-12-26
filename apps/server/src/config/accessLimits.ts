// Letting a person in: invites, resets, keys, the door's patience. Part of the `limits` table,
// kept apart only for its length.

import { num } from './env.js';
import { DAY_MS, MINUTE_MS, SECOND_MS } from './time.js';

export const accessLimits = {
  /// A chat app's Client ID Metadata Document: what fetching it may cost this server, and how long
  /// what it fetched is trusted.
  oauthClient: {
    /// Protects the server: the most of a metadata document that is read into memory. A document is
    /// a name, a client id and a short list of redirect URIs; a larger body is refused unread.
    bytes: num('FS_OAUTH_CLIENT_BYTES', 65536),
    /// Protects the server: how long one fetch of a stranger's address may hold a request before it
    /// is abandoned.
    timeout: num('FS_OAUTH_CLIENT_TIMEOUT_SECONDS', 5) * SECOND_MS,
    /// Product threshold: how long a fetched document is cached before the authorisation server
    /// reads it again, so an app that changes its redirect URIs is picked up within the hour.
    cache: num('FS_OAUTH_CLIENT_CACHE_MINUTES', 60) * MINUTE_MS,
    /// Protects the server: redirect URIs one document may list, each one a string stored in the
    /// client row. An app needs a handful; a document with more is refused.
    redirectUrisMost: num('FS_OAUTH_CLIENT_REDIRECTS_MOST', 20),
    /// Protects the server: the longest client name kept in the client row and shown on the
    /// consent page. An app name is a handful of words; a document claiming a book is refused.
    nameChars: num('FS_OAUTH_CLIENT_NAME_CHARS', 120),
  },
  /// Letting a person in.
  access: {
    invite: num('FS_INVITE_DAYS', 7) * DAY_MS,
    /// A reset letter is read within the hour or asked for again; a link that lives longer is one
    /// more thing a mailbox someone else reads later can be used for.
    reset: num('FS_RESET_MINUTES', 60) * MINUTE_MS,
    /// How long the link that confirms a new sign-in address works, for the same reason.
    emailChange: num('FS_EMAIL_CHANGE_MINUTES', 60) * MINUTE_MS,
    /// How long a fresh two-factor secret waits for its first code before it has to be made again.
    twoFactorPending: num('FS_TWOFACTOR_PENDING_MINUTES', 10) * MINUTE_MS,
    /// Wrong answers at the door before the next try has to wait, how long a run of them is
    /// remembered, and the longest that wait grows to. A wait and not a lock: an account somebody
    /// else can lock is an account its owner can be kept out of.
    attempts: num('FS_SIGN_IN_ATTEMPTS', 5),
    attemptWindow: num('FS_SIGN_IN_WINDOW_MINUTES', 15) * MINUTE_MS,
    attemptWaitMost: num('FS_SIGN_IN_WAIT_SECONDS', 60) * SECOND_MS,
    /// Password attempts one address may start in a window, including ones across accounts: the
    /// account count alone lets a guesser evade its wait before another expensive scrypt check.
    /// An office shares one address, so this is a ceiling on a flood rather than a few colleagues.
    signInStarts: num('FS_SIGN_IN_STARTS', 60),
    signInStartWindow: num('FS_SIGN_IN_START_WINDOW_MINUTES', 10) * MINUTE_MS,
    /// How long one sign-in may hold its account's turn: longer than a password check ever takes.
    attemptHold: num('FS_SIGN_IN_HOLD_SECONDS', 10) * SECOND_MS,
    /// A key's last-used time is stamped at most this often: a busy agent would otherwise turn every
    /// call into a write to the same row.
    keyTouch: num('FS_KEY_TOUCH_SECONDS', 60) * SECOND_MS,
    /// API keys one person may hold live at once. Protects the server: each key is a row read in
    /// the owner's list, and a script minting in a loop would grow the key table and its audit log
    /// without limit. A revoked key does not count, so revoking one makes room for the next.
    keysMost: num('FS_KEYS_MOST', 25),
    /// How long a code `routly login` prints waits for a person to approve it, and how often
    /// the terminal asks whether they have. Long enough to sign in to the console first.
    deviceLife: num('FS_DEVICE_MINUTES', 10) * MINUTE_MS,
    devicePoll: num('FS_DEVICE_POLL_SECONDS', 5) * SECOND_MS,
    /// Sign-ins one address may start in a window: a person runs `routly login` a few times,
    /// a script that floods the route fills the table and costs a sweep each time.
    deviceStarts: num('FS_DEVICE_STARTS', 10),
    deviceStartWindow: num('FS_DEVICE_START_WINDOW_MINUTES', 10) * MINUTE_MS,
    /// How long a passkey's challenge waits for the browser's answer: time to find a security key,
    /// and no longer than an open dialog is worth.
    passkeyPending: num('FS_PASSKEY_PENDING_MINUTES', 5) * MINUTE_MS,
    /// Passkey sign-ins one address may start in a window. Protects the server: anyone may ask, and
    /// each start keeps a challenge. More than for a terminal, because an office shares one address.
    passkeyStarts: num('FS_PASSKEY_STARTS', 60),
    passkeyStartWindow: num('FS_PASSKEY_START_WINDOW_MINUTES', 10) * MINUTE_MS,
    /// Passkeys one person may hold. Protects the server: the browser is sent all of them each time
    /// one is added, and nobody has twenty devices to sign in from.
    passkeysMost: num('FS_PASSKEYS_MOST', 20),
  },
  /// A chat app connected to the install over OAuth: how long a code and its tokens last, and the
  /// ceilings that keep grants from growing without limit.
  oauth: {
    /// Product threshold: how long the client has to exchange an authorisation code. The design's
    /// starting value; a shorter life narrows the window a leaked code could be used in, and a code
    /// presented twice ends the whole grant.
    codeLife: num('FS_OAUTH_CODE_SECONDS', 60) * SECOND_MS,
    /// Product threshold: how long an access token opens the MCP server before the client refreshes
    /// it. One hour keeps a disconnected grant from outliving the disconnect by long.
    accessLife: num('FS_OAUTH_ACCESS_MINUTES', 60) * MINUTE_MS,
    /// Product threshold: how long a refresh token works before the person has to connect the app
    /// again. Thirty days is the design's starting value; every exchange rotates it.
    refreshLife: num('FS_OAUTH_REFRESH_DAYS', 30) * DAY_MS,
    /// Protects the server: live grants one person may hold at once, each one a row read in Account
    /// and in the consent list. A revoked grant does not count, so disconnecting one makes room.
    grantsMost: num('FS_OAUTH_GRANTS_MOST', 25),
    /// Protects the server: a grant's last-used time is stamped at most this often, so a busy chat
    /// app does not turn every call into a write to the same row.
    grantTouch: num('FS_OAUTH_TOUCH_SECONDS', 60) * SECOND_MS,
    /// Product threshold: how long the person has to answer the consent page before the app has to
    /// send them back. Ten minutes is time to sign in and read what the app asks, and short enough
    /// that a request left open is no longer answerable long after it was shown.
    consentLife: num('FS_OAUTH_CONSENT_MINUTES', 10) * MINUTE_MS,
    /// Protects the server: the longest `state` an app may send and have echoed on its redirect. A
    /// state is a nonce or a return path, not a payload; a longer one is refused rather than kept
    /// in a row and sent back out.
    stateChars: num('FS_OAUTH_STATE_CHARS', 512),
  },
};
