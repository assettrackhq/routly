// The local feature-evidence fixture: the navigation fixture's session and fleet, with each
// feature's own reads answered first. Only the named `features` development entry imports it.
import { FEATURE_REPLIES } from './features';
import { type FixtureRequest, type FixtureTransport, fixtureTransport } from './fixtures';
import { createFixtureTransport as createNavigation } from './navigation.fixture';

export const createFixtureTransport = (
  report?: (request: FixtureRequest) => void,
): FixtureTransport => {
  const navigation = createNavigation(report);
  return fixtureTransport((url, init) => {
    for (const reply of FEATURE_REPLIES) {
      const answer = reply(url, init);
      if (answer) return answer;
    }
    return navigation.reply(url, init);
  }, report);
};
