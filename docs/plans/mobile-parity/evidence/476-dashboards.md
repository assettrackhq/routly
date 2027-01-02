# #476 dashboards: simulator evidence

Screenshots of the standard-dashboard states that #476 lists, taken on an iOS simulator from the
`features` fixture. A simulator says nothing about hardware: physical-device acceptance stays with
#562.

- **Commit tested:** `13b675c1f298` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: dashboard reads and runs are
  answered by `mobile/src/api/features/dashboards.ts` over the navigation fixture's session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State                  | Outcome | Observed                                                                                                                                                                                                                 | Artifact                                       |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| Dashboards list        | Pass    | More → Dashboards lists "Fleet overview" by "Ash Morgan · Install" and "Weekly private check" by "Evidence Reader · Private" under "Saved screens run with your chosen parameters."                                      | [01](476-dashboards/01-dashboards.jpg)         |
| Parameters             | Pass    | The run form shows "Custom dates" with From day 2026-12-20 and To day 2026-12-31, Month time grouping and "Custom comparison" with comparison dates 2026-12-06 to 2026-12-19; a unit and group are picked before running | [02](476-dashboards/02-parameters.jpg)         |
| Results and comparison | Pass    | "Results for Fleet overview" shows "Distance by day" as a line chart with a readable table carrying a "Previous period" column, plus the number and note cards in stored order                                           | [03](476-dashboards/03-results-comparison.jpg) |
| Partial failure        | Pass    | "Private zone dwell" keeps its place and says "This card is outside your units." while the other cards stay readable, including "Trips (shortened)" with "Showing 2 of 12 rows; the install shortened this card."        | [04](476-dashboards/04-partial-failure.jpg)    |
| Console-only cards     | Pass    | "Fleet map", "Unit list" and "Live video" each keep their title and place and say "The console shows this units map card.", "The console shows this units list card." and "The console shows this video live card."      | [05](476-dashboards/05-console-cards.jpg)      |
| Empty period           | Pass    | Running a 2020-01-01 to 2020-01-02 period shows "No rows in this period." in the cards under "Results for Fleet overview"                                                                                                | [06](476-dashboards/06-empty-period.jpg)       |
| Deleted board          | Pass    | Opening a deleted dashboard says "This dashboard is no longer available." with a Back button and no run controls                                                                                                         | [07](476-dashboards/07-deleted.jpg)            |
| Refusal                | Pass    | Opening a dashboard the role may not run says "Your role does not allow this record." with "Try again"                                                                                                                   | [08](476-dashboards/08-refused.jpg)            |

The tablet multi-column layout and the test request-log assertions (no write, template or share
call, and no `definition` sent) were not photographed: the run used an iPhone simulator and the
request journal is an assertion rather than a screen. The console-only cards state that the console
shows them rather than linking to another app screen.

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/476-dashboards.yaml
```
