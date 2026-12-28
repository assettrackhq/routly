# Duplicate scan

`pnpm duplicates` runs `jscpd` over the hand-maintained source and refuses a new duplicated block.
The committed baseline in `scripts/duplicates.baseline.json` records the clones that already
existed, so they stay green until someone removes them, while any new copy fails.

The scan is its own `duplicates` job in `.github/workflows/ci.yml`. The branch ruleset's required
`check` job depends on that job and runs `test "${{ needs.duplicates.result }}" = success` before
its other steps. A duplicate therefore fails the required check even though `duplicates` is not a
required check name in the ruleset.

## Reproduce locally

```sh
git fetch origin main
pnpm duplicates                 # working tree against the committed baseline
pnpm duplicates origin/main     # working tree against a git ref instead
node scripts/duplicates.mjs --update   # after review, accept the current clones in the baseline
pnpm test:ci                    # the script and workflow tests, including fixture cases
```

`pnpm duplicates` reads the thresholds and exclusions in `.jscpd.json` (`minLines: 12`,
`minTokens: 100`). `pnpm duplicates <ref>` uses `--baseline-from-ref`, which is useful when checking
a branch before the baseline is updated. `node scripts/duplicates.mjs --update` rewrites
`scripts/duplicates.baseline.json`; it is the one deliberate way to accept a clone. Do not update
the baseline for a new copy that should be extracted instead.

The baseline stores a fingerprint per clone pair. Editing code around a recorded pair keeps it
passing, removing one side of a pair passes without touching the baseline, and duplicating the
block again counts as a new clone. `scripts/duplicates.test.mjs` exercises those three cases.

## Exclusions

`.jscpd.json` excludes generated, vendored, fixture and test material where repetition is either
produced by a tool or intentional:

- dependency, build and generated output (`node_modules`, `dist`, `build`, `vendor`, `generated`,
  `paraglide`, `drizzle`, `migrations`, snapshots, `coverage`, `.git`), the emitted mobile contract
  schema `mobile/src/api/schema.ts`, protobuf files and `*.generated.*` / `*.gen.*`;
- lockfiles and snapshots (`*.lock`, `*.snap`);
- test data, fixtures and mocks (`fixtures`, `testdata`, `mock`, `__golden__`,
  `__fixtures__`, `design-drafts`, `e2e`, `tests`, `__tests__`, `*.fixture.*`);
- test, story and Playwright files (`*.test.*`, `*.spec.*`, `*.e2e.*`, `*.stories.*`,
  `*_test.go`).

These paths are not duplicated application logic. Contract fixtures and protocol golden files
have to be literal, and tests and stories repeat setup on purpose. The `.mjs` script tests under
`scripts/` are not matched by those globs and remain scanned.

## Existing baseline

The baseline was taken from `origin/main` after review: 11 clone pairs, 222 duplicated lines
(0.11 percent of the scanned source). None was introduced by this pull request; the pairs are
accepted legacy repetition, not endorsements. A change that extends or copies one of
these blocks still fails until the shared part is extracted or the baseline is deliberately
updated after review.

| Clone pair                                                                                                               | Why it is in the baseline                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/src/db/schema/sensorTemplates.ts` (52-70) and `sensors.ts` (35-50)                                          | Shared sensor column block in two Drizzle tables; the explicit SQL column declarations are what the generated schema and migrations read.                                |
| `apps/web/src/components/animated/check.tsx` and `shield-check.tsx`                                                      | Two animated glyphs carry the same `PATH_VARIANTS` constant; only the path and exported name differ. Candidate for a shared helper later.                                |
| `apps/web/src/components/domain/event/sections.tsx` (77-89) and `apps/web/src/screens/monitoring/CardRows.tsx` (117-129) | The same Popover trigger/portal markup serves two different card menus; the menu contents differ. Candidate for a shared popover wrapper.                                |
| `apps/web/src/screens/objects/UnitGroups/index.tsx` (116-128) and `ZoneGroups/index.tsx` (99-111)                        | Parallel unit-group and zone-group screens repeat the dialog wiring around `create`, `update` and `remove`; the payload differs. Candidate for extraction.               |
| `gateway/internal/api/commands.go` (304-323 and 488-507)                                                                 | Two playback-command branches repeat the card timeout, stream, `EndPull` and response sequence for different lookup paths. The cleanup order is kept beside each branch. |
| `gateway/internal/api/frame.go` (71-87 and 114-130)                                                                      | Two snapshot paths repeat the frame wait, JPEG response and timeout cleanup; the stop action differs.                                                                    |
| `gateway/internal/howenlink/server.go` (66-111) and `gateway/internal/n9mlink/server.go` (116-161)                       | Two protocol servers wrap different link implementations in the same listener lifecycle (`Run`, `Serve`, `Close`). Candidate for a shared admit helper.                  |
| `gateway/internal/n9mlink/media.go` (153-177) and `playback.go` (782-806)                                                | Live and playback feed paths repeat codec detection and keyframe fallback against parallel session types.                                                                |
| `gateway/internal/n9mlink/playback.go` (324-338 and 342-356)                                                             | `abortPlayback` and `endPlayback` repeat the same locked stop, cancel, feed-end and `done` cleanup. Candidate for a shared cleanup helper.                               |
| `mobile/app/(app)/(fleet)/unit/[id]/settings.tsx` (246-261) and `mobile/src/units/NewUnitScreen.tsx` (176-190)           | The same access loading/unavailable gate wraps two unit screens; the permission and child UI differ.                                                                     |
| `mobile/src/units/NewUnitScreen.tsx` (179-190) and `mobile/src/units/UnitImport.tsx` (260-271)                           | The same access gate appears in the unit import screen. Candidate for a shared access-gate component.                                                                    |

## Representative changes reviewed

The warnings reported on representative pull requests were checked against each commit's parent
with `pnpm duplicates` / `--baseline-from-ref`, alongside a full-tree scan. Commits `5d0cc9a3`,
`61ebae79`, `8f46d8c1`, `573fda47`, `7fb505ab` and `488c9955` introduced no new clone outside the
baseline pairs above. No extra exclusion was needed for those changes; the existing 11 pairs are
the only matches in the tree.
