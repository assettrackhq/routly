# Regression audit at 40714364

The combined suite detected a symptom in 158 of 172 reports (91.9%). Local
replays account for 147 (85.5%). The other 11 rely on historical evidence.
Among 126 closed issues labelled bug, the split is 109 local and nine recorded
(118 of 126, or 93.7%). A test file in a repair alone earns no credit.

The sample covers 128 bug-labelled issues including two open issues, 32 additional
issue reports and 12 further repairs identified from commit trailers. A row is an
issue or a repair, so a change can cover several rows. The sample does not count
individual symptoms separately. The aggregate review issue is included as one gap.

A **Replay** means at least one relevant check failed against the parent of the
listed repair. The check came from the fix or this change. Tests ran in isolated
exports with installed dependencies. Where necessary the corresponding database
schema, generated types or test fixtures accompanied the test. For a database-only
case, use a disposable PostgreSQL instance. The two query tests can be replayed
by restoring the old query or migration in a scratch copy and running the same
server workflow. A **Recorded** result relies on the repair commit's explicit
description of a failure on the old version. **Open** means insufficient evidence,
including tests that only failed to build. It does not describe GitHub issue state.

This measures historical detection by the combined suite, including existing
tests added alongside repairs. It does not measure how many bugs CI caught at
the time or predict future coverage. The complete historical matrix was not
rerun on every repaired revision. Device rendering, multiple symptoms in one
issue and intermittent failures need separate verification.

## Checking the guards

The server shards produce JSON with the default PGlite run. From the repository
root, run the following with PostgreSQL server tools on the path as a non-root
user. The second command creates a private socket and a fresh database for
each file with skipped tests. It fails if the same case never passes.

```sh
report=$(mktemp)
pnpm --filter @routly/server test --reporter=json --outputFile="$report" &&
  node scripts/postgres-tests.mjs "$report"
```

For the gateway run `go test -race ./...` inside `gateway` with ffmpeg available.
For generated contract files run `pnpm --filter @routly/contract openapi` in a
clean checkout and check `git diff --exit-code -- packages/contract`.

## Evidence by report

