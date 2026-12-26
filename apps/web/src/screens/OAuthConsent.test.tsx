import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, api, type OAuthConsentRequest } from '@/api';
import { Consent, Request } from './OAuthConsent';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
vi.stubGlobal('window', globalThis);

vi.mock('@/api', async (original) => {
  const actual = await original<typeof import('@/api')>();
  return { ...actual, api: { ...actual.api, get: vi.fn(), post: vi.fn() } };
});

const textOf = (node: TestRenderer.ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const ask: OAuthConsentRequest = {
  pending: 'p1',
  redirect: null,
  app: { name: 'Example Chat', domain: 'chat.example.com' },
  fleet: 'Demo fleet',
  choices: ['read', 'write'],
};

const page = (data: OAuthConsentRequest, overrides: { access?: 'read' | 'write' } = {}) => (
  <Consent
    data={data}
    access={overrides.access ?? 'read'}
    onAccess={() => {}}
    busy={false}
    failed={null}
    onAllow={() => {}}
    onDeny={() => {}}
  />
);

describe('OAuth consent page', () => {
  it('names the app, its domain, the fleet and both access choices', () => {
    const html = renderToStaticMarkup(page(ask));
    expect(html).toContain('Connect Example Chat to Demo fleet?');
    expect(html).toContain('chat.example.com');
    expect(html).toContain('Read only');
    expect(html).toContain('Read and change');
    expect(html).toContain('Allow');
    expect(html).toContain('Deny');
  });

  it('offers no choice when the app only asked to read', () => {
    const html = renderToStaticMarkup(page({ ...ask, choices: ['read'] }));
    expect(html).toContain('Read only');
    expect(html).not.toContain('Read and change');
  });

  it('reads the request off the page query and follows a refusal redirect', async () => {
    vi.mocked(api.get).mockResolvedValue({
      ...ask,
      pending: null,
      redirect: 'https://chat.example.com/cb?error=access_denied',
      choices: null,
    });
    const go = vi.fn();
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <MemoryRouter initialEntries={['/oauth/authorize?client_id=x&scope=read']}>
          <Request onSignedOut={() => {}} go={go} />
        </MemoryRouter>,
      );
    });
    expect(api.get).toHaveBeenCalledWith('/oauth/request?client_id=x&scope=read');
    expect(go).toHaveBeenCalledWith('https://chat.example.com/cb?error=access_denied');
    await act(async () => renderer!.unmount());
  });

  it('returns to the door when reading the request meets an ended session', async () => {
    vi.mocked(api.get).mockRejectedValue(new ApiError(401, 'sign in'));
    const onSignedOut = vi.fn();
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <MemoryRouter initialEntries={['/oauth/authorize?client_id=x']}>
          <Request onSignedOut={onSignedOut} go={() => {}} />
        </MemoryRouter>,
      );
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(onSignedOut).toHaveBeenCalled();
    expect(JSON.stringify(renderer!.toJSON())).not.toContain('App connection');
    await act(async () => renderer!.unmount());
  });

  it('posts the decision and follows the redirect the server answers', async () => {
    vi.mocked(api.get).mockResolvedValue({ ...ask, choices: ['read'] });
    vi.mocked(api.post).mockResolvedValue({ redirect: 'https://chat.example.com/cb?code=c1' });
    const go = vi.fn();
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <MemoryRouter initialEntries={['/oauth/authorize?client_id=x']}>
          <Request onSignedOut={() => {}} go={go} />
        </MemoryRouter>,
      );
    });
    const allow = renderer!.root
      .findAllByType('button')
      .find((button) => textOf(button) === 'Allow');
    if (!allow) throw new Error('no Allow button');
    await act(async () => {
      allow.props.onClick();
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(api.post).toHaveBeenCalledWith('/oauth/consent', {
      pending: 'p1',
      decision: 'allow',
      access: 'read',
    });
    expect(go).toHaveBeenCalledWith('https://chat.example.com/cb?code=c1');
    await act(async () => renderer!.unmount());
  });

  it('returns to the door when the answer meets an ended session', async () => {
    vi.mocked(api.get).mockResolvedValue({ ...ask, choices: ['read'] });
    vi.mocked(api.post).mockRejectedValue(new ApiError(401, 'sign in'));
    const onSignedOut = vi.fn();
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <MemoryRouter initialEntries={['/oauth/authorize?client_id=x']}>
          <Request onSignedOut={onSignedOut} go={() => {}} />
        </MemoryRouter>,
      );
    });
    const allow = renderer!.root
      .findAllByType('button')
      .find((button) => textOf(button) === 'Allow');
    if (!allow) throw new Error('no Allow button');
    await act(async () => {
      allow.props.onClick();
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(onSignedOut).toHaveBeenCalled();
    expect(textOf(renderer!.root)).not.toContain('sign in');
    await act(async () => renderer!.unmount());
  });
});
