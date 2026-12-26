// The named hosted modes share their validator, but keep their scopes and evidence distinct.
const modes = {
  navigation: {
    mode: 'navigation',
    flow: 'navigation.yaml',
    fixture: 'mobile/src/api/navigation.fixture.ts',
    kind: 'hosted-expo-development-navigation-fixture',
    schema: 'routly.mobile.hosted-navigation.v1',
    scope:
      'Recovery and account forms, Fleet, Events, Find, Videos and More roots, Tachograph, plus final screen; simulator only',
    missing: { method: 'GET', path: '/v1/media' },
    blank: '09-videos.png',
  },
  'unit-management': {
    mode: 'unit-management',
    flow: 'unit-management.yaml',
    fixture: 'mobile/src/api/management.fixture.ts',
    kind: 'hosted-expo-development-unit-management-fixture',
    schema: 'routly.mobile.hosted-unit-management.v1',
    scope: 'Unit groups, preserved delete refusal, and CSV preview/apply; simulator only',
    missing: { method: 'POST', path: '/v1/unit-groups' },
    blank: '01-delete-refused.png',
  },
};
export const evidence = modes[process.env.MOBILE_EVIDENCE_MODE ?? 'navigation'];
if (!evidence) throw new Error('MOBILE_EVIDENCE_MODE must be navigation or unit-management.');
