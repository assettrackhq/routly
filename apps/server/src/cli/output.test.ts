import { expect, it } from 'vitest';
import { openerFor } from './output.js';

it('opens a browser without a shell on every platform', () => {
  const url = 'https://auth.openai.com/authorize?client_id=x&scope=y';
  expect(openerFor('darwin', url)).toEqual(['open', [url]]);
  /// `cmd /c start` would read `&` as a command separator and truncate the URL; rundll32 takes the
  /// address as one argument and never invokes a shell.
  expect(openerFor('win32', url)).toEqual(['rundll32', ['url.dll,FileProtocolHandler', url]]);
  expect(openerFor('linux', url)).toEqual(['xdg-open', [url]]);
});
