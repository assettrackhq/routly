# #500 raw unit telemetry and history windows: simulator evidence

Screenshots of the raw telemetry states that #500 lists, taken on an iOS simulator from the
`features` fixture. A simulator says nothing about hardware: physical-device acceptance stays with
#562.

- **Commit tested:** `c6b27ce317f0` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: the day strip, messages,
  export series and message-handoff track are answered by
  `mobile/src/api/features/rawTelemetry.ts` over the navigation fixture's session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State                        | Outcome | Observed                                                                                                                                                                                                                                                                        | Artifact                                                    |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Day strip                    | Pass    | The day strip offers days with messages, trips, events and media; 24 Dec is selected with "7 messages · 2 trips" and "1 events · 3 media", beside 25 Dec with zero counts and 26 Dec with its own counts                                                                        | [01](500-raw-telemetry/01-day-strip.jpg)                    |
| More period                  | Pass    | "This period holds more messages than one page. Choose a narrower period to see all of them." with "First half 12:00 AM–11:59 AM" and "Second half 12:00 PM–11:59 PM"                                                                                                           | [02](500-raw-telemetry/02-more-period.jpg)                  |
| Messages list                | Pass    | Newest first: "10:05:30 · live" shows device 2026-12-24T10:05:30.900Z, server 2026-12-24T10:05:31.000Z, position "36.721, -4.421 · 48.5 km/h · 32 m · 120° · 9 satellites", alarms "overspeed, harshBrake", parameters and sensor values, beside the same-second stored message | [03](500-raw-telemetry/03-messages.jpg)                     |
| Message to replay            | Pass    | Choosing the 10:05:30.900 message opens replay with its cursor facts at "10:05:30", "36.72100, -4.42100", "49 km/h"                                                                                                                                                             | [04](500-raw-telemetry/04-replay-handoff.jpg)               |
| Invalid position             | Pass    | The 09:30 stored message stays in the list and reads "Position not valid", with its `position.valid=false` parameter and powerCut alarm                                                                                                                                         | [05](500-raw-telemetry/05-invalid-position.jpg)             |
| No fix and neither parameter | Pass    | The 09:15 message reads "Device reported no fix"; the late 08:45 message with neither parameter reads its position "36.715, -4.415 · 22 km/h · 20 m · 10° · 7 satellites" and keeps server time 11:00:00.000Z                                                                   | [06](500-raw-telemetry/06-no-fix-and-neither-parameter.jpg) |
| Incomplete export            | Pass    | After "Export CSV" the screen says "This period holds more messages than the export cap. The CSV file is incomplete before sharing, and its name says so." with "Share incomplete CSV" and "Cancel export"                                                                      | [07](500-raw-telemetry/07-incomplete-export.jpg)            |
| Empty day                    | Pass    | Choosing 25 Dec from the day strip opens its messages and shows "No messages on this day."                                                                                                                                                                                      | [08](500-raw-telemetry/08-empty-day.jpg)                    |

Could not show the native share sheet and the written file's contents or filename (native surfaces
outside the app; the filename is covered by tests), nor the large-day scrolling and request
cancellation (they need a real request and are not a stable visible state in the fixture).

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/500-raw-telemetry.yaml
```
