# #477 find passage search: simulator evidence

Screenshots of the Find passage search states that #477 lists, taken on an iOS simulator from the
`features` fixture. A simulator says nothing about hardware: physical-device acceptance stays with
#562.

- **Commit tested:** `062564edd89a` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: every read and the SD pull
  write are answered by `mobile/src/api/features/findSearch.ts` over the navigation fixture's
  session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State                         | Outcome | Observed                                                                                                                                                                                                                                                    | Artifact                                      |
| ----------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Place without the map         | Pass    | "Place entry" is Coordinates; "Latitude, longitude" reads "36.72, -4.42" and the form shows the optional map and credit below                                                                                                                               | [01](477-find-search/01-form-coordinates.jpg) |
| Results                       | Pass    | "1 passage" lists "Evidence vehicle 2 · CI-2, Dec 24 at 6:52 AM · 180 m · 42 km/h" with "Get clip" under the row                                                                                                                                            | [02](477-find-search/02-results.jpg)          |
| Get clip asked                | Pass    | The row's button reads "Clip asked", the note says "Asked the SD card. The clip lands under Videos › Pulled.", and both "Open clip" and "Open pulled clips" are shown                                                                                       | [03](477-find-search/03-clip-asked.jpg)       |
| State survives opening a clip | Pass    | After "Open clip" showed "SD pull around the pass" and Find was reopened, the screen still shows "Clip asked", "Open clip", "Deselect Evidence vehicle 2" and the same passage; scrolling back reads "36.72, -4.42" and "Within 250 m of the chosen place." | [04](477-find-search/04-state-survives.jpg)   |
| No result                     | Pass    | "0 passages" with "Nobody came inside the ring in that window."                                                                                                                                                                                             | [05](477-find-search/05-empty.jpg)            |
| Invalid place (400)           | Pass    | "The install refused this place or search window. The place is outside the searchable area." with "Try this search again"                                                                                                                                   | [06](477-find-search/06-invalid-place.jpg)    |
| Failed read (offline state)   | Pass    | A 503 answer gives the unreachable refusal "The install could not be reached. Try again." with "Try this search again"                                                                                                                                      | [07](477-find-search/07-failed.jpg)           |
| Largest text                  | Pass    | At accessibility-extra-extra-extra-large the form scrolls to and keeps "Find passages" and its field and segment labels visible                                                                                                                             | [08](477-find-search/08-largest-text.jpg)     |

Could not photograph the cancelled-search state: "Edit question" renders behind the Find header at
the top of the scroll (bounds y 16–66) and its tap has no effect, so the state cannot be reached
from the screen. The older-answer-never-replaces-newer race needs a delayed transport, the town
lookup needs live Nominatim (the fixture refuses that origin) and VoiceOver needs a real assistive
run; none is a fixture answer. Native share sheets, file pickers, push, passkeys and physical
hardware were skipped.

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/477-find-search.yaml
xcrun simctl ui "$SIMULATOR" content_size accessibility-extra-extra-extra-large
maestro test --udid "$SIMULATOR" mobile/ci/features/477-find-search-large.yaml
xcrun simctl ui "$SIMULATOR" content_size large
```
