# #491 unit views: simulator evidence

Screenshots of the unit-view states that #491 lists, taken on an iOS simulator from the
`features` fixture. A simulator says nothing about hardware: physical-device acceptance stays with
#562.

- **Commit tested:** `7d6199f804b3` plus the flow changes in this pull request.
- **Build:** Release, `EXPO_PUBLIC_MOBILE_FIXTURE=features`,
  `EXPO_PUBLIC_ROUTLY_URL=http://routly-fixture.invalid`. No server: every read is answered by
  `mobile/src/api/features/unitViews.ts` over the navigation fixture's session.
- **Runtime:** iOS 27.0 (24A434) simulator, iPhone 17 Pro class ("Agent Slim"), Xcode 27.2 (27B52),
  Maestro. Expo 58.1.5.
- **Run:** 2 January 2027, by the maintainer. Nothing redacted; the fixture holds no real data.

| State                                   | Outcome | Observed                                                                                                                                                                                                  | Artifact                                     |
| --------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Stored Standard page with several cards | Pass    | "Standard" is first in the page list; the page shows "Seven-day trips" run as a report and "Gate note" with "Park at the north gate." below it                                                            | [01](491-unit-views/01-standard-page.jpg)    |
| Map, live and list cards                | Pass    | Scrolled down the same page: "Location" is the existing map, "Live cameras" says "This camera is offline. Its Standard view shows the latest status.", and "Current information" is the existing list row | [02](491-unit-views/02-map-live-list.jpg)    |
| Unsupported card                        | Pass    | "Control-room stream" keeps its title and place and says "This card is currently available in the console. Its title and place in this view are kept on Mobile."                                          | [03](491-unit-views/03-unsupported-card.jpg) |
| Failing card                            | Pass    | "Old saved report" says "This saved report was deleted. Restore it in the console." and the other card ("Other card") still runs below it with "The other card still runs."                               | [04](491-unit-views/04-failed-card.jpg)      |
| Deleted page                            | Pass    | The link to the deleted "Night yard" page does not open it and says "This view was deleted Dec 20 at 9:30 AM. The console can restore it."                                                                | [05](491-unit-views/05-deleted-view.jpg)     |
| Group page not offered                  | Pass    | A page shown only on a group that is gone is not offered; its deep link says "This saved view is not available for this unit. Return to Standard to choose another."                                      | [06](491-unit-views/06-unavailable-view.jpg) |
| Empty page                              | Pass    | On unit 2, "Empty page" says "No cards have been saved for this unit. Console framing can limit a card to other units."                                                                                   | [07](491-unit-views/07-empty-page.jpg)       |

Could not photograph the tablet grid layout (the run harness boots only the iPhone simulator) or the
test request-log check that no `PUT /v1/unit-views` or dashboard write is sent, which is an assertion
rather than a screen.

## Reproduce

Build the app with the fixture values above on a booted simulator, then from the repository root:

```bash
maestro test --udid "$SIMULATOR" mobile/ci/features/491-unit-views.yaml
```

## Seen in review of the frames

- Every card header reads "Collapse <title>": the collapse control's accessibility label is drawn
  as the visible title ([01](491-unit-views/01-standard-page.jpg), [02](491-unit-views/02-map-live-list.jpg)).
- The deleted-view refusal runs the view name into the sentence: "Night yardThis view was deleted…"
  ([05](491-unit-views/05-deleted-view.jpg)).
- Tablet columns were not photographed: the run used an iPhone simulator only.
