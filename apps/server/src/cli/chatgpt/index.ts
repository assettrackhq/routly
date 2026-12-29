// `routly chatgpt connect`: bring a person's own ChatGPT plan to the install they are signed in
// to. PKCE and the loopback listener happen on the person's computer, the approval happens in the
// console with the same device code `routly login` uses, and the tokens are deposited once over
// HTTPS under that approval. No token goes to the console, a log or a command line.
import type { Flags } from '../fields.js';
import { installOf, installUrl } from '../login.js';
import { answer, EXIT, forMachine, note, openInBrowser, refuse, usage } from '../output.js';
import { connectChatGpt } from './connect.js';
import { FlowError, secureInstall } from './flow.js';

export { type ConnectOptions, connectChatGpt } from './connect.js';
export { FlowError, secureInstall } from './flow.js';

export async function chatgpt(words: string[], flags: Flags): Promise<void> {
  const machine = forMachine(flags.json === true);
  if (words[0] !== 'connect' || words.length > 1)
    usage(
      machine,
      'only `routly chatgpt connect` for now',
      'Run `routly chatgpt connect [--url <install>]`.',
    );
  if (flags.url === true)
    usage(machine, '--url needs a value', 'e.g. --url https://fleet.example.com');
  const install = typeof flags.url === 'string' ? installOf(flags.url) : installUrl();
  if (!secureInstall(install))
    refuse(
      machine,
      {
        error: `${install} is not an HTTPS address`,
        code: 'insecure',
        hint: 'Use the install’s https:// address; tokens are deposited only over HTTPS (a loopback install is the one exception).',
      },
      EXIT.usage,
    );
  try {
    const connected = await connectChatGpt({
      install,
      onPending: ({ userCode, verifyUrl, authorizeUrl }) => {
        if (machine) {
          process.stderr.write(
            `${JSON.stringify({ state: 'pending', userCode, verifyUrl, authorizeUrl })}\n`,
          );
          return;
        }
        note(`Approve the code ${userCode} at ${verifyUrl}`);
        note(`Then sign in to ChatGPT at ${authorizeUrl}`);
        openInBrowser(verifyUrl);
        openInBrowser(authorizeUrl);
      },
    });
    answer(machine, {
      url: install,
      connected: true,
      account: connected.account,
      workspace: connected.workspace,
      connectedAt: connected.connectedAt,
    });
  } catch (error) {
    if (!(error instanceof FlowError)) throw error;
    refuse(
      machine,
      { error: error.message, code: error.code, hint: error.hint },
      error.code === 'unreachable' ? EXIT.unreachable : EXIT.refused,
    );
  }
}
