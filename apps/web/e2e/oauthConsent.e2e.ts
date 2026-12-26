// The consent page a chat app sends a browser to: signed out it asks for the session, signed in it
// names the app and the fleet and posts the answer before sending the browser back to the app.
import { expect, test } from '@playwright/test';

const ASK = {
  pending: 'p1',
  redirect: null,
  app: { name: 'Example Chat', domain: 'chat.example.com' },
  fleet: 'Demo fleet',
  choices: ['read', 'write'],
};

test.describe('signed in', () => {
  test('returns to the door when the request reads as an ended session', async ({ page }) => {
    await page.route(/\/v1\/oauth\/request/, (route) =>
      route.fulfill({ status: 401, json: { error: 'sign in' } }),
    );
    await page.goto('/oauth/authorize?client_id=x&scope=read');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText('Connect Example Chat')).toHaveCount(0);
  });

  test('returns to the door when the decision meets an ended session', async ({ page }) => {
    await page.route(/\/v1\/oauth\/request/, (route) => route.fulfill({ json: ASK }));
    await page.route('**/v1/oauth/consent', (route) =>
      route.fulfill({ status: 401, json: { error: 'sign in' } }),
    );
    await page.goto('/oauth/authorize?client_id=x&scope=read%20write');
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText('sign in', { exact: true })).toHaveCount(0);
  });

  test('names the app and sends the browser back with the answer', async ({ page }) => {
    await page.route(/\/v1\/oauth\/request/, (route) => route.fulfill({ json: ASK }));
    await page.route('**/v1/oauth/consent', (route) =>
      route.fulfill({ json: { redirect: 'https://chat.example.com/cb?code=c1&state=s1' } }),
    );
    await page.route('https://chat.example.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: 'app' }),
    );
    await page.goto('/oauth/authorize?client_id=x&scope=read%20write');
    await expect(
      page.getByRole('heading', { name: 'Connect Example Chat to Demo fleet?' }),
    ).toBeVisible();
    await expect(page.getByText('chat.example.com')).toBeVisible();
    const sent = page.waitForRequest(
      (r) => r.url().endsWith('/v1/oauth/consent') && r.method() === 'POST',
    );
    await page.getByRole('button', { name: 'Read and change' }).click();
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    expect((await sent).postDataJSON()).toEqual({
      pending: 'p1',
      decision: 'allow',
      access: 'write',
    });
    await page.waitForURL('https://chat.example.com/cb?code=c1&state=s1');
  });
});

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('asks for the session before showing the request', async ({ page }) => {
    await page.goto('/oauth/authorize?client_id=x');
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByText('Connect Example Chat')).toHaveCount(0);
  });
});
