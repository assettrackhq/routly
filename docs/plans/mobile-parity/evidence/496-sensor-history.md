# #496 sensor history and calibration: simulator evidence

Screenshots of the sensor history, definitions and calibration states that #496 lists, taken on an
iOS simulator from the `features` fixture. A simulator says nothing about hardware: calibration
against a known physical reference stays with #562.

- **Commit tested:** `c90b6124eb57` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: every read and the calibration
  write are answered by `mobile/src/api/features/sensorHistory.ts` over the navigation fixture's
  session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State                        | Outcome | Observed                                                                                                                                                                                                                                                    | Artifact                                           |
| ---------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| History chart with a gap     | Pass    | "Battery voltage · V" reads "Battery voltage chart with 12 values in V and 3 missing gaps"; summary shows lowest 12.5 V, highest 13.1 V, average 12.8 V and 3 missing values, with the thinning notice above it                                             | [01](496-sensor-history/01-chart-gap.jpg)          |
| Value table                  | Pass    | The Values table lists every returned point with its reader-zone date and second and its unit; the gap points read "Missing"                                                                                                                                | [02](496-sensor-history/02-values-table.jpg)       |
| Calibration before           | Pass    | Battery voltage is "This unit's own sensor" with type, formula, unit, limits and calibration "(0, 12), (100, 14.5)"; the editor shows the old and new points as "2 points applied." with its points ready to edit                                           | [03](496-sensor-history/03-calibration-before.jpg) |
| Calibration after            | Pass    | After saving a third point, the definition reads "(0, 12), (100, 14.5), (200, 13)" and "3 points applied."                                                                                                                                                  | [04](496-sensor-history/04-calibration-after.jpg)  |
| Refused save                 | Pass    | Saving the Fuel level points is refused with "Calibration is refused by the install policy"; the form keeps the typed points: "Current points: (0, 0), (4095, 200). New points: (0, 0), (4095, 200), (5000, 250)."                                          | [05](496-sensor-history/05-refusal.jpg)            |
| System sensor read-only      | Pass    | Ignition reads "System sensor" and "Calibration editing: Read only" with "System sensors are fixed and cannot be edited here." and no edit control                                                                                                          | [06](496-sensor-history/06-system-read-only.jpg)   |
| Template sensor read-only    | Pass    | Cargo temperature reads "Template Cold chain" and "Calibration editing: Read only" with "Template sensor from Cold chain; templates are changed in the Routly console." and no edit control                                                                 | [07](496-sensor-history/07-template-read-only.jpg) |
| No sensors and no permission | Pass    | On unit 2 the screen says "This screen needs sensors.write, which your viewer role does not allow." above "This unit has no sensor history to chart for the period." and "This unit has no sensors. Sensors and templates are added in the Routly console." | [08](496-sensor-history/08-no-sensors.jpg)         |

Not photographed: the read-error screens, which the fixture already produces on unit 3
(`routly://unit/fixture-3/sensors` answers 500 for definitions and history) but this run did not
open; the offline-save screen, which needs a transport failure rather than a fixture answer; and
known-reference physical calibration, which needs a real device and stays with #562.

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/496-sensor-history.yaml
```
