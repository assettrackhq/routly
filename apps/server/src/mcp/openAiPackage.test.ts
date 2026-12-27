import { existsSync, readFileSync } from 'node:fs';
import { MCP_TOOLS } from '@routly/contract';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync('../../plugin/plugin.json', 'utf8'));
const config = JSON.parse(readFileSync('../../plugin/mcp.json', 'utf8')).mcpServers.routly;
const listing = manifest.extensions['com.openai'].interface;
const review = manifest.extensions['com.openai'].review;
const guide = readFileSync('../../plugin/clients/chatgpt.md', 'utf8');
const toolNames = new Set(MCP_TOOLS.map((tool) => tool.name));

/// OpenAI's dark-theme listing colour must remain legible against its #212121 surface.
function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return channel(1) * 0.2126 + channel(3) * 0.7152 + channel(5) * 0.0722;
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

it('uses OpenAI listing names, with real support links and included local icons', () => {
  for (const key of [
    'displayName',
    'shortDescription',
    'longDescription',
    'developerName',
    'category',
    'capabilities',
    'websiteURL',
    'supportURL',
    'privacyPolicyURL',
    'termsOfServiceURL',
    'defaultPrompt',
    'brandColor',
    'brandColorDark',
    'composerIcon',
    'composerIconDark',
    'logo',
    'logoDark',
  ])
    expect(listing[key], key).toBeDefined();
  for (const key of ['support_info', 'short_description', 'long_description', 'icons'])
    expect(listing[key], key).toBeUndefined();
  expect(manifest.extensions['com.openai'].auth).toBeUndefined();
  expect(listing.shortDescription.length).toBeLessThanOrEqual(30);
  expect(contrast(listing.brandColorDark, '#212121')).toBeGreaterThanOrEqual(2);
  const publication = manifest.extensions['com.openai'].publication;
  expect(Object.keys(publication)).toEqual(['release_notes']);
  expect(publication.release_notes).toBeTypeOf('string');
  for (const key of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL'])
    expect(new URL(listing[key]).protocol).toBe('https:');
  for (const image of ['composerIcon', 'composerIconDark', 'logo', 'logoDark']) {
    expect(listing[image].startsWith('./assets/')).toBe(true);
    expect(existsSync(`../../plugin/${listing[image].slice(2)}`)).toBe(true);
  }
});

describe('OpenAI review cases', () => {
  it('supplies five cases that name real tools and an observable outcome', () => {
    expect(review.test_cases.positive).toHaveLength(5);
    for (const row of review.test_cases.positive) {
      expect(row.description).toBeTypeOf('string');
      expect(row.prompt).toBeTypeOf('string');
      expect(row.expected_behavior).toBeTypeOf('string');
      expect(row.expected_outcome).toBeUndefined();
      expect(row.tools).toBeUndefined();
      expect(row.tools_triggered).toBeTypeOf('string');
      expect(Object.keys(row).sort()).toEqual(
        ['description', 'expected_behavior', 'prompt', 'tools_triggered'].sort(),
      );
      for (const tool of row.tools_triggered.split(', ')) expect(toolNames, tool).toContain(tool);
    }
  });

  it('supplies three explicit refusal cases and a release-notes string', () => {
    expect(review.test_cases.negative).toHaveLength(3);
    for (const row of review.test_cases.negative) {
      expect(row.description).toBeTypeOf('string');
      expect(row.prompt).toBeTypeOf('string');
      expect(Object.keys(row).sort()).toEqual(['description', 'prompt'].sort());
    }
    expect(review.positive_cases).toBeUndefined();
    expect(review.negative_cases).toBeUndefined();
    const readOnly = review.test_cases.negative.find((row: { prompt: string }) =>
      row.prompt.includes('Read only'),
    );
    expect(readOnly?.prompt).toContain('update_unit');
    expect(MCP_TOOLS.find((tool) => tool.name === 'update_unit')).toMatchObject({ writes: true });
    expect(manifest.extensions['com.openai'].publication.release_notes).toBeTypeOf('string');
  });

  it('describes the compose share destination without promising an absolute URL', () => {
    const sharing = review.test_cases.positive.find((row: { tools_triggered: string }) =>
      row.tools_triggered.split(', ').includes('share_clip'),
    );
    expect(sharing.expected_behavior).toContain('public host and ending in `/share/<token>`');
    expect(sharing.expected_behavior).not.toContain('working share URL');
  });
});

it('pairs the MCP placeholder with real OAuth paths on the same API origin', () => {
  expect(config.type).toBe('streamable-http');
  expect(new URL(config.url).pathname).toBe('/v1/mcp');
  const auth = config.extensions['com.openai'].auth;
  expect(auth.type).toBe('oauth');
  expect(auth.client).toEqual({ mode: 'cimd' });
  expect(new URL(auth.authorizationUrl).origin).toBe(new URL(config.url).origin);
  expect(new URL(auth.tokenUrl).origin).toBe(new URL(config.url).origin);
  expect(new URL(auth.authorizationUrl).pathname).toBe('/oauth/authorize');
  expect(new URL(auth.tokenUrl).pathname).toBe('/v1/oauth/token');
  expect(guide).toContain('is a **template**, not a running Routly');
});

it('names the OAuth settings and refusal codes the server actually uses', () => {
  expect(guide).toContain('FS_PUBLIC_URL');
  expect(guide).toContain('FS_PUBLIC_HOST');
  expect(guide).toContain('bare hostname or IP address that cameras dial');
  expect(guide).toContain('gateway gives the same value to cameras');
  expect(guide).toContain('Never set it to an `https://`');
  expect(guide).not.toContain('`FS_PUBLIC_HOST` to the public HTTPS origin');
  expect(guide).toContain("installation's `FS_PUBLIC_URL` and all four");
  expect(guide).not.toContain('FS_OAUTH_SIGNING_KEY');
  expect(guide).toContain('Account → Connected apps');
  expect(guide).toContain('12584461-developing-mode-and-mcp-apps-in-chatgpt');
  expect(guide).not.toContain('12943352');
  for (const code of ['not_allowed', 'insufficient_scope', 'expired', 'no_key', 'unknown_key'])
    expect(guide).toContain(`\`${code}\``);
  for (const code of ['ROLE', 'WRITE', 'KEY_SCOPE', 'EXPIRED', 'MCP'])
    expect(guide).not.toContain(`\`${code}\``);
});
