# Mobile native zone authoring

Issue: #493. Owner: this pull request. Scope: one zone editor, zone-group editing, and the navigation needed to reach them.

- [x] `src/zones/draft.ts` validates every shape and serializes one typed draft; draw/selection and coordinate paths produce identical request bodies. Geometry, boundary, multi-part and hole coverage is in `src/zones/draft.test.ts` and `src/map/authoring.test.tsx`.
- [x] Create with `POST /v1/zones`; replace with `PUT /v1/zones/{id}`, retaining every untouched polygon part, hole, group and detail. Accepted answers show that visits are recomputing, not already complete. Requests are exercised in `src/zones/authoring.ui.test.tsx`.
- [x] Production authoring is typed-coordinate only on platforms whose native gesture evidence is unproven. The tap-and-select map renderer shares the same draft and has renderer-only coverage, but remains gated until per-platform evidence. Refused saves retain the draft and show the server reason. Actual native rendering remains reserved below.
- [x] Zone groups create, rename, replace members and delete under `/v1/zone-groups`. Group deletion preserves zones; zone deletion removes visits and both require confirmation.
- [x] Editing and held callbacks enforce `zones.write`; unsaved changes use the existing navigation guard. Focused tests pass: `heavy-run env -C mobile npm test -- src/units/management.ui.test.tsx src/map/authoring.test.tsx src/zones/authoring.ui.test.tsx src/zones/zones.ui.test.tsx src/zones/draft.test.ts --maxWorkers=2` (5 files, 48 tests).
- [ ] **Reserved device evidence:** Mobile/iOS screenshots for all shapes, typed coordinates, a refused shape and deletion, and real native MapLibre gesture rendering. `adb`, `maestro` and `xcrun` are unavailable in this environment; no device-only acceptance is claimed.
