// The local feature-evidence fixture: the navigation fixture's session and fleet, with each
// feature's own reads and writes answered first. Only the named `features` development entry imports it.
import { FEATURE_REPLIES } from './features';
import { FIXTURE_ORIGIN } from './fixture-origin';
import type { FixtureReply, FixtureRequest, FixtureResponse, FixtureTransport } from './fixtures';
import { createFixtureTransport as createNavigation } from './navigation.fixture';

const featureAnswer = (url: URL, init: RequestInit): FixtureResponse | null => {
  for (const reply of FEATURE_REPLIES) {
    const answer = reply(url, init);
    if (answer) return answer;
  }
  return null;
};

export const createFixtureTransport = (
  report?: (request: FixtureRequest) => void,
): FixtureTransport => {
  const navigation = createNavigation(report);
  const requests: FixtureRequest[] = [];
  const reply: FixtureReply = (url, init) =>
    featureAnswer(url, { ...init, method: init?.method ?? 'GET' }) ?? navigation.reply(url, init);
  // A feature may answer any method; everything else keeps the navigation fixture's own gate.
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const answer =
      url.origin === FIXTURE_ORIGIN
        ? featureAnswer(url, { ...init, method: request.method.toUpperCase() })
        : null;
    if (!answer) return navigation.fetch(input, init);
    const record = {
      method: request.method.toUpperCase(),
      path: url.pathname,
      query: [...url.searchParams.entries()].sort(),
      status: answer.status,
    };
    requests.push(record);
    report?.(record);
    const empty = answer.status === 204 || answer.status === 205 || answer.status === 304;
    return new Response(empty ? null : JSON.stringify(answer.answer), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json', ...answer.headers },
    });
  };
  return {
    fetch,
    reply,
    get requests() {
      return [...navigation.requests, ...requests];
    },
  };
};
