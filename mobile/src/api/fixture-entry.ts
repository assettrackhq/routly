// Only the named hosted evidence entry imports the payload, transport and observation hook.
export function installFixtureClient(): void {
  const { installFixtureTransport } = require('./fixtures');
  installFixtureTransport(
    process.env.EXPO_PUBLIC_MOBILE_FIXTURE === 'features'
      ? require('./features.fixture').createFixtureTransport
      : require('./navigation.fixture').createFixtureTransport,
  );
}
