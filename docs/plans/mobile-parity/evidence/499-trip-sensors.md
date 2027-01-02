# #499 trip sensor charts: simulator evidence

Screenshots of the trip sensor chart states that #499 lists, taken on an iOS simulator from the
`features` fixture. A simulator says nothing about hardware: physical-device acceptance stays with
#562.

- **Commit tested:** `fabdbf7866c9` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: every read is answered by
  `mobile/src/api/features/tripSensors.ts` over the navigation fixture's session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5, @maplibre/maplibre-react-native 11.5.2.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State        | Outcome | Observed                                                                                                                   | Artifact                                                                    |
| ------------ | ------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| One sensor   | Pass    | "Fuel level · L" drawn as a line with lowest 150 L, highest 180 L, average 165.85 L                                        | [01](499-trip-sensors/01-one-sensor.jpg)                                    |
| Two sensors  | Pass    | "Ignition" drawn as steps under the fuel chart, with its own summary and value table                                       | [02](499-trip-sensors/02-two-sensors.jpg)                                   |
| A gap        | Fail    | The series has no points from 08:18 to 08:28, yet the fuel line runs straight through the gap and "Missing values" reads 0 | [01](499-trip-sensors/01-one-sensor.jpg), [03](499-trip-sensors/03-gap.jpg) |
| No readings  | Pass    | "No readings for Fuel level in this trip." with the route and trip facts still shown                                       | [04](499-trip-sensors/04-no-readings.jpg)                                   |
| No sensors   | Pass    | "This unit has no sensors."                                                                                                | [05](499-trip-sensors/05-no-sensors.jpg)                                    |
| Failed read  | Pass    | A refusal with "Try again"; the text says the install could not be reached although it answered 500                        | [06](499-trip-sensors/06-failed.jpg)                                        |
| Largest text | Fail    | At accessibility-extra-extra-extra-large the two axis labels run into each other and are cut off                           | [07](499-trip-sensors/07-largest-text.jpg)                                  |

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/499-trip-sensors.yaml
xcrun simctl ui "$SIMULATOR" content_size accessibility-extra-extra-extra-large
maestro test --udid "$SIMULATOR" mobile/ci/features/499-trip-sensors-large.yaml
xcrun simctl ui "$SIMULATOR" content_size large
```