| Report | Repair PR  | Evidence | Example check or remaining gap                                                                                                            |
| ------ | ---------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| #864   | #865       | Replay   | accepted server answer consumes the exact vehicle row answer and leaves unrelated unit data intact                                        |
| #855   | #863       | Replay   | accepted server answer omits an accepted clear from a later patch while its reload is pending                                             |
| #825   | #834       | Replay   | Compose interpolated the raw role password into the database URL                                                                          |
| #824   | #833       | Replay   | relinks no invitation whose address has since joined, preserving its token and expiry                                                     |
| #823   | #828       | Replay   | only a live organization can link TachoSync                                                                                               |
| #822   | #830       | Replay   | a first settings write and deletion take the organization lock before settings                                                            |
| #783   | #785       | Replay   | cancels tacho text after a manual handover and preserves current delivery                                                                 |
| #782   | #801       | Replay   | reports whole handed-over occurrences for average and minimum through the public route                                                    |
| #781   | #797       | Replay   | attributes health evidence by its instant, not the driver time shares                                                                     |
| #780   | #792       | Replay   | attributes only the clipped overnight interval to the driver inside the window                                                            |
| #779   | #791       | Replay   | preserves trips timestamps across a driver handover                                                                                       |
| #778   | #790       | Replay   | attributes the final event and clip to the assigned and selected driver                                                                   |
| #777   | #812       | Replay   | a recent ignition value avoids reading the entire telemetry history                                                                       |
| #776   | #809       | Replay   | Ignition at the captured millisecond failed with the migration and schema applied                                                         |
| #775   | #804       | Replay   | reads ignition and speed carried before a captured event                                                                                  |
| #774   | #788       | Replay   | hosted Android choices keeps Cancel reachable with no system inset (component only, physical device still open)                           |
| #773   | #789       | Replay   | keeps a configuration-cancelled wall when maintenance selected it before the save                                                         |
| #771   | #772       | Replay   | offline hosted maps keep cluster circles and dots without emitting a font text layer                                                      |
| #747   | #766       | Replay   | clears parameters when a command becomes parameterless and keeps supplied ones                                                            |
| #746   | #763       | Replay   | the report and alert driver scope offers every active driver past the first hundred and lets them be searched                             |
| #745   | #758       | Replay   | omits the dispatch recipient id from the command projection                                                                               |
| #744   | #755       | Replay   | assigns each trip event to the driver on duty when it happened                                                                            |
| #743   | #817       | Replay   | history applies a zone filter and the driver at its records together                                                                      |
| #742   | #767       | Replay   | attributes driver fields without an explicit driver selection                                                                             |
| #741   | #752       | Replay   | driver-scoped day reports keep the loader day, including interior health days                                                             |
| #740   | #765       | Replay   | refuses a replacement whose stored driver scope was hidden from the key                                                                   |
| #739   | #760       | Replay   | supplies a selected loss before the first message of a later feed                                                                         |
| #738   | #764       | Replay   | pages equal shared walls in one deterministic id tiebroken order                                                                          |
| #737   | #761       | Replay   | keeps a near-due boundary retryable for the remaining recipient after a deletion                                                          |
| #736   | #756       | Replay   | reschedules a pending boundary to the new organisation zone before it fires                                                               |
| #735   | #757       | Replay   | keeps each split pull offset from the raw request origin                                                                                  |
| #734   | #750       | Replay   | reads the last engine.ignition.status before a captured event for an alert filter                                                         |
| #733   | #748       | Replay   | a running recording drops only the camera whose recorder has ended                                                                        |
| #732   | #787       | Replay   | call caps a long Retry-After and returns the final refusal after three attempts                                                           |
| #731   | #753       | Replay   | deep-link parameters retains an explicit older event day outside the picker history                                                       |
| #730   | #754       | Replay   | grouped search reader deduplicates overlapping pages and continues to unseen rows and the end                                             |
| #729   | #749       | Replay   | reader-zone calendar helpers keeps day arithmetic Gregorian with Latin digits under th-TH                                                 |
| #728   | #786       | Replay   | driver detail reads and writes shows erased, identifier and assignment times in the reader zone across midnight                           |
| #727   | #770       | Replay   | report detail controls and refusals keeps the earlier result dates visible when the next period is not run yet                            |
| #726   | #784, #786 | Replay   | report detail controls and refusals keeps a completed result through a saved-list refresh failure and allows a retry                      |
| #725   | #768       | Replay   | camera read and refusal states guards a deferred iOS camera choice and detached channel callbacks                                         |
| #724   | #762       | Replay   | driver detail reads and writes keeps saved identity and unsaved forms mounted through a poll failure and recovery                         |
| #723   | #751       | Recorded | Last choice and Cancel unreachable on Android                                                                                             |
| #717   | #718, #721 | Replay   | keeps a failed session read visible and retries it before asking the install                                                              |
| #699   | #708       | Replay   | keeps the open-task count index to the tasks that are not done                                                                            |
| #693   | #709       | Replay   | a replacement trip start dropped as too short does not notify again                                                                       |
| #681   | #694       | Replay   | a speed alert tells the end when a late fix moves its told start later                                                                    |
| #672   | —          | Open     | Rare faults left from the review of 23 and 24 December                                                                                    |
| #666   | #698       | Replay   | a running recording ends and says so when the gateway says the recorder ended on its own                                                  |
| #658   | #697, #674 | Replay   | stores no group of an import whose organisation is deleted while it waits                                                                 |
| #657   | #695       | Replay   | keeps a long unit queue ordered while another unit starts and the workers hand over                                                       |
| #656   | #665       | Replay   | imports for one organisation while the pass of another is held                                                                            |
| #653   | #682       | Replay   | keeps a newer learned offset when an old batch is delivered again                                                                         |
| #652   | #683       | Replay   | keeps a buffered event before a clock setback separate from a later event                                                                 |
| #651   | #685       | Replay   | drops old positions across bites, keeping the last position and sensor change before the cut                                              |
| #650   | #712       | Replay   | tells one swept speed episode with late fixes before its sweep clock                                                                      |
| #649   | #673       | Replay   | TestRecordingsStartedInOneSecondAreSeparate                                                                                               |
| #648   | #661       | Recorded | The two recording regressions failed on af391640                                                                                          |
| #647   | #661       | Replay   | TestAStopOrderSaysWhenItsFileIsStillWritten                                                                                               |
| #646   | #654       | Replay   | returns to the newer version on its data after a failed count(*)                                                                          |
| #645   | #662       | Replay   | creates an alert beside a held unit turn and another unit batch on a pooled database                                                      |
| #644   | #669       | Replay   | waits for the turn of a unit it changes and holds back no other unit                                                                      |
| #643   | #671       | Replay   | an alert on start-end tells an earlier episode whatever the chunk, the told one ended: false                                              |
| #642   | #676       | Replay   | a speed alert stays silent when a late fix moves its told start later: still open                                                         |
| #590   | #595       | Recorded | Second stop received no answer until recording finished                                                                                   |
| #569   | #620       | Recorded | Slow segmenter delayed recording stop by 22 seconds                                                                                       |
| #568   | #570       | Recorded | Only 251524 of 288388 bytes delivered                                                                                                     |
| #553   | #564       | Replay   | tells an alarm on arrival while a hole cannot be filled, until a sensor changes                                                           |
| #552   | #556       | Replay   | fills a hole with a trip that came late from before it                                                                                    |
| #545   | #561       | Replay   | starts a batch queued while a slow one runs, and keeps the slow unit in order                                                             |
| #544   | #558       | Replay   | imports side by side, each with a new unit in a new group, all succeed                                                                    |
| #543   | #549       | Replay   | add_unit holds its lanes until its transaction ends on a pooled database                                                                  |
| #542   | #549       | Replay   | save_zone waits for a unit lane with no transaction open on a pooled database                                                             |
| #541   | #621       | Replay   | starts the first sweep of an organisation with no prior row in its own run                                                                |
| #540   | #617       | Replay   | fires the earlier start of a start-only alert once its end arrives in a later chunk                                                       |
| #539   | #593       | Open     | A comment editor that fails to load takes the whole event page with it                                                                    |
| #538   | #615       | Replay   | keeps an open two-edge start while dropping aged closed pairs                                                                             |
| #537   | #589       | Open     | A refused view delete hides the warning the next time it is asked                                                                         |
| #536   | #596       | Replay   | teaches a replacement offset when no-fix device times are earlier than the last counted                                                   |
| #535   | #578       | Replay   | scope labels name every unit, one group, this unit on its page or one unit over the fleet                                                 |
| #533   | #577       | Open     | After a group apply the template list shows the old unit count                                                                            |
| #532   | #603       | Replay   | stores an event received after a live fix sets the clock back at its real UTC time                                                        |
| #531   | #574       | Replay   | sensorStore reloads once idle after a write refused while another waited                                                                  |
| #530   | #598       | Replay   | installs from the guide user-data with nobody to answer                                                                                   |
| #529   | #613       | Replay   | rejoins a swept trip alert inside its own silence and matches a whole recompute                                                           |
| #528   | #571       | Open     | An alert's number field keeps showing a value that was not saved                                                                          |
| #527   | #597       | Replay   | prints the FTP user and port the .env configures                                                                                          |
| #526   | #559       | Replay   | tells a speed episode once when its next fixes come at 960 s                                                                              |
| #525   | #612       | Replay   | quiet hours wait for the server keeps the dialog open with the entered hours and the row as stored when refused                           |
| #524   | #551       | Replay   | a start after a told episode that left no interval, a fix between them arriving after it: false                                           |
| #523   | #594       | Replay   | starts a stopped Postgres and dumps it before the server starts                                                                           |
| #522   | #563       | Open     | A late save closes a reopened row dialog and loses the new text                                                                           |
| #521   | #557       | Replay   | announces the default ports and publishes the same ones                                                                                   |
| #520   | #591       | Replay   | names every code a tool refuses with in the document clients are written from                                                             |
| #519   | #554       | Replay   | names what applying to a group removes, detached sensors included, and removes just that                                                  |
| #518   | #550       | Replay   | keeps the last setting of an .env without a final newline                                                                                 |
| #517   | #616       | Replay   | answers Sync now while the import waits, and asks again without a second run                                                              |
| #516   | #576       | Replay   | sends no reminder and asks TachoSync nothing until the restore, while retention runs                                                      |
| #515   | #546       | Replay   | stops at a failed pull with the live database untouched                                                                                   |
| #514   | #611       | Replay   | keeps a trashed unit in the trash when its organization has been deleted                                                                  |
| #513   | #565       | Replay   | makes no invitation for the address of a person whose organisation is deleted                                                             |
| #512   | #560       | Recorded | Retention copy browser test failed without the fix                                                                                        |
| #511   | #555       | Replay   | leaves the owner of a deleted organization alone when it is run again                                                                     |
| #510   | #548       | Recorded | Dashboard reload browser test failed without the fix                                                                                      |
| #509   | #547       | Open     | Stopping a recording can answer that there is nothing to record while the file is stored                                                  |
| #508   | #534       | Recorded | Nil pointer panic during shutdown                                                                                                         |
| #507   | #534       | Recorded | Only 8/60 and 104/150 frames delivered                                                                                                    |
| #453   | #639       | Replay   | keeps no state begun before its partition cut and leaves other states alone                                                               |
| #425   | #447       | Replay   | notifies for on-time speed fixes found in a queued late batch recompute                                                                   |
| #418   | #444       | Replay   | rejoins a swept speed alert inside its own silence but not outside it                                                                     |
| #410   | #413       | Replay   | TestAFullQueueWaitsForPumpProgress                                                                                                        |
| #409   | #430       | Replay   | bounds every turn around a hole after a whole recompute is given up                                                                       |
| #408   | #414       | Replay   | resumes a batch that ended in a jump when the next batch rejects it                                                                       |
| #406   | #407       | Replay   | leaves every interval as a whole recompute does, over trips, zones and alerts (seed 3)                                                    |
| #340   | #351       | Replay   | lets a migration add a table and sequence on a cluster upgraded from the old owner                                                        |
| #337   | #348       | Open     | The mobile client sends its time zone and distinguishes a due-soon card                                                                   |
| #331   | #356       | Replay   | has words for sign-in, sign-out, preference changes and email change requests                                                             |
| #330   | #366       | Replay   | lets a key holding only alerts.read test an alert without writing one                                                                     |
| #329   | #346       | Replay   | sends one letter when two sweeps start together                                                                                           |
| #328   | #345       | Replay   | TestAnEnabledFTPListenerNeedsAPassword                                                                                                    |
| #327   | #349       | Replay   | TestARewriteWithTheSameModTimeIsSeen                                                                                                      |
| #324   | #325       | Replay   | leaves every n9m timestamp as the gateway sent it, whatever offset is stored                                                              |
| #322   | #323       | Replay   | RequestsTable offers cancel until the camera starts sending, when the server refuses it                                                   |
| #316   | #362       | Replay   | TestN9MPlaybackFPSUsesRequestedStream                                                                                                     |
| #315   | #361       | Replay   | TestN9MSecondUploadRefusesWhilePullOnChannel                                                                                              |
| #293   | #364       | Replay   | converts both all and any branches of one filter node                                                                                     |
| #256   | #265       | Open     | Settings breaks at 375px and departs from DESIGN.md                                                                                       |
| #233   | #234       | Replay   | TestN9MPositionSpeedHundredths                                                                                                            |
| #97    | #105       | Recorded | Cross-organization ingest failed with 42501                                                                                               |
| #297   | #416       | Replay   | fires a sensor alert for a camera with no fix whose local clock runs ahead                                                                |
| #301   | #387, #407 | Replay   | matches a whole-history recompute over a random stream with late positions (seed 1)                                                       |
| #309   | #326       | Replay   | records both edges of a three-day-old upload late for speed, sensor and trip alerts                                                       |
| #312   | #370       | Replay   | adds new views in the order they are sent, trims names and gives each version 1                                                           |
| #313   | #373       | Replay   | a unit pick says when groups failed to load, offers a retry and still lists the units                                                     |
| #314   | #372       | Replay   | compact controls take the control heights raises a pressable chip to a 44px target on touch and keeps a fact chip compact                 |
| #320   | #321       | Replay   | pulls every clip and still a unit's day asks for, late firings too                                                                        |
| #332   | #358       | Replay   | TrashSettings asks the server for the page in the URL and reaches the last one                                                            |
| #335   | #353       | Open     | The console message catalogue has no dead keys and obeys its naming scheme                                                                |
| #338   | #354       | Replay   | An unanswered request never reached its deadline                                                                                          |
| #339   | #344       | Replay   | Regeneration changed committed openapi.json on the parent                                                                                 |
| #341   | #347       | Open     | The written instructions and manifests describe the code as it is                                                                         |
| #343   | #367       | Open     | The test suite is isolated and deterministic                                                                                              |
| #352   | #368       | Replay   | TestRepeatedFarAheadPTKeepsFirstTimeWithReportsBetween (memory bound supplied as 8)                                                       |
| #359   | #374       | Replay   | TestGroupedUploadsBehindDeclarationWarnOnce                                                                                               |
| #360   | #371       | Replay   | leaves a failure out of the count of an ask made after the turn began                                                                     |
| #369   | #395       | Replay   | records a start moved earlier by an upload late and acts on it once                                                                       |
| #380   | #390       | Open     | A stalled ffmpeg does not block the camera connection                                                                                     |
| #386   | #399       | Replay   | still reads a screen saved before groups, whose parameters name units alone                                                               |
| #421   | #422       | Replay   | TestN9MAlarmTimeSameClockUTC3LiveAndLate                                                                                                  |
| #424   | #446       | Replay   | TestN9MAlarmResendThroughLinkKeepsFirstTime                                                                                               |
| #448   | #451       | Replay   | SETTINGS_SECTIONS draws the three groups in order, with disabled rows marked                                                              |
| #452   | #454       | Replay   | a speed alert with [ 'start', 'end' ] edges when the end is received before the new start                                                 |
| #588   | #618       | Replay   | N9M default sensor migration extends existing N9M units once, respects clashes, templates and the limit, and leaves other protocols alone |
| #626   | #629       | Replay   | a unit following a template keeps a unit's own Storage sensor on the N9M template                                                         |
| #640   | #641       | Replay   | keeps the canonical N9M page index narrow, ordered and C-collated                                                                         |
| #720   | #722       | Replay   | keeps what waits when its organisation is deleted and stores it once after a restore                                                      |
| #759   | #851       | Replay   | Linux decides whether either mobile host needs to start                                                                                   |
| #793   | #819       | Replay   | Discarded clip deletion missing before commit with the queue schema applied                                                               |
| #794   | #820       | Replay   | learns the protocol from a session.opened and drops the channels of a Teltonika tracker                                                   |
| #858   | #870       | Replay   | makes a disabled text field non-editable and exposes its state                                                                            |
| Repair | #857       | Replay   | no macOS runner is requested by any job                                                                                                   |
| Repair | #821       | Replay   | Backfill of 500 changes against 1,000 reports exceeded the read budget                                                                    |
| Repair | #796       | Replay   | media retention results does not turn a zero or partial release into an all-clear                                                         |
| Repair | #769       | Recorded | One of eight assertions failed with the missing Zones row on b982e1cb                                                                     |
| Repair | #659       | Replay   | Alert suite cleanup left sensor history after speed alerts                                                                                |
| Repair | #456       | Replay   | Alert suite cleanup left telemetry after speed alerts                                                                                     |
| Repair | #450       | Open     | Deployment installs repair file modes and use the new release (#450)                                                                      |
| Repair | #441       | Replay   | drops malformed upload verdicts without losing the rest of a mixed batch                                                                  |
| Repair | #272       | Replay   | reads the units of a typed address that belongs to a person here, case ignored                                                            |
| Repair | #229       | Replay   | TestN9MLiveChannelsAreIndependent                                                                                                         |
| Repair | #208       | Replay   | Key list reported empty on read failure                                                                                                   |
| Repair | #112       | Replay   | TestACameraOnItsOwnClockReportsInUTC                                                                                                      |
