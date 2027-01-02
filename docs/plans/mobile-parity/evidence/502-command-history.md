# #502 command history and sensor export: simulator evidence

Screenshots of the command-history and incomplete-export states that #502 lists, taken on an iOS
simulator from the `features` fixture. A simulator says nothing about hardware: physical-device
acceptance stays with #562.

- **Commit tested:** `2850ccfdcc8f` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: command-history reads are
  answered by `mobile/src/api/features/commandHistory.ts`, with the raw-message and truncated
  series reads over the navigation fixture's session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State                    | Outcome | Observed                                                                                                                                                                                                                                                                          | Artifact                                    |
| ------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Queued                   | Pass    | The header says this is history, not the device's current condition; "Request position" has "Queued", properties "None", asked by "System", 0 tries, all reply/error/round-trip fields "None" and created/sent/answered/expires times                                             | [01](502-command-history/01-queued.jpg)     |
| Sent                     | Pass    | "Driver display text" has "Sent", properties "text=Return to depot, driverId=fixture-driver-1", asked by "Dispatcher One", 1 try, created/sent/expires times and reply/error/round trip "None"                                                                                    | [02](502-command-history/02-sent.jpg)       |
| Answered                 | Pass    | "Switch output" has "Answered", properties "index=1, on=true", asked by "Owner One", 1 try, reply "ok" and round trip "1450 ms" beside its created/sent/answered/expires times                                                                                                    | [03](502-command-history/03-answered.jpg)   |
| Failed                   | Pass    | "Read settings" has "Failed", its `keys` property, asked by "Owner One", 3 tries, error "device refused the request", round trip "2100 ms" and all four timestamps                                                                                                                | [04](502-command-history/04-failed.jpg)     |
| Expired                  | Pass    | "Reboot" has "Expired", asked by "Operator One", error "expired before the device answered", expires time and "None" for sent/answered                                                                                                                                            | [05](502-command-history/05-expired.jpg)    |
| Cancelled                | Pass    | "Raw command" has "Cancelled", properties "text=AT+CSQ, vendorMode=raw, channels=[1,2]" with the unknown `vendorMode` name as sent, and asked by "Operator One"                                                                                                                   | [06](502-command-history/06-cancelled.jpg)  |
| Empty history            | Pass    | On unit 2, "No commands have been sent to this unit yet." appears under the history note                                                                                                                                                                                          | [07](502-command-history/07-empty.jpg)      |
| Incomplete sensor export | Pass    | After "Export CSV" on the raw messages screen, the truncated series shows "This period holds more messages than the export cap. The CSV file is incomplete before sharing, and its name says so." with "Share incomplete CSV" and "Cancel export" without asking the server again | [08](502-command-history/08-share-step.jpg) |

The native system share sheet, the absence of send/cancel/retry controls (an owner test assertion)
and the deleted-unit 404, offline and failed-later-page screens were not photographed; the latter
three have dedicated fixture answers in `commandHistory.ts`, and the run stays to the eight states
#502 names.

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/502-command-history.yaml
```
