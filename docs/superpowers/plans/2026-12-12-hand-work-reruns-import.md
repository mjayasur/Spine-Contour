# Hand work survives re-runs and imports — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A level the person moved, placed or hid keeps its place through every re-run, bulk re-segment and bundle
import. Every other level takes the current model's result, and the review mark survives only when untouched levels
did not move.

**Architecture:** One pure module, `renderer/data/hand-merge.js`, reads the hand levels from an annotation file,
merges them over a model result, projects and tests the result, and builds the rewritten file. The run core
(`segmentStudy`) and the import planner (`renderer/data/bundle.js`) both call it. Two new main-process reads tell a
missing annotation file from a damaged one and give a stored result's image size without decoding it. Annotation-file
rewrites take the existing write latch in `renderer/level-editor.js` with a new kind. The Find tab gains a Re-segment
button. Its batch runs the same run core. The import prompt gains its option boxes.

**Tech Stack:** Electron, vanilla ES modules (no bundler, no runtime dependencies), `node --test` unit tests, CDP smoke
suites in `tools/smoke/`. The Python backend is unchanged.

**Spec:** `docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md` ("the design"; rulings HW1–HW26).
Read §2 and §4 before any task; every task's requirements include them.

## Global Constraints

- Work only in the worktree `.claude/worktrees/hand-work-reruns`, branch `claude/hand-work-reruns`, off `origin/main`
  @ `34b2ffa` (v1.9.1). Never touch the main checkout: it holds unrelated uncommitted work.
- `dependencies` stays empty and `devDependencies` stays exactly `electron` and `electron-builder`. Use vanilla ES
  modules. `renderer/` code never imports a `node:` specifier.
- Never mutate the store's geometry in place: every change works on new objects.
- Absent values render `—` (U+2014). Never display a fabricated measurement.
- The label record schema does not change: no new fields and no version bump. The study store schema does not change
  either; its one addition is the free-form qc key `review_moved` (HW11), which the validator already keeps whole
  (`renderer/data/persistence.js:281`).
- The backend does not change.
- Today's Segment button, `planBatch`, `newBatch`'s shape and every pinned Segment text stay byte-identical
  (`test/batch.test.js`, `tools/smoke/smoke-studies.mjs` sections 10–14).
- Every new await in the run core is followed by the revision and `addedAt` checks. Every early return after
  `running` is set clears it (`analysis.js:294-296`, `:420-434`).
- PB4 at import: ONE state change, after the files are written.
- Every annotation-file write takes the record-write latch (`level-editor.js:332-344`).
- A pinned text changes only on purpose, with a ruling in this plan or its Ledger.
- Unit tests: `node --test test/*.test.js` (the glob; the directory form fails on Node 24). Each new test file uses
  its own id range: `test/hand-work-run.test.js` SP-9150..SP-9199, `tools/smoke/smoke-resegment.mjs` SP-9350..SP-9359.
- Testing uses synthetic films, checked through DOM, store and file reads. Never take or send a screenshot of a real
  radiograph.
- Conventional commit prefixes (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), one commit per task (Task 11 makes two,
  on purpose: see it), each ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Nothing is pushed, no PR is opened and nothing is released until the owner says so (HW26: one release, after one
  owner test).

## Review Focus

1. **A film opened for editing while a Re-segment batch is queued.** The person opens a queued film and moves a level
   without saving. That film's turn must skip it by name ("skipped with unsaved edits"), never re-run it and drop the
   edit. Pinned in Task 6 (`a film with a stashed editor is skipped as unsaved before running is set`) and Task 7
   (`the re-segment driver folds unsaved turns and names them`).
2. **The femoral heads overlap, or the backend lists them in the other order on the new run.** The study, the stored
   result and the annotation file must still agree slot by slot, or the editor reads both heads as edited and the next
   Save edits freezes them as hand work. A head dragged toward the other femur must still be matched to its own. A
   hand-edited head stays where the person put it, whatever its number. Pinned in Task 2 (`non-hand heads follow the
   base's slot order`, `a hand head takes the slot of its model counterpart`, `an edited head dragged toward the other
   femur keeps its own femur`, `openEditor keeps overlapping heads in step`), Task 3
   (`a head swap is not a move`, `a hand head dragged toward the other femur is not a move`) and Task 6 (`after a
   swapped re-run the editor reads both heads as segmented`).
3. **Annotation files written by older app versions.** They may have no `schema` key (the smoke suites seed such
   files) or no `femoral_heads`, and a placed C7 entry may have no `centroid` key. These must read as records, not as
   damaged. Pinned in Task 2 (`recordProblem accepts records older versions wrote`).
4. **Cervical and full-spine films, whose C7 has a centroid part.** The study never stores C7's centroid as a part
   (`levelsFromGeometry` gives `centroid: null`), but an annotation file keeps a placed one. An unchanged cervical
   film must keep its mark, and a film with a saved, placed C7 centroid must never read as unsaved. Pinned in Task 1
   (`pointsWithin treats a null part like a missing one`), Task 3 (`an unchanged cervical film has no moves` and
   `a saved C7 with a placed centroid is not unsaved`) and Task 6 (`a cervical re-run keeps an unmoved mark`).
5. **An import that fails part-way for one film**: its measuring call fails (backend gone), or its annotation file
   cannot be written after the bundle's stored result was placed. That film must be named and left as it was, its
   own stored result included (a calibration reference HW14 placed stays, P20). Pinned in Task 10 (`a failed measure names the film and places nothing for it`,
   `actionsToPlace leaves out every film dropped before placement`, `restoreIds puts back only the films whose patch
   is not applied`) and Task 11
   (`a bundle-base film whose record is not written gets its own stored result back`).

## Rulings made while planning

These fill gaps the design left or correct a slip in it. Each one is used by the task named. The owner reviews them
with the plan.

- **P1 (Tasks 4, 9).** "The bundle's model result" (HW13) is the bundle's stored result, its sidecar. `readBundle`
  now passes it through as `entry.model`. The bundle study's own geometry stays what the bundle's reviewer saw: it is
  the baseline for the bundle-side mark test (HW10). The design's §4.8 says the base "is the bundle study's
  geometry". That geometry already holds the bundle's hand levels, so the rewritten record would derive them as
  `segmented`: they would stop being hand work.
- **P2 (Tasks 4, 9).** A stored result's image size comes from its sidecar's PNG header: `prediction-facts` for a
  local film, `entry.model` for a bundle film. So the import's frame guard (HW25) and its unsaved check (§4.6) run at
  plan time without decoding a single image.
- **P3 (Task 9).** At import, a film whose LOCAL hand levels fail the frame guard against the base is skipped and
  named `hand levels outside the image`, as a re-run refuses one. HW25 names only the bundle side's refusal.
- **P4 (Task 2).** An annotation file with an `edited` or `manual` level that holds no usable geometry is damaged
  (HW19). Hand work is never dropped silently.
- **P5 (Task 3).** HW11's reason is set whenever a mark is lost, on both paths, even when the film has hand levels in
  its region. §4.3 limited it to films without, but the line names the moved codes and the manual-edits line does
  not. The line also shows in the Measurements panel (`measurementWarnings`), not only in the status breakdown.
- **P6 (Tasks 6, 7).** The run core's new skip outcomes are `{ skipped: true, unsaved: true }` and
  `{ skipped: true, reason }`. `advance` folds the skip outcomes, `review` (as `reviewKept`/`reviewLost`) and
  `recordWarning` (as `recordWarnings`) into lists and counts it adds to the batch only when they occur, so
  `newBatch`'s pinned shape holds. `kept` stays on the single-run outcome, for `rerunToastText`. Today's Segment
  message gains the matching clauses only when they occur.
- **P7 (Task 10).** The import's confirm measures first (geometry only, nothing on disk changes), then places files,
  then writes annotation files, then makes the one state change. A failed measure therefore leaves no placed sidecar
  behind. The design placed files first.
- **P8 (Task 9).** The import prompt's exact text is given in Task 9. "(N conflicts)" shows only when N > 0: §3 says
  so ("appear when nonzero"), although its sample shows "(0 conflicts)". The folder name is printed whole, as today.
  The keep-the-folder sentence (S16, B5) is kept only when there are films to add.
- **P9 (Task 9).** The import's skip reason for unsaved edits keeps today's words, `being edited`. The new reasons are
  `annotation file damaged` and `hand levels outside the image`.
- **P10 (Task 10).** A merge film with no model result on either side (hand levels only) takes its record's image
  facts from the contributing record (Task 9 step 7: the record whose hand levels were taken, else the usable local
  record, else the usable bundle record) and writes no outlines.
- **P11 (Task 6).** The toolbar Re-run is disabled for a film with a stashed editor (HW12). The run card's own buttons
  are unchanged: the run core refuses such a film with a toast.
- **P12 (Task 6).** HW22's interactive toast appears only when hand levels were kept, or the film was reviewed, or its
  annotation file was not updated. A first segmentation stays silent, as today.
- **P13 (Task 9).** A head's number can change across a run (P23), and the two heads usually overlap, so heads from
  the two sides pair by femur, never by id or by plain distance. Each side's hand heads come with `withHeadOrigins`
  applied (Task 9 step 3).
  - A side's references are those of Task 2's heads step 1: a shown hand head's `modelCircle`, else its own circle;
    a hidden one's `modelCircle`. Each side's hand heads with a reference find their femur with `matchHeads(basePool,
    those references)`. With no base circle, or for a head that matches none, the femur is unknown. `matchHeads` takes
    `{ center, radius }` only: `basePool` and the study circles below are stored `[x, y, r]` slots, read as
    `{ center: [x, y], radius: r }` first.
  - A hidden head with no `modelCircle` finds its femur by elimination: the one base circle left unmatched by
    `matchHeads(basePool, the hiding side's shown hand heads' references plus its study's circles less those heads'
    circles)` (`local.geometry` or `entry.study.geometry`, 1e-6). It is unknown when none or two are left. Never
    the side's study circles alone: a hand head dragged toward the hidden femur would be taken for it.
  - Pairing runs in this order: shown with shown, then hidden with shown, then hidden with hidden.
    - Two shown heads pair when they found the same femur. The shown heads whose femur is unknown pair through one
      `matchHeads(the bundle side's unknown shown heads, the local side's unknown shown heads)` call. A known and an
      unknown femur never pair.
    - A hidden head pairs with the other side's unpaired shown head on the same femur. When its femur, or the
      candidates', is unknown and more than one candidate qualifies, it pairs with the one left unmatched by
      `matchHeads(the candidates' circles, the hiding side's elimination references above)`; when that leaves none
      or both, it pairs with neither.
    - A hidden head pairs with the other side's unpaired hidden head when they found the same femur, or either is
      unknown. Two hidden heads that found different femurs are a conflict; the choice keeps one.
  - Paired heads that differ (visibility or circle) are a conflict. A paired head takes the local code; `from` names
    the side the choice took.
  - Unpaired hand heads come in, each taking a free code, local heads first. When more than two would come in, the
    side the choice prefers (local under `newer` on a tie) keeps all its heads; the other side's heads then fill the
    free codes in this order: a head on a femur no kept head has, then shown before hidden, then FH1 before FH2. The
    rest are dropped. Each dropped head adds its own code to `conflicts` (a code can appear twice; the count is the
    list's length).
- **P14 (Task 9).** A local annotation file that cannot be read at the moment (S42's locked file) is damaged
  (HW19 lists "the read is refused"). It is skipped as `annotation file damaged`, where today it is skipped as
  `already in the library`.
- **P15 (Task 9).** "Newer", for the conflict and comment rules, means the later `saved_at` that parses. A tie, or a
  time that does not parse, keeps the local side.

Added after the plan review (2026-12-12; the review's findings are summarised in the Ledger):

- **P16 (Tasks 9, 10).** When this library's result is the base, the merge base is the film's stored model result,
  its sidecar (`localFacts[id].geometry`, read with `prediction-facts`). It is never the study geometry: that
  already shows the film's own hand levels, so the rewritten file would call them `segmented` and the next re-run
  would replace them. This is P1's slip on the local side (design §4.8 says "the local study geometry"). The study
  geometry stays the merge's `previous` and the local mark's baseline. A film with a model result whose sidecar cannot
  be read takes the bundle's result when the bundle has one. Otherwise, when either side has a hand level the film
  shows, it is skipped and named `its saved segmentation is missing`; with none, nothing about its levels changes.
- **P17 (Tasks 5, 9, 10).** A newly created annotation file takes `saved_at` and `app_version` from the bundle's
  record, whatever else the bundle brought: both keys are required by the schema, and every later rewrite checks
  `saved_at`. `replaceLabelRecord` states what it expects instead of overloading a null date: the study's current
  `labelFile` (compared as `?? null`) and `expect: 'missing' | 'present'`. A study's `labelFile` changes only when a
  file was written.
- **P18 (Task 9).** What a merge writes besides geometry, measurements and qc depends on its base, and is listed in
  Task 9 step 2. A bundle base carries the bundle's `predictionId`, region, anterior side, thumbnail and (when named)
  view and clears a failure mark, so the study matches the stored result placed for it. A hand-only merge (no base)
  clears a failure mark and drops `qc.models`, so it reads as placed by hand.
- **P19 (Tasks 6, 10).** The import's confirm now takes minutes (one measuring call and one decode per merged film).
  While it runs (`flagsBusy === 'import'`), the Analysis screen refuses Re-run, the run card's buttons, RUN WITH MARKS,
  Edit, Save edits, Mark reviewed and the region and orientation selects, and the Calibration screen's study update
  (`rememberCalibration`) refuses too, each with `Wait for the import to finish.`
  As a backstop, the import re-checks each merge film just before its annotation file is written and again at its one
  state change, and names any that changed as `changed during the import`.
- **P20 (Tasks 4, 10).** A merge with the bundle's result as base copies the bundle's stored result over the film's before
  the annotation file is written. The film's own stored result is first copied aside on disk by the main process
  (never held in the renderer: with `Model results from the bundle` ticked that would be hundreds of images). When the
  film's patch is then not applied (its record write failed, or the last check dropped it), its own stored result is
  put back, or the placed one removed when it had none, so the study and its stored result still match. A merge that
  writes no record (no usable record on either side) is applied with the bundle's result; it is not put back.
  Two limits are documented rather than built (`docs/bundles.md`, Task 11): a film left `not merged` keeps the
  bundle's calibration reference when HW14 placed one (as today's stopped update does, S38); an import cut off by a
  crash between placement and its state change leaves those films FILM UNAVAILABLE until the bundle is imported
  again, which repairs them because a stored result that is not the study's own is never merged over (Task 10).
- **P21 (Tasks 9, 10, 11).** The design's labels use "my" for two different things: "My hand-edited levels" means the
  bundle's levels, while "keep mine" means this library's. The labels are pinned instead (Task 10): the box reads
  `Hand-edited levels from the bundle`, and the choice reads `keep the newer`, `keep this library's`,
  `keep the bundle's`. The option value `'mine'` becomes `'library'`.
- **P22 (Task 9).** A bundle annotation file with a problem (`recordProblem`) brings none of its levels, as one whose
  levels fall outside the image (HW25) does. Both are named in one toast clause with the reason.
- **P23 (Task 2).** Femoral heads are matched to the new model's circles all at once (`matchHeads`), each by where it
  came from: an edited hand head by the model circle it was edited from (its record's `model_circle`), a placed one by
  its own circle, an untouched one by its previous position. The two heads usually overlap on a lateral, so matching
  a head by where it sits now can give it the other femur's circle. Previous positions are never read by slot (design
  §10 trap 5). The slot numbers then
  follow the model's own order, so the study, the stored result and the annotation file agree slot by slot: the level
  editor reads the model's heads by slot. A hand head's number (Head 1 or Head 2) can change across a run; its
  position never does.
- **P24 (Task 12).** The owner check carries the counts a read-only run of the NEW planner gives on a copy of
  the library, not the released planner's 384 / 94. Record-less films whose local run failed take the bundle's result
  (HW13) and become merges, so the real numbers can differ.

## File structure

| File | Responsibility |
|---|---|
| `renderer/data/measure-request.js` (new) | The `/measure` request for a geometry and calibration, and the lumbar region fix on its answer. Shared by the queue, the run core and the import |
| `renderer/data/hand-merge.js` (new) | Pure: what hand work is, reading it from a record, the merge, the projection with anchors, the frame guard, the review test, the unsaved rule (`hasUnsavedEdits`), combining two sides, the rewritten record |
| `renderer/data/import-merge.js` (new) | The import confirm's measure and write passes over injected dependencies (no DOM), like `createBatchDriver`; `stillPlanned`, `mergedQc` |
| `renderer/data/levels.js` | `pointsWithin` (the Euclidean point test) |
| `renderer/data/predictions.js` | `hasModelResult` |
| `renderer/data/status.js` | The HW11 qc key, its reason line and `reviewPatch`; `reviewBlockedReason` refuses during an import (P19) |
| `renderer/components/measurements.js` | Shows the HW11 line in the Measurements panel |
| `renderer/viewer/measure-queue.js` | Uses the shared request helper; behaviour unchanged |
| `store-io.js`, `main.js`, `preload.js`, `renderer/api.js` | `read-label-record` (missing / damaged / ok) and `prediction-facts` (sidecar id, image size, geometry) |
| `bundle-io.js` | `readBundle` entries carry `model` (the bundle sidecar's facts) |
| `renderer/level-editor.js` | `labelWritesIdle`, `replaceLabelRecord` (latch kind `'rewrite'`), `editorHoldsEdits`; Edit and Save edits refuse during an import (P19) |
| `renderer/screens/analysis.js` | `imageFacts`, `storedImageFacts`, the run core's new steps, Mark reviewed clears the HW11 line, the import lock on runs, marks and region changes (P19) |
| `renderer/components/viewer.js` | The toolbar Re-run is disabled for a stashed editor and during an import |
| `renderer/data/batch.js`, `renderer/batch.js` | Re-segment planner, batch mode, texts; `startResegment` |
| `renderer/data/bundle.js` | The merge planner, options, prompt text, `applyImport`, `importMessage` |
| `renderer/screens/studies.js` | The Re-segment button and confirm; the import prompt's boxes, re-planning, progress, confirm |
| `tools/smoke/smoke-resegment.mjs` (new), `smoke-bundle.mjs`, `smoke-persist.mjs`, `tools/smoke/README.md` | Smoke coverage |
| `docs/bundles.md`, `docs/level-editor.md`, `CLAUDE.md` | Rewritten rules and the stale lines (design §10, trap 14) |

---

### Task 1: Shared pure pieces — the measure request, the 2 px point test, a model result

**Files:**
- Create: `renderer/data/measure-request.js`, `test/measure-request.test.js`
- Modify: `renderer/viewer/measure-queue.js`, `renderer/data/levels.js`, `renderer/data/predictions.js`
- Test: `test/levels.test.js`, `test/predictions.test.js` (create it if it does not exist), `test/measure-queue.test.js` (must still pass unchanged)

**Interfaces:**
- Produces:
  - `measureRequest(geometry, calibration) -> object`. It returns `cervicalMeasureGeometry(geometry, calibration)`
    when `geometry.region === 'cervical'`, `globalSvaMeasureGeometry(geometry, calibration)` when it is
    `'full_spine'`, and otherwise `{ vertebrae, s1_superior, femoral_circles, t1_superior: ?? null, t4_centroid: ?? null }`.
    This is exactly today's expression at `measure-queue.js:54-62`.
  - `measuredGeometry(requestRegion, result) -> geometry`. It returns `result.geometry` with `region: 'lumbar'` added
    when `requestRegion === 'lumbar'` and the answer has no region (`measure-queue.js:66-68`), as a new object. It
    never mutates `result`.
  - `pointsWithin(code, a, b, tolerance = 2) -> boolean` in `levels.js`. It walks the private `pointsOf(code)`
    accessors. Null and undefined are the same thing everywhere (`== null`): `levelsFromGeometry` gives every C7
    `centroid: null` and an absent C2 part null, while optional-chained endplate parts give undefined. Two absent
    levels are within; one absent is not. For each accessor: absent on both sides is within; absent on one side only is
    not (a part present on one side only); two points are within when their Euclidean distance is at most `tolerance`;
    the `radius` key is within when `|Δ| ≤ tolerance`.
  - `hasModelResult(study) -> boolean` in `predictions.js`: `study.measurements != null && study.geometry != null &&
    !study.processingError && !isHandPlaced(study)`.

- [ ] **Step 1: Write the failing tests**

```js
// test/measure-request.test.js
test('measureRequest shapes a lumbar request as the queue always has', () => {
  const g = { region: 'lumbar', vertebrae: { L1: 1 }, s1_superior: 2, femoral_circles: [], l1_center: [1, 1], image_width: 9 };
  assert.deepEqual(measureRequest(g, null), { vertebrae: { L1: 1 }, s1_superior: 2, femoral_circles: [], t1_superior: null, t4_centroid: null });
});
test('measureRequest hands cervical and full-spine films to their own shapers with the calibration', () => {
  // build a cervical and a full_spine geometry and a calibration bound to them; assert deepEqual with
  // cervicalMeasureGeometry(g, cal) and globalSvaMeasureGeometry(g, cal) respectively
});
test('measuredGeometry adds the lumbar region to a legacy answer and leaves others alone', () => {
  const result = deepFreeze({ geometry: { vertebrae: {} } });
  assert.equal(measuredGeometry('lumbar', result).region, 'lumbar');
  assert.equal(measuredGeometry('cervical', result).region, undefined);
  assert.equal(measuredGeometry('lumbar', { geometry: { region: 'full_spine' } }).region, 'full_spine');
});
// test/levels.test.js (append)
test('pointsWithin measures each point by Euclidean distance', () => {
  const at = (dx, dy) => ({ superior: [[10 + dx, 10 + dy], [20, 10]], inferior: [[10, 30], [20, 30]] });
  assert.equal(pointsWithin('L3', at(0, 0), at(1.9, 0)), true);
  assert.equal(pointsWithin('L3', at(0, 0), at(2.1, 0)), false);
  assert.equal(pointsWithin('L3', at(0, 0), at(1.5, 1.5)), false); // 2.12 px
});
test('pointsWithin counts a part present on one side only as moved, and two nulls as equal', () => {
  const full = { superior: [[10, 10], [20, 10]], inferior: [[10, 30], [20, 30]] };
  assert.equal(pointsWithin('L3', full, { superior: full.superior, inferior: null }), false);
  assert.equal(pointsWithin('L3', null, null), true);
  assert.equal(pointsWithin('L3', full, null), false);
});
test('pointsWithin treats a null part like a missing one', () => {
  const c7 = { superior: [[10, 10], [20, 10]], inferior: [[10, 30], [20, 30]], centroid: null };
  assert.equal(pointsWithin('C7', c7, { ...c7 }), true);                       // null centroid on both sides
  assert.equal(pointsWithin('C7', c7, { ...c7, centroid: [15, 20] }), false);  // placed on one side only
  const c2 = { inferior: [[10, 30], [20, 30]], centroid: null };               // C2 without its centroid
  assert.equal(pointsWithin('C2', c2, { ...c2 }), true);
  assert.equal(pointsWithin('C2', c2, { ...c2, centroid: [15, 20] }), false);
});
test('pointsWithin compares a head by centre distance and radius change', () => {
  const head = (x, r) => ({ center: [x, 50], radius: r, rim: null });
  assert.equal(pointsWithin('FH1', head(100, 20), head(101.9, 21.9)), true);
  assert.equal(pointsWithin('FH1', head(100, 20), head(100, 22.5)), false);
});
// test/predictions.test.js
test('hasModelResult is a model run that did not fail and was not placed by hand', () => {
  // a study with measurements, geometry, predictionId -> true; with processingError -> false;
  // no predictionId and no qc.models (isHandPlaced) -> false; measurements null -> false
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `node --test test/measure-request.test.js test/levels.test.js test/predictions.test.js`
Expected: FAIL. The new exports do not exist.

- [ ] **Step 3: Implement `measureRequest`, `measuredGeometry`, `pointsWithin` and `hasModelResult`**

Change `measure-queue.js` `recalculate` to call `measureRequest(geometry, study.calibration)` and
`measuredGeometry(geometry.region, result)`. Its patch and every other line stay as they are.

- [ ] **Step 4: Run the tests and see them pass**

Run: `node --test test/measure-request.test.js test/levels.test.js test/predictions.test.js test/measure-queue.test.js`
Expected: PASS. `measure-queue.test.js` passes unchanged: that is the parity check.

- [ ] **Step 5: Commit**

```bash
git add renderer/data/measure-request.js renderer/viewer/measure-queue.js renderer/data/levels.js renderer/data/predictions.js test/measure-request.test.js test/levels.test.js test/predictions.test.js
git commit -m "feat: shared measure request, Euclidean point test, hasModelResult"
```

---

### Task 2: Hand levels and the merge

**Files:**
- Create: `renderer/data/hand-merge.js`, `test/hand-merge.test.js`
- Modify: `renderer/data/levels.js` (`matchHeads`, `headsInStep`, `levelPoints`; `openEditor` and `assignHeads`
  `:488-545`), `renderer/data/label-record.js` (`recordHeadModels`), `renderer/level-editor.js` (`enterLevelEditor`
  `:239`)
- Test: `test/hand-merge.test.js`, `test/levels.test.js`, `test/label-record.test.js` (a direct `recordHeadModels`
  test), `test/level-editor-wiring.test.js` (SP-9575 strengthened)

**Interfaces:**
- Consumes: Task 1's `pointsWithin`. Existing: `recordLevels`, `toLabelRecord`, `isPlainRecord`, `LABEL_SCHEMA`
  (`label-record.js`); `levelsFromGeometry`, `filmTypeDefaults`, `kindOf`, `LEVEL_CODES`, `sameGeometry`
  (`levels.js`); `projectGeometry`, `projectsLevel` (`level-projection.js`); `levelContours` (`contours.js`).
- Produces:
  - `isHandEntry(raw) -> boolean`, for a raw record level or head (HW8). `state` is `edited` or `manual`, or `state`
    is `not_visible` with `source: 'annotator'`.
  - `recordProblem(record) -> string|null`. It returns `'not a label record'` unless `isPlainRecord(record)` and
    `record.levels` is a plain object (and `record.femoral_heads`, when present, is an array). It returns
    `'a hand-edited level has no usable geometry'` when an `edited`/`manual` entry reads with `geometry: null` through
    `recordLevels` (P4). It returns `'not a label record'` unless `record.image.width_px` and `height_px` are positive
    integers and `record.image.sha256` is a 64-character hex string, as the label schema already requires
    (`docs/design/level-editor/label-record.schema.json:19-24`; `toLabelRecord` always writes them). Otherwise it
    returns null. It never requires `schema`.
  - `handLevels(record) -> { [code]: { visible, source, geometry } }`. The hand codes only, read through
    `recordLevels` (heads by their `id`, FH1 = 1). A hidden-by-hand entry is `{ visible: false, source: 'annotator',
    geometry: null }`. A head entry whose record state is `edited` also carries `modelCircle` (from
    `recordHeadModels`), a sibling of `geometry`, never inside it (`sameGeometry` and `unsavedCount` compare geometry).
    A `modelCircle` is always `{ center, radius }`, never a stored `[x, y, r]` slot.
  - `recordHeadModels(record) -> { FH1: { state, circle, modelCircle } | null, FH2: ... }` in `label-record.js`, read
    from `femoral_heads` by `id`. `circle` is the head's own `{ center, radius }` and `modelCircle` its `model_circle`,
    each when it has a numeric centre and a radius above 0, else null.
  - `headsInStep(heads, stored) -> boolean` in `levels.js`, with `heads` from `recordHeadModels`: true when
    `stored?.femoral_circles` is an array and, for slot k (FH1 = 0): a `segmented` head's `circle` and an `edited` head's
    `modelCircle` equal `stored.femoral_circles[k]` (the slot `[x, y, r]` read as `{ center: [x, y], radius: r }`;
    centre and radius within 1e-6), and a `manual` head's slot holds no circle. Other states need nothing. It says the
    annotation file was written against that stored result.
  - `levelPoints(code, geometry) -> [x, y][]` in `levels.js`, built on the private `pointsOf`: the point values of a
    level's geometry in `pointKeys` order, absent parts skipped, never a radius (a head gives its centre only); `[]`
    for null geometry. A fresh array of copied points.
  - `withHeadOrigins(hand, record, stored) -> hand` in `hand-merge.js`. When `headsInStep(recordHeadModels(record),
    stored)`, each head hidden by hand at slot k gets `modelCircle = { center: [x, y], radius: r }` from
    `stored.femoral_circles[k] = [x, y, r]` (the circle it hid, read the way `circleFrom` reads a slot,
    `levels.js:430`), when there is one. Otherwise it returns `hand` unchanged. Never mutates.
  - `mergeLevels({ base, region, hand, previous }) -> { levels, model, hand, rekey }`. `rekey` maps each hand head's
    old code to its new one (`{ FH1: 'FH2' }` when it moved; identity otherwise).
    `base` is the base geometry or null;
    `region` is the resolved region; `hand` is shaped like `handLevels`' result; `previous` is the geometry of the film
    the hand heads' annotation file describes, or null (used for heads only, step 3). It returns editor-shaped levels for all 16 codes and the model levels the record compares
    against, with heads re-slotted (below).
  - `openEditor` (levels.js) re-keys the saved record's heads to the stored result's slots before `assignHeads`, when
    `saved.heads` (`recordHeadModels`, which `enterLevelEditor` now adds to `saved`) and `modelGeometry` are both
    given and `headsInStep(saved.heads, modelGeometry)` is false (a record written in step needs no re-key). References:
    a saved head whose state is `segmented` uses its own circle; `edited`, its `modelCircle`, else
    its own circle; `manual`, its own circle; a hidden one has none. `matchHeads(model circles, references)`, the
    model's `[x, y, r]` slots read as `{ center: [x, y], radius: r }` first; each
    matched head takes the matched slot; every other saved head keeps its own code when that slot is free, else the
    free one. The re-keyed entries serve geometry, `visible`, `source` and the baseline. Every record this plan writes,
    and every one Save edits writes today, is in step, so it opens as it does today, overlapping heads, R9's lone
    circle at slot 0 and SP-9575's hidden head beside a placed one included. The re-key covers a file the run could not rewrite (Task 6
    step 8), whose numbering is the old one. A caller that passes `saved` without `heads` gets no re-key.
  - `handShown({ hand, region, carrier }) -> string[]`. The hand codes the projection covers (`projectsLevel` against
    an editor `{ region }` and `carrier`), visible or hidden, in `LEVEL_CODES` order.
  - `projectMerged({ levels, model, region, carrier, base, hand }) -> geometry`. It returns
    `projectGeometry({ region, levels, model }, carrier)` plus HW17's anchors.
  - `frameFits({ hand, recorded, image }) -> boolean` (HW25). `recorded` and `image` are `{ width, height }`.
  - `mergedRecord({ levels, model, region, comment, study, image, modelInfo, appVersion, savedAt, mask }) -> record`.
    It wraps `toLabelRecord`, with `contours = levelContours(mask.pixels, mask.width, mask.height, mask.labels,
    { levels, model })`. All contours are null when `mask` is null.

**The merge, exactly (design §4.1):**
1. `model = levelsFromGeometry(base)` (all null when `base` is null). `defaults = filmTypeDefaults(region)`.
2. For each non-head code: a hand code takes `hand[code]` as it is. Any other code takes `{ visible:
   defaults.has(code) || model[code] != null, source: model[code] ? 'model' : 'film_type', geometry: model[code] }`.
3. Heads (P23). `pool` = `base.femoral_circles` in the base's own order, each `[x, y, r]` slot read as
   `{ center: [x, y], radius: r }` before `matchHeads` (as are `previous`'s circles below): slot k is `pool[k]`, which
   is how `levelsFromGeometry` reads the stored result (`levels.js:447-448`). The study, the stored result and the
   rewritten file must agree slot by slot, because the level editor reads the model's heads by slot from the stored
   result (`levels.js:535-536`). If they did not, both heads would read as edited and the next Save edits would
   freeze them as hand work. Never read a previous head by slot either (R9: a lone circle sits at slot 0 whichever
   head it is).
   The two heads usually overlap on a lateral, so a head is matched by where it came from, never by where it sits
   now: a head dragged toward the other femur's circle still belongs to its own.
   1. References. Each shown head gets one reference circle:
      - a hand head whose record says `edited`: its `modelCircle` (the circle it was edited from, carried by
        `handLevels`), else its own circle when that is missing or malformed;
      - a hand head whose record says `manual`: its own circle;
      - the heads that are not hand work: each circle of `previous.femoral_circles`, less any equal (centre and radius
        within 1e-6) to a shown hand head's circle, is one non-hand reference. When there are more of them than
        heads that are not hand work (`2 − hand heads`, shown or hidden), none is used: at an import whose hand heads
        come from both sides, `previous` can still show a model head where the other side's hand head is;
      - a head hidden by hand: its `modelCircle` (the circle it hid, from `withHeadOrigins`), else no reference.
   2. `matchHeads(pool, refs)` pairs references with pool circles, all at once (below).
   3. A hand head's counterpart is the pool circle matched to its reference, or none. A shown one keeps its own record
      circle, rim included; a hidden one stays hidden.
   4. The heads that are not hand work number `2 − (hand heads, shown or hidden)`. They keep the pool circles matched
      to non-hand references (at most that many, smallest distance first). When fewer are kept than there are
      non-hand heads, they also keep unclaimed circles, farthest from every shown hand head's centre first (the
      largest nearest distance; pool order on a tie), so the result does not depend on the backend's order. Any pool
      circle still left is the counterpart of a head hidden by hand that has none yet (the first such head, in FH1,
      FH2 order, takes the first left-over circle in pool order); any other left-over circle is dropped. This is how a head
      hidden by hand stays hidden.
   5. Slots follow the pool: the head a pool circle belongs to (the non-hand head showing it, or the hand head whose
      counterpart it is) takes that circle's slot k. Heads without a circle (a hand head with no counterpart, a
      non-hand head the pool had no circle for) fill the remaining slots in FH1, FH2 order, hand heads first. A
      non-hand head without a circle is `{ visible: defaults.has(code), source: 'film_type', geometry: null }`.
   6. `model.FHk` is `pool[k]` in `circleFrom`'s form (`{ center, radius, rim: null }`, `levels.js:430-433`), not the
      raw slot, when the pool has a slot k, else null: the model is the stored result read by slot, exactly as the
      level editor reads it. A hand head is then `edited` or `segmented` against that circle, as the editor would
      derive it.
   7. `mergeLevels` also returns `hand` re-keyed to the slots the hand heads took, with each head's `modelCircle`
      updated to its new `model` circle's `{ center, radius }` (or dropped when it has none), and `rekey` (old code to
      new). Every later
      step uses that returned `hand`: `handShown`, `frameFits`, `reviewMoves`' `exclude` and `handHeads`, `kept`,
      `projectMerged`. No `modelCircle` key ever reaches `levels` or a study.

   A hand head's number can therefore change across a run (Head 1 becomes Head 2); its position never does. A
   non-hand head's number follows the model's order, as it does after a plain run today.

**`matchHeads(pool, refs) -> (number|null)[]`** (exported from `levels.js`, shared by `mergeLevels`, `openEditor`'s
re-key and P13's pairing). `pool` and `refs` are arrays of `{ center, radius }` only (at most two of each, but nothing
breaks with more); every caller reads stored `[x, y, r]` slots into that form first. It returns, for each reference,
the index of the pool circle it is matched to, or null. A pair
counts only when the two centres lie within the larger of the two radii. Among all one-to-one matchings it keeps the
one with the most pairs, then the smallest total centre distance, then the earliest in reference order and pool
order (compare the index lists). Brute force over the matchings is fine. It never mutates its inputs.

**Anchors (HW17).** When `base.c7_centroid` is a point and C7 is not in `hand`, the projection's `c7_centroid` is
the base's: for cervical and full spine. When `base.l1_center` is a point, L1 is not in `hand` and the region is
`full_spine`, its `l1_center` is the base's. A lumbar film keeps the projection's own value (HW18).

**Frame guard (HW25).** The callers run it only for a side with a hand level the film shows. False when
`recorded.width !== image.width`. True when `image.height >= recorded.height`. Otherwise it is true only when every
point of every visible hand level (`levelPoints(code, geometry)`: absent parts skipped, centres for heads) has
`0 ≤ x < image.width` and `0 ≤ y < image.height`.

- [ ] **Step 1: Write the failing tests.** Fixtures go inline, built from `docs/design/level-editor/label-record.example.json` (read with `fs`, as `label-record.test.js` does) and an inline `lumbarGeometry()` like `test/levels.test.js:31`. In the comments below a circle is written `[x, y, r]`: inside `femoral_circles` that is the stored slot; a `modelCircle` or a hand head's circle is `{ center: [x, y], radius: r }`.

```js
test('isHandEntry follows HW8 for every state and source', () => {
  const cases = [
    ['edited', 'model', true], ['edited', 'annotator', true], ['manual', 'annotator', true],
    ['not_visible', 'annotator', true], ['not_visible', 'film_type', false], ['not_visible', 'model', false],
    ['segmented', 'annotator', false], ['segmented', 'model', false], ['not_placed', 'annotator', false],
  ];
  for (const [state, source, expected] of cases) assert.equal(isHandEntry({ state, source }), expected, `${state}/${source}`);
});
test('recordProblem accepts records older versions wrote', () => {
  const old = structuredClone(EXAMPLE); delete old.schema; delete old.femoral_heads;
  // the example's C7 is not_visible with no centroid key; make it a placed C7 that has none
  old.levels.C7 = { state: 'manual', source: 'annotator', edited_points: ['sa', 'sp', 'ia', 'ip'],
    corners: { sa: [900, 300], sp: [1000, 300], ia: [900, 380], ip: [1000, 380] }, model_corners: null, contour: null };
  assert.equal(recordProblem(old), null);
  assert.equal(recordLevels(old).C7.geometry.centroid, null);
});
test('recordProblem names a file that is not a record, and a hand level with no geometry', () => {
  assert.equal(recordProblem([]), 'not a label record');
  assert.equal(recordProblem({ levels: 3 }), 'not a label record');
  const broken = structuredClone(EXAMPLE); broken.levels.L2.corners = { sa: [1, 1] };  // L2 is edited in the example
  assert.equal(recordProblem(broken), 'a hand-edited level has no usable geometry');
  const noImage = structuredClone(EXAMPLE); delete noImage.image;
  assert.equal(recordProblem(noImage), 'not a label record');
  const zero = structuredClone(EXAMPLE); zero.image.width_px = 0;
  assert.equal(recordProblem(zero), 'not a label record');
});
test('handLevels carries an edited head\'s model circle beside its geometry', () => {
  // the example's FH2 is edited: handLevels(EXAMPLE).FH2.modelCircle deepEquals its model_circle; geometry has no
  // modelCircle key; recordHeadModels(EXAMPLE).FH1 has state 'segmented' and modelCircle null
});
test('headsInStep says whether the file was written against this stored result', () => {
  // heads FH1 segmented circle [100,500,40], FH2 edited modelCircle [301,500,40]; stored [[100,500,40],[301,500,40]] -> true;
  // stored [[301,500,40],[100,500,40]] -> false; FH1 not_visible, FH2 manual; stored [[140,400,20]] -> true;
  // stored [[140,400,20],[150,400,20]] -> false (a placed head's slot holds a circle); stored null -> false
});
test('withHeadOrigins gives a hidden head the circle it hid, only when the file is in step', () => {
  // record FH1 not_visible (annotator), FH2 manual [150,400,20]; stored [[140,400,20]] -> hand.FH1.modelCircle
  // [140,400,20]; stored [[140,400,20],[150,400,20]] -> hand unchanged; the input hand is not mutated
});
test('matchHeads keeps the most pairs, then the smallest total distance', () => {
  const pool = [{ center: [300, 500], radius: 50 }, { center: [320, 505], radius: 48 }];
  assert.deepEqual(matchHeads(pool, pool), [0, 1]);
  assert.deepEqual(matchHeads(pool, [{ center: [315, 500], radius: 50 }]), [1]);  // alone, nearest wins
  assert.deepEqual(matchHeads(pool, [{ center: [315, 500], radius: 50 }, { center: [320, 505], radius: 48 }]), [0, 1]);
  assert.deepEqual(matchHeads(pool, [{ center: [900, 500], radius: 40 }]), [null]);  // outside both radii
});
test('handLevels keeps moved, placed and hidden-by-hand levels and nothing else', () => {
  assert.deepEqual(Object.keys(handLevels(EXAMPLE)).sort(), ['FH2', 'L2', 'L3']);  // the example's edited, manual, edited head
});
test('mergeLevels: a hand level wins, others take the base, a dropped level is not resurrected', () => {
  // base = lumbarGeometry() without L5; hand = { L4: moved, L5: { visible: true, source: 'annotator', geometry: placed } }
  // expect levels.L4.geometry === hand geometry, levels.L1 equals model L1 with source 'model',
  // levels.L5 from hand; with hand lacking L5 and base lacking L5, levels.L5.geometry === null
});
test('mergeLevels: hidden by hand stays hidden where the model finds the level', () => {
  // hand = { L5: { visible: false, source: 'annotator', geometry: null } }, base has L5 -> levels.L5.visible === false
});
test('mergeLevels keeps T1 and T4 hand levels on a lumbar film', () => { /* hand T1, T4 -> both in levels as given */ });
test('non-hand heads follow the base\'s slot order, so the study, the stored result and the file agree', () => {
  // previous femoral_circles [[100,500,40],[300,500,40]]; base [[302,501,40],[99,499,40]]; no hand heads
  // -> levels.FH1 centre [302,501] and FH2 [99,499] (the base's order); model.FHk deepEquals levelsFromGeometry(base).FHk;
  //    mergedRecord gives femoral_heads[0] and [1] state 'segmented'
});
test('an edited head dragged toward the other femur keeps its own femur', () => {
  // base and previous model [[300,500,50],[320,505,48]]; study (previous) [[315,500,50],[320,505,48]];
  // hand FH1 edited at [315,500,50], modelCircle [300,500,50]
  // -> FH1 is the hand circle with model [300,500]; FH2 [320,505] source 'model'; rekey identity
  //    (Task 3's 'a hand head dragged toward the other femur is not a move' runs reviewMoves on this fixture)
});
test('a hand head takes the slot of its model counterpart', () => {
  // hand FH1 edited at [300,500,40] with a rim, modelCircle [301,500,40] (an older run listed it first);
  // base [[100,500,40],[301,500,40]]
  // -> levels.FH2 is the hand circle with its rim, model.FH2 centre [301,500]; levels.FH1 centre [100,500], source
  //    'model'; the returned hand is keyed FH2; mergedRecord gives femoral_heads id 2 'edited', id 1 'segmented'
});
test('a lone hand head is not read as the other head\'s previous position', () => {
  // previous femoral_circles [[300,500,40]] is the hand FH2 (the study showed only it); hand FH2 manual at
  // [300,500,40]; it matches nothing (50 and 200 px away, radius 40), and step 1's subtraction leaves no previous centre:
  // base [[100,500,40],[350,500,40]] -> FH1 [100,500] from the model; the hand head in FH2 with model [350,500]
  // base [[350,500,40],[100,500,40]] -> the hand head in FH1 with model [350,500]; FH2 [100,500] from the model
  // (never a second head 50 px from the hand head)
});
test('an identical re-run keeps a hidden head and a placed head beside it as they are', () => {
  // SP-9575's layout: base and previous model [[140,400,20]]; hand FH1 hidden with modelCircle [140,400,20], FH2 manual
  // at [150,400,20] -> FH1 hidden with model [140,400]; FH2 the hand circle, model null (manual); rekey identity
});
test('at an import with hand heads from both sides, a stale model head in previous takes nothing', () => {
  // base [[300,500,50],[320,505,48]]; previous [[320,505,48]] (the local study, which hid FH1);
  // hand FH1 hidden with modelCircle [300,500,50], FH2 edited at [325,505,48] with modelCircle [322,506,48]
  // -> FH1 hidden with model [300,500]; FH2 the hand circle with model [320,505] (Revert gives [320,505])
});
test('a head hidden by hand stays hidden when the base finds both heads, in either order', () => {
  // hand FH1 { visible: false, source: 'annotator' }; previous [[300,500,40]] (the untouched head)
  // base [[99,499,40],[301,500,40]] -> FH2 visible at [301,500] (source 'model'), FH1 hidden with model [99,499]
  // base [[301,500,40],[99,499,40]] -> FH1 visible at [301,500], FH2 hidden with model [99,499]
  // either way exactly one visible head, at [301,500]
});
test('a base with one circle and no hand heads fills FH1, as the stored result reads it', () => {
  // previous [[100,500,40],[300,500,40]]; base [[301,500,40]] -> levels.FH1 centre [301,500]; FH2 geometry null
});
test('projectMerged keeps the base image fields and anterior side, and the stored result still matches', () => {
  // cervical base with image_width/height, source_sha256, coordinate_space, anterior_side; carrier carries
  // predictionId 'p1', qc.models; geometry = projectMerged(...); assert those keys equal the base's and
  // predictionMatchesStudy({ ...carrier, geometry, measurements: {} }, { prediction_id: 'p1', geometry: base, measurements: {} })
});
test('projectMerged carries the model anchors where C7 and L1 are untouched', () => {
  // full_spine base with c7_centroid [5,5] and l1_center [7,7]: untouched -> equal; hand C7 -> projection's own
});
test('frameFits: same width; a shorter image only when every hand point is inside', () => {
  const hand = { L4: { visible: true, source: 'annotator', geometry: { superior: [[10, 100], [20, 100]], inferior: [[10, 150], [20, 150]] } } };
  assert.equal(frameFits({ hand, recorded: { width: 400, height: 600 }, image: { width: 400, height: 600 } }), true);
  assert.equal(frameFits({ hand, recorded: { width: 400, height: 600 }, image: { width: 401, height: 600 } }), false);
});
test('frameFits accepts a shorter image when every hand point is inside', () => {
  // image height 200 -> true; image height 150 -> false (y = 150 is outside)
});
test('mergedRecord re-derives states against the new model and keeps the date it is given', () => {
  // hand L4 moved over a new base -> levels.L4.state 'edited' with model_corners of the new base;
  // untouched L3 -> 'segmented'; hidden-by-hand L5 -> 'not_visible'/'annotator';
  // saved_at and app_version equal the arguments; validateAgainst(SCHEMA, record).ok === true
});
test('the merge never mutates its inputs', () => { /* deepFreeze base, hand, previous; call each export */ });
// label-record.test.js
test('recordHeadModels reads each head by id, with its own circle and its model circle', () => {
  // EXAMPLE -> FH1 { state: 'segmented', circle: { center: [728, 2346], radius: 136 }, modelCircle: null },
  //            FH2 { state: 'edited', circle: { center: [795, 2302], radius: 141 }, modelCircle: { center: [792, 2302], radius: 143 } };
  // a head with radius 0 or a non-numeric centre gives circle null; no femoral_heads -> { FH1: null, FH2: null }
});
// levels.test.js
test('levelPoints lists a level\'s points, absent parts skipped; a head gives its centre only', () => {
  // levelPoints('L3', { superior: [[10, 10], [20, 10]], inferior: null }) -> [[10, 10], [20, 10]];
  // levelPoints('C7', { superior: …, inferior: …, centroid: [15, 20] }) ends with [15, 20];
  // levelPoints('FH1', { center: [100, 50], radius: 20, rim: null }) -> [[100, 50]]; levelPoints('L3', null) -> []
});
test('openEditor re-keys a stale record\'s heads to the stored result\'s slots', () => {
  // record FH1 edited at [300,500,40] (rim) with model_circle [301,500,40], FH2 segmented at [99,499,40];
  // model [[99,499,40],[301,500,40]]; study [[99,499,40],[300,500,40]]
  // -> FH1 [99,499] segmented; FH2 the hand circle with its rim, edited against [301,500]; unsavedCount 0
});
test('openEditor re-keys a stale hidden head', () => {
  // record FH1 not_visible (annotator), FH2 segmented [301,500,40]; model [[301,500,40],[99,499,40]];
  // study [[301,500,40]] -> FH1 visible and segmented at [301,500]; FH2 hidden; unsavedCount 0
});
test('openEditor leaves a record written in step with the study as it is', () => {
  // R9: record FH1 not_visible, FH2 edited at [300,500,40] with model_circle [301,500,40];
  // model [[99,499,40],[301,500,40]]; study [[300,500,40]] -> the same levels as before this change
});
test('openEditor keeps overlapping heads in step: one edited toward the other stays Head 1', () => {
  // record FH1 edited at [315,500,50] with model_circle [300,500,50], FH2 segmented [320,505,48];
  // model [[300,500,50],[320,505,48]]; study [[315,500,50],[320,505,48]]
  // -> FH1 edited, FH2 segmented, unsavedCount 0; revertLevel(FH1) gives [300,500]
});
test('openEditor keeps a hidden head beside a placed one (SP-9575) as it is', () => {
  // record FH1 not_visible, FH2 manual [150,400,20]; model [[140,400,20]]; study [[150,400,20]] -> FH1 hidden,
  // FH2 manual; unsavedCount 0. Also strengthen SP-9575 (test/level-editor-wiring.test.js:1484) to assert the same
});
test('openEditor keeps R9 with overlapping heads in step', () => {
  // record FH1 not_visible, FH2 edited at [305,500,48] with model_circle [320,505,48]; model
  // [[300,500,50],[320,505,48]]; study [[305,500,48]] -> FH1 hidden, FH2 the hand circle; revertLevel(FH2) gives [320,505]
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/hand-merge.test.js test/levels.test.js test/label-record.test.js`. Expected: FAIL (the module does not exist; `matchHeads`, `levelPoints` and `recordHeadModels` are not defined).
- [ ] **Step 3: Implement the module** with the signatures and rules above. Keep it pure: no store, no DOM, no I/O.
- [ ] **Step 4: Run and see them pass.** Run: `node --test test/hand-merge.test.js test/label-record.test.js test/level-projection.test.js test/levels.test.js test/level-editor-wiring.test.js test/level-handles.test.js`.
  Expected: PASS (the last three: the editor's existing tests still pass with the re-key).
- [ ] **Step 5: Commit** with `git add renderer/data/hand-merge.js renderer/data/levels.js renderer/data/label-record.js renderer/level-editor.js test/hand-merge.test.js test/levels.test.js test/label-record.test.js test/level-editor-wiring.test.js`, message `feat: hand-merge — hand levels, the merge, the frame guard, the rewritten record; the editor re-keys stale heads`.

---

### Task 3: The review test, the unsaved test and the reason line

**Files:**
- Modify: `renderer/data/hand-merge.js`, `renderer/data/status.js`, `renderer/components/measurements.js`,
  `renderer/screens/analysis.js` (`toggleReviewed`, `:1169-1180`)
- Test: `test/hand-merge.test.js`, `test/status.test.js` (the Measurements panel case goes here too)

**Interfaces:**
- Produces:
  - `REVIEW_TOLERANCE = 2` and `reviewMoves({ before, after, beforeRegion, afterRegion, exclude = [], handHeads = [],
    tolerance = REVIEW_TOLERANCE }) -> string[]` in `hand-merge.js`. `before` and `after` are geometries; `exclude` is the hand codes the film shows; `handHeads` is
    the hand heads' circles `[{ center, radius }]`. It returns the moved codes in `LEVEL_CODES` order.
  - `hasCommittedEdits({ study, oldModel, record }) -> boolean` in `hand-merge.js` (§4.6).
  - `hasUnsavedEdits({ held, study, oldModel, record }) -> boolean` in `hand-merge.js`: `held ||
    (study.qc?.manual_edits?.landmarks === true && hasCommittedEdits({ study, oldModel, record }))`. This is THE
    unsaved rule. Tasks 6, 8 and 10 all call it, with the same reads ("the unsaved reads"), with one exception: at
    import (Task 10) `oldModel` is `getPrediction(id)?.geometry`, then the `predictionId`-matched `localFacts[id]`,
    because a sidecar that is not the study's own is not its old model:
    - `held = editorHoldsEdits(state, id)` (Task 5);
    - only when `manual_edits.landmarks` is true: `oldModel = getPrediction(id)?.geometry ?? (await
      predictionFacts(id))?.geometry ?? null`, read whether or not the film names an annotation file;
    - `record` = the parsed annotation file, or null when the study names none or it is missing. (A damaged file
      stops the film before this rule matters.)

    A discarded, never-saved film (Discard commits the model back, and sets `manual_edits.landmarks`) shows the old
    model, so it is not unsaved.
  - `REVIEW_MOVED = 'review_moved'`, `withReviewMoved(qc, by, codes) -> qc`, `reviewMovedText(qc) -> string|null`
    (codes joined through `rowName`, below), `reviewPatch(study, reviewedAt) -> { reviewedAt, qc }` in `status.js`.
    `by` is `'rerun'` or `'import'`;
    `qc.review_moved = { by, codes }`.

**The review test (HW9).**
- When `beforeRegion !== afterRegion`, every non-excluded code placed on either side is moved.
- Otherwise, each non-head code not in `exclude` is moved unless
  `pointsWithin(code, levelsFromGeometry(before)[code], levelsFromGeometry(after)[code], tolerance)`.
- Heads, as a set:
  1. `A` = `after.femoral_circles` minus any circle equal (centre and radius within 1e-6) to one in `handHeads`.
  2. `B` = `before.femoral_circles`.
  3. Each circle in `A` must pair with a distinct circle in `B`: centre and radius each within `tolerance`, taking
     the better of the two pairings.
  4. The circles of `B` left unpaired must number at most `handHeads.length`.
  5. If either check fails, the moved codes gain `FH1` and `FH2`, less any code in `exclude`.

**The committed-unsaved test (§4.6).** It is true when some code covered by the study's projection (`projectsLevel`
against an editor `{ region: studyRegion(study) }`, heads compared as sets with a 1e-6 tolerance) has a study level
that differs (`sameGeometry`) both from `levelsFromGeometry(oldModel)[code]` and from the record's level (`recordLevels(record)[code]`,
visible and placed, else null). Null is equal to null. C7 is compared without its `centroid` key on all three sides,
and a C7 whose remaining parts are all absent counts as null: the study never stores a placed C7 centroid as the part
(`levels.js:420-427`), while the record keeps it. Never read `geometry.c7_centroid` for this test (it holds the quad
mean or the model anchor). Only `hasUnsavedEdits` calls it.

**The reason line (HW11, P5).**
- After a run: `Re-run moved L3, L4 since the review — check them`, or with one code
  `Re-run moved L3 since the review — check it`.
- After an import: `L3, L4 differ from the reviewed film — check them`, or with one code
  `L3 differs from the reviewed film — check it`.
- The stored `codes` stay codes (`['FH1']`). `reviewMovedText` shows each through `rowName(code)` (`levels.js:161`;
  `status.js` imports it, and `levels.js` imports neither `status.js` nor `batch.js`, so there is no cycle): `Head 1`,
  `Head 2`, `T1 endplate`, `T4 centroid`, every other code as itself. So codes `['FH1']` after a run read
  `Re-run moved Head 1 since the review — check it`. Task 6's `rerunToastText` names codes the same way.

`reviewReasons(study)` puts the line first when it is present. `measurementWarnings(qc, region)` puts it first too,
and the cervical and full-spine filter never removes it. `reviewPatch(study, reviewedAt)` returns `qc` without
`review_moved` when `reviewedAt` is a string. When unmarking, it returns `study.qc` unchanged. `toggleReviewed`
writes `reviewPatch(open, reviewedAt)` in its one `setState`.

- [ ] **Step 1: Write the failing tests**

```js
// hand-merge.test.js
test('reviewMoves: 1.9 px kept, 2.1 px moved, a 1.5/1.5 diagonal moved', () => { /* L3 shifted on `after` */ });
test('reviewMoves: a level that appears or disappears is moved, a partial endplate gaining a part too', () => {});
test('reviewMoves: excluded hand codes are left out', () => { /* L4 moved but exclude ['L4'] -> [] */ });
test('a head swap is not a move', () => {
  // before circles [[100,500,40],[300,500,40]], after [[300,501,40],[101,500,40]] -> []
});
test('a hand head dragged toward the other femur is not a move', () => {
  // Task 2's fixture ('an edited head dragged toward the other femur keeps its own femur'): base and previous model
  // [[300,500,50],[320,505,48]]; previous (the study) [[315,500,50],[320,505,48]]; hand FH1 edited at [315,500,50],
  // modelCircle [300,500,50]; { levels, model, hand } = mergeLevels(...); projected = projectMerged(...)
  // -> reviewMoves({ before: previous, after: projected, exclude: ['FH1'], handHeads: [the hand circle] }) is []
});
test('a hand head is left out and the model head still counts', () => {
  // handHeads [{center:[100,500],radius:40}]; before has both heads; after has the hand head plus the other head moved 5 px -> ['FH2'] or ['FH1'] per exclude
});
test('reviewMoves: a region change moves every code shown', () => {});
test('an unchanged cervical film has no moves, and neither has an unchanged full-spine film', () => {
  // before and after the same cervical geometry with C2..C7 (C7 centroid null from levelsFromGeometry) -> [];
  // the same for a full_spine geometry
});
test('hasCommittedEdits: an edit committed after the last save is unsaved', () => {
  // study L4 at hand position B, record L4 at A, old model L4 at M -> true
});
test('hasCommittedEdits: a study showing the saved hand level, or a model left by an old re-run, is not', () => {
  // study L4 === record L4 -> false; study L4 === oldModel L4 (record differs) -> false
});
test('a saved C7 with a placed centroid is not unsaved', () => {
  // record C7 manual with corners and centroid [15,20]; study shows those corners (centroid null in the study);
  // oldModel C7 elsewhere -> false. An untouched model C7 with no record centroid -> false
});
test('hasUnsavedEdits: a held editor; a committed edit; a discarded never-saved film is not', () => {
  // held true -> true; landmarks true, study L4 differs from oldModel and record null -> true;
  // landmarks true, study equals oldModel, record null -> false; landmarks false -> false whatever the levels
});
// status.test.js
test('a review_moved key reads Needs review and names the codes', () => {
  const study = { measurements: CLEAN.measurements, qc: { review_moved: { by: 'rerun', codes: ['L3', 'L4'] } } };  // CLEAN: status.test.js:134
  assert.equal(deriveStatus(study), 'rev');
  assert.equal(reviewReasons(study)[0], 'Re-run moved L3, L4 since the review — check them');
  assert.equal(reviewMovedText({ review_moved: { by: 'import', codes: ['L3'] } }), 'L3 differs from the reviewed film — check it');
  assert.equal(reviewMovedText({ review_moved: { by: 'rerun', codes: ['FH1'] } }), 'Re-run moved Head 1 since the review — check it');
  assert.equal(reviewMovedText({ review_moved: { by: 'import', codes: ['T1', 'FH2'] } }),
    'T1 endplate, Head 2 differ from the reviewed film — check them');
});
test('marking reviewed drops the review_moved line; unmarking leaves qc alone', () => {
  const study = { qc: { review_moved: { by: 'rerun', codes: ['L3'] }, models: { vertebrae: 'x' } } };
  assert.deepEqual(reviewPatch(study, '2026-12-12T00:00:00.000Z').qc, { models: { vertebrae: 'x' } });
  assert.equal(reviewPatch(study, null).qc, study.qc);
});
test('the Measurements panel shows the review_moved line on every region', () => {
  // measurementWarnings({ review_moved: … }, 'cervical')[0] is the line; same for 'full_spine' and 'lumbar'
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/hand-merge.test.js test/status.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the rules above. Wire `toggleReviewed` to `reviewPatch`. That change is DOM-side: check it in Task 11's smoke.
- [ ] **Step 4: Run the whole unit suite.** Run: `node --test test/*.test.js`. Expected: PASS, including the pinned `status.test.js:224-240` (a mark never removes a derived reason).
- [ ] **Step 5: Commit** with the message `feat: the 2 px review test, the committed-edit test, the review_moved reason`.

---

### Task 4: Main-process reads — missing versus damaged, and a stored result's facts

**Files:**
- Modify: `store-io.js`, `main.js` (beside `:381`), `preload.js` (beside `:29-31`), `renderer/api.js`, `bundle-io.js`
  (`namedJson` `:248`, `readEntry` `:272`)
- Test: `test/store-io.test.js`, `test/api.test.js`, `test/api-persistence.test.js`, `test/bundle-io.test.js`

**Interfaces:**
- Produces:
  - `readJsonStatus(filePath) -> Promise<{ status: 'missing' } | { status: 'damaged' } | { status: 'ok', value }>`
    in `store-io.js`. ENOENT gives `missing`. Any other read error (EACCES, EBUSY, EISDIR), a parse failure, or a
    value that is not a plain object gives `damaged`.
  - `pngSize(base64) -> { width, height } | null` in `store-io.js`. It reads the PNG signature and the IHDR width and
    height (bytes 16–23, big-endian). Anything else gives null.
  - `sidecarFacts(sidecar) -> { predictionId, width, height, geometry, measurements, qc } | null` in `store-io.js`.
    `predictionId` is `sidecar.prediction_id ?? null` (the sidecar's own key, `analysis.js:437`). It returns null when
    the sidecar is not a plain object or has no geometry; `width`/`height` come from
    `pngSize(sidecar.image_png)` and are null when that is null.
  - IPC `read-label-record` (name): `labelPath(name)`, then `readJsonStatus`. The record arrives as
    `{ status: 'ok', record }`. The handler never rejects: an invalid name (`labelPath` throws) gives
    `{ status: 'damaged' }`.
  - IPC `prediction-facts` (id): `readJsonOrNull(predictionPath(id))`, then `sidecarFacts`. The handler never
    rejects: a missing, unparsable or unreadable sidecar (`readJsonOrNull` rethrows EACCES and EBUSY) and an invalid
    id give null.
  - `readLabelRecord(name)` and `predictionFacts(id)` in `api.js`. They are reads, so not gated by `assertWritable`.
    They still reject with BRIDGE_UNAVAILABLE when there is no bridge, as every api call does; callers treat that
    rejection as `damaged` and null respectively.
  - `readBundle` entries gain `model: sidecarFacts(parsed sidecar) | null` (P1). `namedJson` returns the parsed object
    with its status, and `has.prediction` keeps its meaning.
  - IPC `backup-predictions` (ids) and `settle-prediction-backups` ({ restore, discard }) (P20), through
    `predictionPath(id)` (which validates the id) and a backup path beside it, `<id>.json.import-backup`. Neither
    handler rejects. Nothing lists `predictions/` (no readdir), so a backup left behind is never read; the next
    backup of that id overwrites it. An import cut off between placement and its state change (the app closed) leaves
    those films on the bundle's stored result under their old `predictionId`, so they read FILM UNAVAILABLE until the
    bundle is imported again (P20); the confirm therefore blocks closing the window while it runs (Task 10).
    - `backup-predictions` gives `{ [id]: 'saved' | 'none' | 'failed' }`: `copyFile` to the backup path; ENOENT
      gives `none` (and removes any old backup of that id); any other error, or an invalid id, gives `failed`.
    - `settle-prediction-backups` gives `{ [id]: 'restored' | 'removed' | 'discarded' | 'failed' }`. For a
      `restore` id: rename the backup over `<id>.json` (`restored`), or, with no backup, unlink `<id>.json`, ENOENT
      included (`removed`). For a `discard` id: unlink the backup, ENOENT included (`discarded`). Any other error
      gives `failed`.
  - `backupPredictions(ids)` and `settlePredictionBackups({ restore, discard })` in `api.js`, gated by
    `assertWritable` like the other writes.

- [ ] **Step 1: Write the failing tests.** In `store-io.test.js`, use the `tempDir` and `after` cleanup already there.

```js
test('readJsonStatus tells a missing file from a damaged one', async () => {
  const dir = await tempDir('status-');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'none.json')), { status: 'missing' });
  await writeFile(path.join(dir, 'bad.json'), '{', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'bad.json')), { status: 'damaged' });
  await writeFile(path.join(dir, 'list.json'), '[1]', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'list.json')), { status: 'damaged' });
  await mkdir(path.join(dir, 'dir.json'));
  assert.deepEqual(await readJsonStatus(path.join(dir, 'dir.json')), { status: 'damaged' }); // EISDIR, a refused read
  await writeFile(path.join(dir, 'ok.json'), '{"a":1}', 'utf8');
  assert.deepEqual(await readJsonStatus(path.join(dir, 'ok.json')), { status: 'ok', value: { a: 1 } });
});
test('pngSize reads the IHDR of a PNG and nothing else', () => {
  // a 1x1 PNG base64 literal -> { width: 1, height: 1 }; a hand-built 400x600 header -> { width: 400, height: 600 };
  // 'AAAA' -> null; '' -> null
});
test('sidecarFacts takes the id, the image size and the model result', () => { /* … */ });
// main-process handlers are not unit-tested here; put the two backup helpers in store-io.js as
// backupFile(src, backup) -> 'saved'|'none'|'failed' and settleBackup(src, backup, op) -> outcome, and test them:
test('backupFile and settleBackup copy aside, put back, remove and discard', async () => {
  // saved then restored gives the old bytes back; none then restore removes a file placed meanwhile;
  // discard removes the backup; a missing file under restore or discard is not an error
});
// api.test.js: pass-through, IPC-prefix strip and BRIDGE_UNAVAILABLE for readLabelRecord, predictionFacts,
//   backupPredictions and settlePredictionBackups
// api-persistence.test.js: readLabelRecord and predictionFacts still reach the bridge after disablePersistence;
test('after disablePersistence, backupPredictions and settlePredictionBackups reject without touching the bridge', async () => {
  // as the saveStudies/savePrediction test there (:19): both reject, and the bridge's two keys are never called
});
// bundle-io.test.js
test('readBundle passes the bundle sidecar facts through as model', async () => {
  // an exported study with a prediction.json whose image_png is a 2x3 PNG -> entry.model.width 2, .height 3,
  // .predictionId and .geometry from the file; an entry without a sidecar -> model null
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/store-io.test.js test/api.test.js test/api-persistence.test.js test/bundle-io.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the five `store-io.js` functions (`readJsonStatus`, `pngSize`, `sidecarFacts`, `backupFile`, `settleBackup`), the four channels (`read-label-record`, `prediction-facts`, `backup-predictions`, `settle-prediction-backups`), their preload keys (`readLabelRecord`, `predictionFacts`, `backupPredictions`, `settlePredictionBackups`, beside `:29-31`) and the four api wrappers of the same names. Add no new top-level main-process file: that would need `package.json` `build.files`, `electron-builder.preview.yml` and `tools/packaging/check_desktop_bundle.cjs` to change too.
- [ ] **Step 4: Run and see them pass, plus the syntax check.** Run: `node --test test/store-io.test.js test/api.test.js test/api-persistence.test.js test/bundle-io.test.js test/main-process-syntax.test.js`. Expected: PASS. No test checks that a channel name matches across the three files: Task 11's smoke does.
- [ ] **Step 5: Commit** with the message `feat: read-label-record, prediction-facts and prediction backups; bundles carry their sidecar facts`.

---

### Task 5: Annotation-file writes under the latch

**Files:**
- Modify: `renderer/level-editor.js`
- Test: `test/level-editor-wiring.test.js` (its `withBridge`/`withStore`/`labelBridge` harness, ids from its free
  gaps `SP-9541..9549`)

**Interfaces:**
- Consumes: Task 4's `readLabelRecord`. Existing: `saveLabelRecord`, `deleteLabelRecord`, `withRecordFlags`, the
  private `holdWrite`/`saving`/`writeEnded`.
- Produces:
  - `labelWritesIdle() -> Promise<void>`. It waits only while `saving` is held. It never waits for a bulk flag sync
    and never takes the latch.
  - `replaceLabelRecord({ studyId, addedAt, file, studyLabelFile, expect, savedAt, record, changed = 'it changed
    during the run' }) -> Promise<{ status: 'written' } | { status: 'skipped', reason } | { status: 'failed', reason }>`
    (P17). `file` is the name to write. `studyLabelFile` is the study's `labelFile` as the caller read it (`?? null`).
    `expect` is `'present'` (overwrite the file read earlier, whose `saved_at` was `savedAt`, compared as `?? null`)
    or `'missing'` (create it; there must be no file). `changed` is the skip reason, so the import can say
    `changed during the import`. It never rejects. Steps:
    1. Wait `while (saving)`, then hold the latch kind `'rewrite'`.
    2. Re-read with `readLabelRecord(file)`; a rejection reads as damaged.
    3. Skip with reason `changed` unless all of these hold: the study with `studyId` still has `addedAt`; its
       `labelFile ?? null` equals `studyLabelFile`; and the read gives `{ status: 'ok' }` with
       `(record.saved_at ?? null) === savedAt` under `'present'`, or `{ status: 'missing' }` under `'missing'`.
       One exception: when `studyLabelFile` is null (a fresh name), any read status is accepted as long as no live
       study names `file` (compared case-insensitively, as writeRecord's cleanup does). A leftover file at a fresh
       name (S28's orphans, a failed unlink) is replaced, as an import and Save edits replace it today.
    4. Write `withRecordFlags(record, liveStudy.flags)` with `saveLabelRecord`.
    5. Apply writeRecord's deleted-meanwhile cleanup (`:381-391`).

    A thrown save gives `failed` with the fixed reason `its annotation file could not be written`, never the error's
    own message (it can carry a path, `main.js:383-386`); Task 6's `recordWarning` and the batch clause carry it. It never touches the study: the caller sets the study's
    `labelFile` to `file` only after `written`.
  - `editorHoldsEdits(state, studyId) -> boolean`: `hasStashedEditor(studyId) || (state.editing && state.openId ===
    studyId)`.
  - `saveLevelEdits` waits while `saving` is `'review'`, `'flags'` or `'rewrite'` (`:412`).

- [ ] **Step 1: Write the failing tests**

```js
test('replaceLabelRecord writes over the file it read, with the study's flags, and keeps the date it was given', async () => {
  // bridge: readLabelRecord -> { status: 'ok', record: { saved_at: 'T0', …} }; record to write has saved_at 'T0'
  // -> status 'written'; the saved object's flags equal the live study's flags; saved_at === 'T0'
});
test('replaceLabelRecord skips a file whose saved_at changed since it was read', async () => { /* -> skipped */ });
test('replaceLabelRecord creates a file only when none is there', async () => {
  // expect 'missing', studyLabelFile null, readLabelRecord -> missing -> written;
  // a study that already holds the name: study.labelFile 'x.label.json', file and studyLabelFile 'x.label.json',
  // expect 'missing', readLabelRecord -> ok -> skipped (the counterpart of the missing-then-written case below)
});
test('replaceLabelRecord replaces a leftover file at a fresh name no study holds', async () => {
  // studyLabelFile null, expect 'missing', readLabelRecord -> ok (an orphan) -> written;
  // the same with another live study naming that file -> skipped
});
test('replaceLabelRecord writes to the name a study already holds when that file is missing', async () => {
  // study.labelFile 'x.label.json', file 'x.label.json', studyLabelFile 'x.label.json', expect 'missing',
  // readLabelRecord -> missing -> written. A study added this session has no labelFile key: studyLabelFile null matches
});
test('a Save edits clicked during a rewrite waits for it instead of being dropped', async () => {
  // hold the bridge's saveLabelRecord for the rewrite; call saveLevelEdits meanwhile; release; both writes happen in order
});
test('labelWritesIdle does not wait for a bulk flag sync between films', async () => { /* … */ });
test('editorHoldsEdits: a stashed editor, or the open film in edit mode', async () => {
  // a stash exists only when an editor with unsaved changes goes away (level-editor.js:85-90), and
  // enterLevelEditor returns at once unless the film is open on the Analysis screen (:226, :248-249):
  // setState({ openId: id, screen: 'analysis' }); await enterLevelEditor(id); toggleLevelVisible('T1');
  // setState({ openId: null, editing: false, levelEditor: null }); assert hasStashedEditor(id); then forgetLevelEditor(id)
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/level-editor-wiring.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the three exports and the wait-list change.
- [ ] **Step 4: Run and see them pass.** Run: `node --test test/level-editor-wiring.test.js test/study-flags.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat: replaceLabelRecord under the write latch; editorHoldsEdits`.

---

### Task 6: The run core keeps hand work

**Files:**
- Modify: `renderer/screens/analysis.js` (`segmentStudy` `:289-533`, `imageInfo` `:739-783`, the handlers
  `:1124-1180`, `changeRegion`), `renderer/components/viewer.js` (`:1643-1646`), `renderer/level-editor.js`
  (the import lock on Edit and Save edits), `renderer/data/status.js` (`reviewBlockedReason`), `renderer/calibration.js`
  (`rememberCalibration` `:33`), `renderer/data/batch.js` (`rerunToastText`)
- Create: `test/hand-work-run.test.js`
- Test: `test/ensure-film.test.js`, `test/failure-run.test.js` (both must still pass unchanged), `test/status.test.js`
  (`reviewBlockedReason` with `importing: true` returns `'Wait for the import to finish.'`; a demo still returns
  `REVIEW_DEMO`), `test/calibration-review.test.js` (gains the import-lock case for `rememberCalibration`, below),
  `test/batch.test.js` (gains the `rerunToastText` test; every existing test passes unchanged)

**Interfaces:**
- Consumes: Tasks 1–5. `measure`, `readLabelRecord`, `predictionFacts` from `api.js` (new imports in analysis.js).
  `getPrediction` from viewer.js. `appVersion` from `renderer/data/label-record.js` and `rowName` from
  `renderer/data/levels.js` (existing).
- Produces:
  - `imageFacts(images) -> Promise<{ sha256, width, height, maskPixels, labels }>`. It is `imageInfo`'s pixel and
    hash block (`:760-777`), split out. `imageInfo` calls it, and its behaviour does not change.
  - `storedImageFacts(studyId) -> Promise<{ sha256, width, height, maskPixels, labels, geometry }>`. It reads the
    sidecar on disk with `loadPrediction`, decodes it with `loadStudyImages`, takes `imageFacts`, then closes the
    images. It never touches the image cache and never checks `predictionMatchesStudy`. It rejects when there is no
    sidecar. Task 10 uses it.
  - `segmentStudy` outcomes. Successes add fields only when they apply, so `{ ok: true }` stays exactly that for a
    film with no file and no mark:
    - `{ ok: true, kept?: n, review?: 'kept'|'lost', moved?: string[], recordWarning?: string, warning? }`.
      `kept` is `shown.length`: the hand levels the film shows, hidden ones included. A hand level outside the film's
      region is not counted. `recordWarning` is the bare reason (`it changed during the run`), never a sentence.
    - `{ skipped: true, unsaved: true }`
    - `{ skipped: true, reason: 'its annotation file is damaged' | 'its hand levels fall outside the new image' |
      'wait for the import to finish' }`
  - `rerunToastText({ kept = 0, review, moved = [], recordWarning }) -> string|null` in `renderer/data/batch.js`
    (Task 7 adds the batch texts beside it). `data/batch.js` may import `rowName` from `levels.js`, which imports
    neither `batch.js` nor `status.js`; it must never import `data/status.js` (`status.js` imports `isQueued` from it,
    and the import would form a cycle). The text (P12, HW22):
    - null when `kept === 0` and `review` is undefined and there is no `recordWarning`. Otherwise it builds
      `Re-ran segmentation.` then:
    - with `kept > 0`: ` Your ${kept} hand-edited ${level was|levels were} kept` followed by
      `; the film stays reviewed.` (review `kept`),
      `; ${names} moved, so the film is back in To Review.` (review `lost`), or `.` (not reviewed);
    - with `kept === 0`: ` The film stays reviewed.` (review `kept`),
      ` ${names} moved, so the film is back in To Review.` (review `lost`), or nothing (not reviewed: only the
      warning below follows);
    - and with a `recordWarning` (a bare reason), ` The annotation file was not updated: ${recordWarning}.` appended.
    - `names` is `moved.map(rowName).join(', ')`, as Task 3's line shows codes: `['FH1']` reads `Head 1`.

    It never starts with `Could not`.

**The new steps (design §4.5), at today's line numbers:**
0. Beside today's first checks (`:342`): when `getState().flagsBusy === 'import'`, return `{ skipped: true, reason:
   'wait for the import to finish' }`. Interactive: toast `Wait for the import to finish.` (P19).
1. After the view and region re-checks on `current` (`:379-391`), before `crypto.randomUUID()` (`:392`). These awaits
   sit before the `try` at `:396`, and `segmentStudy` must never reject, so every read here is caught:
   - If `current.labelFile`: `await labelWritesIdle()`, then `readLabelRecord(current.labelFile)`; a rejection reads
     as `damaged`.
     - `damaged`, or `ok` with `recordProblem(record)` non-null: return `{ skipped: true, reason: 'its annotation
       file is damaged' }`. Interactive: toast `Could not re-run: its annotation file is damaged.` No failure mark.
     - `missing`: no record.
   - Whether or not there is a file, the unsaved reads (Task 3): when `current.qc?.manual_edits?.landmarks`, or the
     record has a head hidden by hand (`withHeadOrigins` needs it),
     `oldModel = getPrediction(studyId)?.geometry ?? (await predictionFacts(studyId))?.geometry ?? null`; a rejection
     gives null.
   - After these awaits, re-read `current` from `getState()` and repeat every check that ran before them: the
     batch-started check (`:342`, with its toast), `deletingStudies` (`:370`), the view and region checks
     (`:379-391`), and `revision` and `addedAt` in today's forms (`:349`, `:361`). A region or view changed by hand
     meanwhile bumps only `runsByStudy`, never `runRevision`, so only the re-read catches it.
2. Synchronously, right before `setState({ running: studyId, … })`: if `hasUnsavedEdits({ held:
   editorHoldsEdits(getState(), studyId), study: live, oldModel, record })`, return `{ skipped: true, unsaved: true }`.
   Interactive: toast `Save or discard this film's edits before re-running.`
3. Predict and Cancel stay as they are.
4. After `stillHere` (`:429-434`) and `response.calibration` (`:438`), before the sidecar write (`:446`):
   - `carrier = { ...stillHere, geometry: response.geometry, predictionId: requestId, qc: response.qc ?? null }`
     (trap 1); `region = studyRegion(carrier)`; `hand = record ? withHeadOrigins(handLevels(record), record, oldModel) :
     {}`;
     `shown = handShown({ hand, region, carrier })`.
   - Frame guard, when `shown` is non-empty: `frameFits({ hand, recorded: { width: record.image.width_px, height:
     record.image.height_px }, image: images })`. When it fails: dispose the images, clear `running`, and return
     `{ skipped: true, reason: 'its hand levels fall outside the new image' }`. Nothing is written. Interactive:
     toast `Could not re-run: its hand levels fall outside the new image.`
   - `shown` empty: the fast path (HW16). `geometry`, `measurements` and `qc` are the response's, and there is no
     measuring call.
   - Otherwise:
     - `{ levels, model, hand } = mergeLevels({ base: response.geometry, region, hand, previous: stillHere.geometry })`.
       From here on `hand` is the returned one (its heads may have changed slot, P23). Recompute `shown =
       handShown({ hand, region, carrier })` with it for `exclude`, `kept` and `manual_edits.femoral`; the earlier
       `shown` served only the frame guard and the fast-path test, which do not depend on head numbers.
     - `projected = projectMerged({ levels, model, region, carrier, base: response.geometry, hand })`.
     - `result = await measure(measureRequest(projected, finalCalibration))`, where `finalCalibration` =
       `preferReviewedCalibration(response.calibration, calibrationForStudy(stillHere))`. Re-check the revision
       (today's form, `:420-423`), then `addedAt` in the `stillHere` form (`:429-434`). On an `addedAt` failure,
       dispose the images and clear `running` and `runStage`: this run owns them.
     - `geometry = measuredGeometry(projected.region, result)`; `measurements = result.measurements`.
     - `qc = { ...response.qc, ...(result.qc?.coverage ? { coverage } : {}), manual_edits: { landmarks: true, femoral:
       shown.includes('FH1') || shown.includes('FH2') } }`.
     - A rejected measure throws into today's catch (`:529-532`): the film reads Failed and keeps its old result,
       because nothing has been written yet.
   - Review:
     - `live` = the study read from `getState()` with no await before the write.
     - `wasReviewed = isReviewed(live)`.
     - `moved = reviewMoves({ before: live.geometry, after: geometry, beforeRegion: studyRegion(live), afterRegion:
       region, exclude: shown, handHeads: the circles of the shown hand heads })`.
     - `keep = wasReviewed && moved.length === 0`.
     - When `wasReviewed && !keep`: `qc = withReviewMoved(qc, 'rerun', moved)`.
   - Image facts, when a rewrite will follow (`record` read `ok`): `facts = await imageFacts(images)`, before the
     images are cached or disposed (trap 9). Re-check the revision, then `addedAt` in the `stillHere` form, as after
     the measure (an `addedAt` failure disposes the images and clears `running` and `runStage`).
5. `savePrediction(studyId, response)` (raw) and the cache and dispose stay as they are.
   `recordPrediction(studyId, response, geometry)`: the third argument is the merged geometry.
6. The commit `setState` (`:504-516`) writes `geometry`, `measurements`, `qc` and
   `reviewedAt: keep ? s.reviewedAt : null`.
   - It keeps `running` set when a rewrite follows, with `runStage.message: 'Updating the annotation file'`.
     Otherwise it clears `running` as today.
   - `anteriorSide`, `predictionId`, `calibration`, `thumbnail` and `processingError` are written as today.
7. `forgetLevelEditor` and `forgetFilmWindow` stay as they are.
8. Rewrite: `replaceLabelRecord({ studyId, addedAt, file: current.labelFile, studyLabelFile: current.labelFile,
   expect: 'present', savedAt: record.saved_at ?? null, record: mergedRecord({ levels, model, region, comment:
   record.comment, study: live after commit, image: { file: fileName, ...facts }, modelInfo: { name:
   qc.models?.vertebrae ?? 'none', version: qc.model_versions?.vertebrae ?? 'unknown' }, appVersion:
   record.app_version ?? appVersion(), savedAt: record.saved_at ?? <the run's time as an ISO string>, mask: { pixels:
   facts.maskPixels, width, height, labels: facts.labels } }) })`.
   - `appVersion()` is the existing helper, imported from `renderer/data/label-record.js` (`:33`; `toLabelRecord`
     defaults to it).
   - On the fast path `levels`/`model` come from `mergeLevels` too, so the file still describes the new model.
   - A result that is not `written` sets `recordWarning` to its bare reason.
   - Any qc `review_moved` the film carried is gone unless this run set a new one: `qc` is the response's (HW11, "the
     next run clears it").
9. Clear `running` and `runStage` (only if this run still owns them). Then return. Interactive: show
   `rerunToastText(outcome)` when it is non-null (P12).

The toolbar Re-run (`viewer.js:1643`) is also disabled when `hasStashedEditor(study.id)`, with the title
`Save or discard this film's edits before re-running` (P11).

**The import lock (P19).** While `flagsBusy === 'import'`, these refuse, each disabled where it is a control, titled
or toasted with `flagsRefusal`'s sentence `Wait for the import to finish.` (`renderer/study-flags.js:27-34`):
- the toolbar Re-run (`viewer.js:1643`) and the run handler (`analysis.js:1146`);
- the run card's buttons, which share that handler;
- RUN WITH MARKS (`analysis.js:1128`);
- Edit (`enterLevelEditor`, `level-editor.js:223`) and Save edits (`saveLevelEdits`);
- Mark reviewed (`toggleReviewed`, `analysis.js:1169`). `reviewBlockedReason({ study, running, pending, importing =
  false })` (`status.js:157`) gains the flag: after the demo check it returns `REVIEW_IMPORTING = 'Wait for the
  import to finish.'`. Both callers (`analysis.js:1174`, `:1392`) pass `importing: live.flagsBusy === 'import'`;
- the region and orientation selects (`changeRegion`, beside `regionLock`, `analysis.js:111-118`);
- `rememberCalibration` (`renderer/calibration.js:33`), the one way a study's calibration is written: while
  `flagsBusy === 'import'` it changes nothing (neither `byPath` nor a study) and toasts the sentence. That covers the
  Calibration screen's Apply reference, Clear scale and Process folder (`screens/calibration.js:76`, `:81`,
  `components/folder-calibration.js:28`). Without it, a scale applied from an open film during the import would be
  overwritten by the bundle's reference (HW14), or a reviewed film dropped after its annotation file was written.
  Test (`test/calibration-review.test.js`): with `flagsBusy: 'import'`,
  `rememberCalibration` leaves `studies` the same reference and sets the toast.

Opening a film and reading it stay allowed.

- [ ] **Step 1: Write the failing tests** in `test/hand-work-run.test.js`. Copy the harness from `test/ensure-film.test.js:229-255`: fake `createImageBitmap` sized 400×600, `document`, `ImageData`, `setFilePayload`, `t.mock.timers`, `withBridge`. Add bridge keys `readLabelRecord`, `predictionFacts`, `measure`, `saveLabelRecord`, `loadLabelRecord`, `loadPrediction`. Use ids SP-9150 and up. The `rerunToastText` test goes in `test/batch.test.js`.

```js
test('a run over a film with no annotation file gives today\'s patch and keeps a mark the run does not move', async t => {
  // reviewed study whose geometry equals the response's -> outcome { ok: true, review: 'kept' }; reviewedAt kept;
  // bridge.measure never called; readLabelRecord never called (no labelFile)
});
test('a run over a hand file keeps the hand level, measures once, stores the raw response and keeps the file date', async t => {
  // record: L4 edited at hand corners, saved_at 'T0', app_version 'v1.2.0'
  // expect: measure called once; its request vertebrae.L4 equals the hand corners
  //         savePrediction received response.geometry.vertebrae.L4 (the model's) unchanged
  //         store geometry vertebrae.L4 equals the hand corners; qc.models kept; qc.manual_edits.landmarks true
  //         saved record: saved_at 'T0', app_version 'v1.2.0', levels.L4.state 'edited', levels.L3.state 'segmented'
  //         outcome.kept === 1
});
test('a failed measure leaves the old result and writes no sidecar', async t => {
  // measure rejects 'backend gone' -> outcome { ok: false, reason: 'backend gone' }; savePrediction not called;
  // geometry unchanged; processingError 'backend gone'; saveLabelRecord not called
});
test('a damaged annotation file stops the run before predict, with no failure mark', async t => {
  // readLabelRecord -> { status: 'damaged' } -> deepEqual { skipped: true, reason: 'its annotation file is damaged' };
  // predict not called; processingError stays null; running null
});
test('a missing annotation file runs as a plain run and creates none', async t => { /* saveLabelRecord not called */ });
test('a film with a stashed editor is skipped as unsaved before running is set', async t => {
  // make a stash: setState({ openId: id, screen: 'analysis' }); await enterLevelEditor(id); toggleLevelVisible('T1');
  // setState({ openId: null, editing: false, levelEditor: null }); assert hasStashedEditor(id)
  // -> deepEqual { skipped: true, unsaved: true }; predict not called; a store.subscribe recorder never saw running === id
  // forgetLevelEditor(id) afterwards
});
test('an edit committed after the last save counts as unsaved', async t => { /* qc.manual_edits.landmarks, hasCommittedEdits case */ });
test('a discarded, never-saved film with no annotation file runs', async t => {
  // no labelFile; qc.manual_edits.landmarks true; study geometry equals the sidecar's (predictionFacts) -> { ok: true }
});
test('a renumbered hidden head does not take the blame for a moved model head', async t => {
  // reviewed film; record FH1 hidden (annotator), FH2 segmented [305,500,40]; response [[300,500,40],[99,499,40]]
  // -> the hidden head moves to FH2, the visible model head to FH1; outcome.moved and qc.review_moved.codes deepEqual
  //    ['FH1']; reviewMovedText(qc) === 'Re-run moved Head 1 since the review — check it'
});
test('a cervical re-run keeps an unmoved mark', async t => {
  // reviewed cervical study (C2..C7, C7 with no centroid) and the same response geometry -> review 'kept'
});
test('a run clears an old review_moved line', async t => {
  // unreviewed study with qc.review_moved { by: 'rerun', codes: ['L3'] }; any response -> store qc has no review_moved
});
test('kept counts only the hand levels the film shows', async t => {
  // lumbar record: L4 edited plus C2..C7 not_visible/annotator (a toggled cervical group) -> outcome.kept === 1
});
test('an identical re-run of a hidden head beside a placed one changes nothing', async t => {
  // SP-9575's layout: record FH1 not_visible (annotator), FH2 manual [150,400,20]; old stored result and response
  // femoral_circles [[140,400,20]] -> the rewritten record has FH1 not_visible and FH2 manual; the study shows one head
  // at [150,400]; reviewedAt kept
});
test('after a swapped re-run the editor reads both heads as segmented', async t => {
  // study and record with both heads untouched, plus a hand L4; response lists the two circles in the other order
  // -> after the run, setState({ openId: id, screen: 'analysis' }); await enterLevelEditor(id); both FH levels
  //    derive 'segmented' (levelState against the snapshot the run stored); then forgetLevelEditor(id)
});
test('a run asked for during an import is refused', async t => {
  // flagsBusy 'import' -> { skipped: true, reason: 'wait for the import to finish' }; predict not called
});
test('a read that rejects never makes segmentStudy reject', async t => {
  // readLabelRecord rejects -> { skipped: true, reason: 'its annotation file is damaged' };
  // predictionFacts rejects with manual_edits.landmarks -> the run goes on with oldModel null
});
test('a moved untouched level unreviews the film with the run reason', async t => {
  // reviewed; response L3 shifted 5 px -> reviewedAt null; qc.review_moved deepEqual { by: 'rerun', codes: ['L3'] };
  // outcome.review 'lost', outcome.moved ['L3']
});
test('hand points outside the new image refuse the run before anything is written', async t => {
  // record image width_px 401 -> { skipped: true, reason: 'its hand levels fall outside the new image' };
  // savePrediction and saveLabelRecord not called; geometry unchanged; running null
});
test('the rewrite is skipped with a warning when the file changed during the run', async t => {
  // second readLabelRecord gives saved_at 'T1' -> outcome.recordWarning === 'it changed during the run';
  // store still has the merged geometry
});
test('the interactive run says what happened', async t => {
  // getState().toast === 'Re-ran segmentation. Your 1 hand-edited level was kept; the film stays reviewed.'
});
test('storedImageFacts reads the sidecar on disk, leaves the image cache alone and closes what it decoded', async t => {
  // loadPrediction gives a sidecar (image_png, mask_png, labels, geometry) -> the result has imageFacts' sha256, width,
  // height, maskPixels and labels plus the sidecar's geometry; every bitmap it decoded is closed; the image cache holds
  // what it held before (an entry cached for another film keeps its bitmaps open), or nothing
});
test('storedImageFacts rejects when there is no sidecar', async t => { /* loadPrediction -> null -> it rejects */ });
test('storedImageFacts does not refuse a sidecar that is not the study\'s own', async t => {
  // sidecar prediction_id 'p-other', study predictionId 'p1' -> it resolves, with the sidecar's geometry
});
// test/batch.test.js (append)
test('rerunToastText', () => {
  assert.equal(rerunToastText({ kept: 2, review: 'kept' }), 'Re-ran segmentation. Your 2 hand-edited levels were kept; the film stays reviewed.');
  assert.equal(rerunToastText({ kept: 1, review: 'lost', moved: ['L3'] }), 'Re-ran segmentation. Your 1 hand-edited level was kept; L3 moved, so the film is back in To Review.');
  assert.equal(rerunToastText({ kept: 0, review: 'lost', moved: ['L3', 'L4'] }), 'Re-ran segmentation. L3, L4 moved, so the film is back in To Review.');
  assert.equal(rerunToastText({ kept: 0, review: 'lost', moved: ['FH1'] }), 'Re-ran segmentation. Head 1 moved, so the film is back in To Review.');
  assert.equal(rerunToastText({ kept: 0 }), null);
  assert.equal(rerunToastText({ kept: 1, recordWarning: 'it changed during the run' }),
    'Re-ran segmentation. Your 1 hand-edited level was kept. The annotation file was not updated: it changed during the run.');
  assert.equal(rerunToastText({ recordWarning: 'it changed during the run' }),
    'Re-ran segmentation. The annotation file was not updated: it changed during the run.');
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/hand-work-run.test.js test/batch.test.js`. Expected: FAIL (in `batch.test.js`, the new test only).
- [ ] **Step 3: Implement** the steps above, `imageFacts`, `storedImageFacts`, `rerunToastText` and the viewer guard.
- [ ] **Step 4: Run the run-core suites.** Run: `node --test test/hand-work-run.test.js test/ensure-film.test.js test/failure-run.test.js test/analysis.test.js test/level-editor-wiring.test.js test/status.test.js test/calibration-review.test.js test/batch.test.js`. Expected: PASS, with `ensure-film.test.js:244`'s `{ ok: true }` unchanged and every old `batch.test.js` pin included.
- [ ] **Step 5: Commit** the files listed above by path (`git add` each, then `git commit -- <paths>`), with the message `feat: re-runs keep hand work, keep an unmoved review mark and rewrite the annotation file`.

---

### Task 7: The batch — Re-segment mode and the run texts

**Files:**
- Modify: `renderer/data/batch.js`, `renderer/batch.js`
- Test: `test/batch.test.js` (every existing test must pass unchanged)

**Interfaces:**
- Consumes: Task 6's outcomes. `rerunToastText` is Task 6's, already in `renderer/data/batch.js`; this task leaves it
  as it is.
- Produces (`renderer/data/batch.js`):
  - `COUNTING_TEXT = 'Counting hand-edited films…'`
  - `planResegment({ visible, selected, running }) -> { ids, label, title, enabled }`
  - `newResegmentBatch(ids) -> { ...newBatch(ids), mode: 'resegment' }`
  - `advance(batch, outcome)` also folds the new fields, each added to the batch lazily, only when it first occurs:
    - `unsaved` (a list of `{ id, name }`) and `notRun` (a list of `{ id, name, reason }`), each also counted in
      `skipped`;
    - `recordWarnings` (a list of `{ id, name, reason }`);
    - `reviewKept` and `reviewLost` (counts).
  - `batchMessage(batch)` (Segment mode) appends, only when present:
    - ` · N skipped with unsaved edits: a, b`
    - ` · N not run: a (reason)`
    - ` · N annotation file(s) not updated: a (reason)`

    The `skipped (deleted, or segmented meanwhile)` clause counts `skipped − cancelled − unsaved − notRun`.
  - `resegmentMessage(batch) -> string`
  - `resegmentPromptText({ total, handFilms, unsaved, damaged }) -> string`
  - `createBatchDriver(...).startBatch(ids, { mode = 'segment' } = {})`. In `'resegment'` mode it starts from
    `newResegmentBatch`, drops only the `study.measurements != null` skip (the deleted and reused-id skip stays), and
    closes with `resegmentMessage`.
- Produces (`renderer/batch.js`): `startResegment(ids)`, which is `driver.startBatch(ids, { mode: 'resegment' })`.

**Texts (pinned by this plan).** The lists with reasons (`notRun`, `recordWarnings`) use today's `names()`
(`batch.js:98-101`: `name (reason)`, five, then `, …`). The unsaved list has no reasons, so it uses a new
`plainNames(list)`: the same cap and ellipsis, names only.
- `planResegment`:
  - ids are the ticked (`selectedVisible`), visible, real rows with `inferenceView(view)` and no `regionRunReason`.
    There is no all-visible fallback.
  - label: `Re-segment ${ids.length} selected`; with nothing ticked, `Re-segment selected`, disabled, titled
    `Tick the studies to re-segment`.
  - running: disabled, titled `WAIT_FOR_RUN`.
  - excluded unsupported views: titled `${n} unsupported ${view|views} excluded — choose a lateral view`. This title
    does not disable the button.
- `resegmentMessage`:
  - It opens with `Re-segmented ${ok} of ${total} ${film|films}${stopped ? ', then stopped' : ''}.`, where
    `ok = done − failed − skipped`.
  - Then, in this order and each only when nonzero:
    - ` · ${k} kept ${its|their} review mark`
    - ` · ${l} back in To Review`
    - ` · ${u} skipped with unsaved edits: names`
    - ` · ${n} not re-run: name (reason)`
    - today's failed, warnings and cancelled clauses
    - ` · ${n} skipped (deleted meanwhile)`
    - the record-warnings clause
- `resegmentPromptText`, as one line:
  - `Re-segment ${total} ${film|films} with the current models?`
  - then, when `handFilms > 0`, ` Your hand-edited levels on ${h} ${film|films} are kept.`
  - then ` Films stay reviewed unless the model moves a level you didn't edit.`
  - then, when `unsaved > 0`, ` ${u} ${film|films} with unsaved edits will be skipped.`
  - then, when `damaged > 0`, ` ${d} ${film's|films'} annotation ${file is|files are} damaged and will be skipped.`
- No batch text names a level code. One that ever does shows it through `rowName`, as Task 6's `rerunToastText` does.

- [ ] **Step 1: Write the failing tests** (append to `test/batch.test.js`)

```js
// batch.test.js has film, segmented and demo (:9-17); add beside them:
// const seg = id => segmented(id); const unseg = id => film(id); const ap = id => film(id, { view: 'AP' });
test('planResegment offers every ticked visible real film, segmented ones included', () => {
  const visible = [seg('SP-1'), unseg('SP-2'), demo('SP-3'), ap('SP-4')];
  assert.deepEqual(planResegment({ visible, selected: ['SP-1', 'SP-2', 'SP-3', 'SP-4'], running: null }),
    { ids: ['SP-1', 'SP-2'], label: 'Re-segment 2 selected', title: '1 unsupported view excluded — choose a lateral view', enabled: true });
});
test('planResegment with nothing ticked is disabled and says to tick', () => {
  assert.deepEqual(planResegment({ visible: [seg('SP-1')], selected: [], running: null }),
    { ids: [], label: 'Re-segment selected', title: 'Tick the studies to re-segment', enabled: false });
});
test('a re-segment batch is today\'s batch plus its mode', () => {
  assert.deepEqual(newResegmentBatch(['SP-1']), { ids: ['SP-1'], done: 0, failed: [], warnings: [], skipped: 0, stopping: false, mode: 'resegment' });
});
test('the re-segment driver runs already-segmented films and still skips a deleted one', async () => { /* harness from :199-226 */ });
test('the re-segment driver folds unsaved turns and names them', async () => {
  // segment resolves { skipped: true, unsaved: true } for SP-2; others { ok: true, review: 'kept' } / { ok: true, review: 'lost', moved: ['L3'] }
  // toast === 'Re-segmented 2 of 3 films. · 1 kept its review mark · 1 back in To Review · 1 skipped with unsaved edits: SP-2'
});
test('Stop ends a re-segment batch after the film in flight', async () => { /* ', then stopped' */ });
test('batchMessage names unsaved and not-run films only when present', () => {
  // a Segment batch with notRun [{ name: 'a.dcm', reason: 'its annotation file is damaged' }]
  // -> 'Segmented 0 of 1 film. · 1 not run: a.dcm (its annotation file is damaged)'
});
test('resegmentPromptText', () => {
  assert.equal(resegmentPromptText({ total: 40, handFilms: 15, unsaved: 2, damaged: 0 }),
    'Re-segment 40 films with the current models? Your hand-edited levels on 15 films are kept. Films stay reviewed unless the model moves a level you didn\'t edit. 2 films with unsaved edits will be skipped.');
  assert.equal(resegmentPromptText({ total: 1, handFilms: 0, unsaved: 0, damaged: 1 }),
    'Re-segment 1 film with the current models? Films stay reviewed unless the model moves a level you didn\'t edit. 1 film\'s annotation file is damaged and will be skipped.');
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/batch.test.js`. Expected: FAIL (the new tests only).
- [ ] **Step 3: Implement.** `data/batch.js` must not import `data/status.js`: `status.js` imports `isQueued` from it, and the import would form a cycle.
- [ ] **Step 4: Run and see them pass.** Run: `node --test test/batch.test.js test/find.test.js test/status.test.js`. Expected: PASS, every old pin included.
- [ ] **Step 5: Commit** with the message `feat: Re-segment batch mode, its planner and texts; run outcomes folded into batches`.

---

### Task 8: The Re-segment button and confirm on the Find tab

**Files:**
- Modify: `renderer/screens/studies.js`, `styles/screens/studies.css` (only if the prompt needs a wrap rule)

**Interfaces:**
- Consumes: Task 7's `planResegment`, `resegmentPromptText` and `COUNTING_TEXT`; `startResegment` from
  `renderer/batch.js`; Task 4's `readLabelRecord` and `predictionFacts`; Task 3's `hasUnsavedEdits`; Task 2's
  `recordProblem`, `handLevels` and `handShown`; Task 5's `editorHoldsEdits`; viewer.js's `getPrediction`;
  `studyRegion` from `renderer/data/cervical.js` (a new import in studies.js, which imports only `regionKey` and
  `regionLabel` from it today).
- Produces: module state `confirmingResegment = null | { ids, phase: 'counting' | 'ready', counts?, token }` and
  `[data-find-key]` keys:
  - `resegment`: the button. It sits inside `div.param-export-group`, after the Segment button and before its note,
    so smoke section 21's bar-key list keeps passing.
  - `resegment-prompt`, `resegment-confirm` and `resegment-cancel`.

**Behaviour (design §3, §4.7):**
- Click: `confirmingResegment = { ids: plan.ids, phase: 'counting', token: ++resegmentToken }`, then refresh.
- For each id, the count reads, with the same reads the run core makes (a rejected read is `damaged` or null, so
  the prompt can never stay on `COUNTING_TEXT`):
  - damaged: the `labelFile` read is damaged, or `recordProblem` is non-null;
  - unsaved (not damaged): `hasUnsavedEdits` with the unsaved reads (Task 3), exactly as the batch will apply it;
  - hand films: the read is `ok` and `handShown` (with the film's own region and the film as carrier) is non-empty.

  When the count ends, a token or a state that no longer matches is thrown away.
- Phase `counting` shows `COUNTING_TEXT` and Cancel. Phase `ready` shows `resegmentPromptText(counts)`,
  `Re-segment` and Cancel.
- `Re-segment` re-checks, at the click, `live.running || live.batch || importing || live.flagsBusy ||
  live.deletingStudies` and
  refuses silently when any holds; otherwise it calls `startResegment(ids)`. It does not use `barBlocked`: a session
  with persistence off may re-segment, as it may segment.
- The confirm state is reset everywhere `confirmingRegion` is reset (the readers listed them: `:652`, `:834`,
  `:939`, `:950`, `:968`, `:973`, `:1120`, `:1144`, `:1549`, the Escape and Cancel, and `update()`'s withdrawal at
  `:1791`). It is withdrawn when the ticked visible set changes from `ids`, and closed with the bulk-flags panel.
- It goes in `update()`'s repaint key BEFORE `bulkFlags` (the key's tail positions are rewritten in place at
  `:1922`, `:1929`).
- The focus fallback map (`:1902`) gains `resegment: 'stop'`, and `stop` falls back to `segment`.

- [ ] **Step 1: Implement** the button, the prompt and the counting.
- [ ] **Step 2: Run the unit suite.** Run: `node --test test/*.test.js`. Expected: PASS. `test/studies.test.js` imports studies.js under node, so nothing new may touch `document` at import time.
- [ ] **Step 3: Check by hand, on a scratch profile with synthetic films.** This check is DOM-only; Task 11's smoke pins it.
  1. Tick 2 segmented films and 1 unsegmented film. Expect the button to read `Re-segment 3 selected`.
  2. Click it. The prompt reads `COUNTING_TEXT`, then the counts line.
  3. Cancel restores the bar.
  4. Unticking a film while the prompt is up withdraws it.
- [ ] **Step 4: Commit** with the message `feat: Re-segment N selected on the Find tab, with a counting confirm`.

---

### Task 9: The import planner merges matched films

**Files:**
- Modify: `renderer/data/hand-merge.js` (`combineHand`, `mergeComment`), `renderer/data/bundle.js`
- Test: `test/hand-merge.test.js`, `test/bundle.test.js` (update the tests listed below; the rest must pass unchanged)

`renderer/screens/studies.js` is not touched here. It keeps today's calls (`planImport` with `editing`, `plan.update`,
`importMessage`'s `updated`, `readLocalRecords`' old shape) until Task 10 rewires them, so the in-app import is
knowingly broken between this commit and Task 10's, and no smoke runs in between. The reviewer does not count those
stale callers as Missing.

**Interfaces:**
- Consumes: Tasks 1–4 (`entry.model`, the `prediction-facts` shape, `hasModelResult`).
- Produces:
  - `combineHand({ local, bundle, choice, localSavedAt, bundleSavedAt, basePool = [], localStudy = null, bundleStudy =
    null }) -> { hand, from, conflicts }`. `basePool` is the base's `femoral_circles`; `localStudy` and `bundleStudy`
    are the two sides' study geometries (P13 finds a hidden head's femur with them). Their `[x, y, r]` slots are read
    as `{ center: [x, y], radius: r }` before any `matchHeads` call (the elimination's study circles too).
    - `hand` is shaped like `handLevels`; `from` is `{ [code]: 'local' | 'bundle' }`; `conflicts` is the codes that
      were settled by the choice.
    - Non-head codes: a code that is hand work on one side takes that side's level. On both sides, a code whose
      visibility or geometry differs (`sameGeometry` with 1e-6) is a conflict. `choice` settles it: `'library'` takes
      local (P21), `'bundle'` the bundle's, and `'newer'` the side with the later parseable `saved_at`, local on a tie (P15).
    - Heads pair per P13.
  - `mergeComment({ local, bundle, localSavedAt, bundleSavedAt }) -> string|null`. The bundle's when the local one is
    null or blank; else the newer (P15).
  - `DEFAULT_IMPORT_OPTIONS = { levels: true, marks: true, comments: true, flags: true, models: false, conflict: 'newer' }`
  - `planImport({ bundle, studies, localHashes, localRecords, localFacts, unsaved = new Set(), options =
    DEFAULT_IMPORT_OPTIONS }) -> { add, merge, flag, skip, actions, conflicts, bundleLevelsRefused }`. It takes no
    `now` and no `editing`. `bundleLevelsRefused` is a list of `{ fileName, reason }` over every matched film whose
    bundle levels were refused (step 3), whatever it ended as (merge, flags only or already in the library), so HW25's
    "it is named" holds. `nothingToImportMessage` (`bundle.js:428`) appends the same clause. (The merge item's own
    `bundleLevelsRefused` field is a different thing: a reason string.)
    - `localRecords` is `{ [id]: { status: 'ok', record } | { status: 'missing' } | { status: 'damaged' } }`.
    - `localFacts` is `{ [id]: prediction-facts | null }`, read for every matched local film with `hasModelResult`
      or `qc.manual_edits.landmarks` (a result from before v1.0.10 has no `predictionId` but has a sidecar, keyed by
      the study id). A film with no entry is treated as null.
    - `unsaved` is a Set of ids; an absent one reads as empty.
    - `conflicts` is the total number of conflicting codes.
    - `update` is gone: a film the library holds is never replaced whole.
  - A `merge` item, everything Task 10 needs:
    ```
    { id, addedAt, fileName, entry, planned /* the local study object the plan read */,
      labelFile /* file to write, or null */, studyLabelFile, writeRecord, expect: 'present'|'missing', expectedSavedAt,
      base: 'local'|'bundle'|'none', region, carrier, levels, model,
      projected /* geometry to measure, or null */, fast /* { geometry, measurements, qc } or null */,
      qcBase, femoralHand, calibration, studyPatch /* per base, step 2 */,
      reviewedAt, markLost, reviewMoved /* { by: 'rerun'|'import', codes } | null */, comment, flags,
      recordSavedAt, recordAppVersion, modelInfo, recordImage /* P10: base 'none' with writeRecord, else null */,
      bundleLevelsRefused /* null | 'outside the image' | 'its annotation file is damaged' */, conflicts }
    ```
  - `importPromptText(plan, dir)`, `applyImport(studies, plan, placedIds, merged)` (`merged` is a Map from id to the
    study patch Task 10 built). `applyImport` gates adds by `placedIds` and merges by `merged` only: a merge item in
    `merged` is applied whether or not it had an action (most local-base merges have none); one not in it is not
    applied. And `importMessage({ added, merged, flagged = 0, unreviewed = 0, conflicts = 0, choice = 'newer',
    notMerged = [], bundleLevelsRefused = [], recordsFailed = 0, skipped = [], withoutFilm = [], stoppedAt = null })`.
    `notMerged` and `bundleLevelsRefused` entries are both `{ fileName, reason }` (Task 10's failures also carry `id`,
    which the message ignores).

**What `decide` does with a matched local film** (design §4.8, HW10, HW13–HW15, HW23, P16–P18, P22–P23):
1. Skips, named (P9, P14, P22):
   - `being edited` when `unsaved.has(id)`;
   - `annotation file damaged` when the local record is `damaged` or `recordProblem(localRecord)` is non-null;
   - a malformed entry and a losing duplicate (S18) behave as today.

   A bundle record with a problem does not skip the film: it brings no levels (`bundleLevelsRefused: 'its annotation
   file is damaged'`, P22), and its comment, mark and flags still follow their options.
2. Base (HW13, P16):
   - `'bundle'` when `options.models && entry.model`;
   - else `'local'` when `hasModelResult(local)` and `localFacts[id]?.geometry` is there;
   - else `'bundle'` when `entry.model`;
   - else, when `hasModelResult(local)` (its sidecar unreadable) and either side has a hand level the film would show,
     skip it as `its saved segmentation is missing`;
   - else `'none'`.

   Per base:

   | Base | `base` given to `mergeLevels` | carrier | region | `qcBase` | `studyPatch` (P18) |
   |---|---|---|---|---|---|
   | `'local'` | `localFacts[id].geometry` (the sidecar, never `local.geometry`) | `local` | `studyRegion(local)` | `local.qc` | `{}` |
   | `'bundle'` | `entry.model.geometry` | `{ ...local, geometry: entry.model.geometry, predictionId: entry.model.predictionId, qc: entry.model.qc, region: entry.study.region, view, anteriorSide: entry.study.anteriorSide }` | `studyRegion(carrier)` | `entry.model.qc` | `{ predictionId: entry.model.predictionId, region: entry.study.region, anteriorSide: entry.study.anteriorSide, thumbnail: entry.study.thumbnail, processingError: null, processingErrorAt: null }`, plus `view: entry.study.view` when the bundle names it |
   | `'none'` | null | `{ ...local, predictionId: null, qc: qcBase, geometry: isHandPlaced(local) ? local.geometry : null }`, so it reads as placed by hand and carries no stale image keys | `requestedRegion(local)` when it is not `'auto'`, else `projectionRegion({ region: 'auto', levels: hand }, carrier)` with the combined hand levels (step 3) | `local.qc` without `models` and `model_versions` | `{ processingError: null, processingErrorAt: null, predictionId: null }` when something is projected, else `{}` |

   Every base adds `calibration: entry.study.calibration` to `studyPatch` when step 5 places the bundle's reference.
   The `'none'` row makes the film read as placed by hand (`isHandPlaced`), shown from its decoded original.
3. Hand levels:
   - local: `withHeadOrigins(handLevels(localRecord), localRecord, localFacts[id]?.geometry ?? null)` (when the read is
     `ok`);
   - bundle: `withHeadOrigins(handLevels(entry.record), entry.record, entry.model?.geometry ?? null)` when
     `options.levels`, the bundle has a record and `recordProblem` is null, else `{}`.
   - The frame guard (HW25) runs only for a side with a hand level the film would show (`handShown` with the base's
     carrier and region), against the base image: `localFacts[id].width/height` for a local base,
     `entry.model.width/height` for a bundle base. With no base it always passes. Each side is checked against its own
     record's `image.width_px/height_px`.
   - A refused bundle side brings no levels (`bundleLevelsRefused: 'outside the image'`). A refused local side skips
     the film as `hand levels outside the image` (P3).
   - Then `combineHand` with `options.conflict`, the base's circles, `local.geometry` and `entry.study.geometry` (P13
     for heads).
4. `mergeLevels({ base, region, hand, previous })`, `handShown` and `projectMerged`, each with the `hand` that
   `mergeLevels` returns (re-keyed heads). `previous` (heads only, P23) is `entry.study.geometry` when at least one
   hand head was combined and all of them came from the bundle; `local.geometry` when at least one came from the local
   side; with no hand head, the study that goes with the base's stored result (`local.geometry` for `'local'` and
   `'none'`, `entry.study.geometry` for `'bundle'`).
   - When `handShown` is empty, there is no measure: `fast` is `{ geometry, measurements, qc }` of the local study for
     `'local'` and `'none'`, and of `entry.model` for `'bundle'`.
   - Otherwise `projected` is set.
5. Calibration (HW14): place the bundle's reference (`action.calibration = 'calibration.json'`) only when
   `entry.has.calibration` and the local calibration's status is neither `corrected` nor `cleared`. The merge item's
   `calibration` (what the measuring call uses) is `entry.study.calibration` then, else `local.calibration`.
6. Marks (HW10). Each side's test is `reviewMoves` against the merged geometry (`projected`, or `fast.geometry`), with
   `afterRegion: region`:
   - Each side's codes are taken from `from`, with head codes mapped through `mergeLevels`' `rekey`.
   - Local side, when `isReviewed(local)`: `before: local.geometry`, `beforeRegion: studyRegion(local)`, `exclude`:
     the codes shown from the local side, `handHeads`: the circles of the local side's shown hand heads.
   - Bundle side, when `options.marks && isReviewed(entry.study)`: `before: entry.study.geometry`, `beforeRegion:
     studyRegion(entry.study)`, `exclude` and `handHeads` from the bundle side.

   Then:
   - `reviewedAt` is the later surviving mark's date, else null.
   - When a tested mark failed and none survived: `markLost: true` and `reviewMoved = { by: 'import', codes }`, the
     union of the failed sides' codes.
   - When the film ends reviewed: `reviewMoved` is null, and the qc it ends with has no `review_moved` (HW11).
   - When it ends unreviewed with no mark lost: `reviewMoved` is `qcBase.review_moved ?? null` (for `'local'`, the line
     the film already carried).
7. Other item fields: `fileName` is the local study's; `femoralHand` is whether the returned `hand` shows a head
   (as Task 6's `manual_edits.femoral`); `modelInfo` is `{ name: qcBase?.models?.vertebrae ?? 'none', version:
   qcBase?.model_versions?.vertebrae ?? 'unknown' }`; `recordImage` (base `'none'` with `writeRecord`, P10) comes from
   the `image` block of the record whose hand levels were taken, the local one on a tie; failing that (no hand level
   taken: a comment-only bundle record, or `Hand-edited levels from the bundle` unticked), from the usable local
   record, then the usable bundle record. `writeRecord` guarantees one exists, and `recordProblem` guarantees its size
   and digest. It is mapped to what `toLabelRecord` takes: `{ file: image.file ?? local.fileName, sha256:
   image.sha256, width: image.width_px, height: image.height_px }`; `planned` is the local study object itself.
   The carrier's `view` for a bundle base is the bundle study's view when the bundle names one, else the local
   study's.
   Comment: `mergeComment` when `options.comments`, else the local comment. Flags: merged as today when
   `options.flags`, else the local flags.
8. Record (HW23, P17):
   - `writeRecord` is true when either side has a usable record (local `ok`, or a bundle record without a problem).
   - `studyLabelFile` is `local.labelFile ?? null`: what `replaceLabelRecord` expects the study to name.
   - `labelFile` (the file to write) is `local.labelFile` when it names one, else a fresh `labelFileName` (taken, as
     today) when `writeRecord`, else null.
   - `expect` is `'present'` when the local read is `ok`, else `'missing'`. `expectedSavedAt` is the local record's
     `saved_at ?? null` under `'present'`.
   - `recordSavedAt` and `recordAppVersion`: with no local record, the bundle record's, always. With both, the later
     record's when the bundle contributed (a hand level taken, its comment taken, its mark surviving, or a bundle
     base), else the local record's.
9. Classification:
   - The film is unchanged when all of these hold:
     - the merged geometry equals the local study's levels (`reviewMoves` with tolerance 1e-6 and no exclusions is
       empty, and the region is the same);
     - the local record already holds every combined hand level: other codes exactly, by code; heads as a set, each
       combined hand head matching one local record head of the same visibility and, when shown, the same circle
       within 1e-6, with the counts equal (a head's number may have changed);
     - the comment, `reviewedAt`, `reviewMoved` and flags all equal the local ones;
     - the base is not the bundle, or the local study already carries `entry.model.predictionId` (so a repeat import
       with "Model results from the bundle" ticked is a no-op too).

     An unchanged film is skipped as `already in the library` (HW15).
   - When only the flags differ, the film goes in `flag` (today's FL22 path: no files, no measure).
   - Otherwise it goes in `merge`.
   - A merge's action is written out whole: `{ kind: 'update', dir: entry.dir, id, prediction: base === 'bundle' ?
     'prediction.json' : null, deleteLocalPrediction: false, label: null, calibration: placesCalibration ?
     'calibration.json' : null }`, emitted only when `prediction` or `calibration` is non-null. `placement()` stays
     for adds only: it copies the bundle's sidecar whenever the entry has one, whatever the base. A missing `dir` or
     `id`, or another `kind`, stops every later action with `Invalid import action.` (`bundle-io.js:357-366`).

**The prompt (P8), exact:**
- `Import from ${lastSegment(dir)}: ` followed by the clauses below, each only when its count is nonzero, joined with
  ` · `:
  - `${m} to merge`, with ` (${c} ${conflict|conflicts})` when `c > 0`
  - `${f} flags only`
  - `${a} to add`
  - `${s} to skip`
- Then `.`. Then, when `a > 0`, ` The films stay in this folder, so keep it where it is.`

The released planner gave 384 / 94 for the owner's bundle. The new planner's counts come from Task 12 step 2
(P24); they can differ.

**The toast, exact:** `importMessage` keeps today's structure, with `updated N` renamed `merged N`. After the skipped
clause, it appends, each only when nonzero:
- ` · ${u} back in To Review`
- ` · ${c} ${conflict|conflicts} settled: kept ${newer → 'the newer level' | library → "this library's" | bundle → "the bundle's"}`
- ` · ${n} not merged: name (reason)` (five names, then `, …`)
- ` · ${n} without the bundle's levels: name (reason)`, the reason being `outside the image` or `its annotation file
  is damaged` (P22)

In both lists `name` is the entry's `fileName`. Then come today's without-film, records-failed and stopped-at clauses.

**Tests to update in `test/bundle.test.js`:** `:306-326`, `:333-362`, `:372-385`, `:424-453`, `:463-503`, `:504-514`,
`:516-543`, `:545-556` (S42 becomes damaged), `:558-569`, `:571-590`, `:592-621`, `:623-631`, `:633-665`, `:675-715`,
`:717-735`, `:737-755`, `:756-763`, `:764-797`, `:809-812`, `:844-966`, `:970-980` (ruling P8), `:982-1037`,
`:1061-1101`, `:1103-1172`, `:1174-1199`. Each keeps its intent, rewritten for merge items and the new keys.
- `:306-326` asserts the old key set (`['actions','add','flag','skip','update']`); it becomes the new one.
- `:737-755`'s "ignores now" check becomes a non-mutation and determinism check: two calls with the same input give
  deep-equal plans, and the frozen input is unchanged.
- `:756-763` expects `{ add: [], merge: [], flag: [], skip: [], actions: [], conflicts: 0, bundleLevelsRefused: [] }`
  and still calls `planImport({ bundle: undefined })`, so an absent `unsaved` reads as an empty Set.
- The `planOf` helper (`:281-285`) and the direct `planImport` calls (`:748-749`, `:757`, `:776`, `:791`) pass
  `editing` and `now`; they pass `unsaved` (a Set) and no `now` instead.

`labelRecord` (`:245`) and `localRecord` (`:291`) both build a full record: `structuredClone` of
`docs/design/level-editor/label-record.example.json` with `saved_at`, `image.sha256` (`IMAGE_n`, already 64 hex
characters), `image.width_px/height_px` (equal to the sizes the test gives `localFacts` or `entry.model`, so the frame
guard passes) and `comment` set, its hand levels reset to `segmented` unless the test adds some. `localRecord`
returns `{ status: 'ok', record }`. `recordProblem` is never loosened to make an old fixture pass.

- [ ] **Step 1: Write the failing tests** (the new ones; then rewrite the listed ones)

```js
test('the base is the bundle\'s only when asked, else this library\'s, else the bundle\'s, else none', () => {
  // four local states x options.models: has a result / failed (processingError) / unsegmented / hand-placed
  // -> merge[0].base as the table in HW13; bundle base -> one action with prediction 'prediction.json', label null
});
test('a hand level on one side only is taken from that side', () => { /* local L4, bundle L2 -> both, from map */ });
test('a level edited on both sides is settled by the choice', () => {
  for (const [conflict, want] of [['newer', 'bundle'], ['library', 'local'], ['bundle', 'bundle']]) { /* bundle saved later */ }
  // plan.conflicts === 1 and importPromptText shows ' (1 conflict)'
});
test('the bundle comment comes in when the local film has none, else the newer wins', () => {});
test('a reviewed-only bundle film whose levels the new model moved lands in To Review with the import reason', () => {
  // local unreviewed, no record; bundle reviewed, record with no hand levels; bundle study geometry L3 5 px off local
  // -> merge[0].reviewedAt null, markLost true, reviewMoved deepEqual { by: 'import', codes: ['L3'] },
  //    expect 'missing', recordSavedAt === entry.record.saved_at, recordAppVersion === entry.record.app_version
});
test('either surviving mark keeps the film reviewed, dated by the later', () => {});
test('a bundle whose hand levels fall outside the base image brings only its comment and flags', () => {
  // entry.record image width_px 401 vs localFacts width 400 -> bundleLevelsRefused 'outside the image'; levels equal local's; comment taken
});
test('a shorter local image with every hand point inside is accepted', () => {});
test('local hand levels outside the base image skip the film', () => { /* skip reason 'hand levels outside the image' */ });
test('the bundle calibration is placed only over a film with no reviewed reference', () => {
  // local base, entry with a sidecar and a calibration, local calibration automatic -> action { kind: 'update', dir,
  // id, prediction: null, deleteLocalPrediction: false, label: null, calibration: 'calibration.json' };
  // the local calibration corrected -> no action
});
test('a stored result that is not the study\'s own is never merged over', () => {
  // local predictionId 'p-old', localFacts null (importBundleFrom dropped facts whose predictionId differs), entry.model
  // present, Model results unticked -> base 'bundle'; studyPatch.predictionId is the bundle's
});
test('a renumbered hidden head: the same bundle twice is already in the library', () => {
  // no local record; local stored result [[301,500,40],[99,499,40]]; bundle record FH1 not_visible (annotator), FH2
  // segmented, L4 edited; bundle study [[300,500,40]]. First plan: the written record has FH1 [301,500] segmented and
  // FH2 hidden. Apply it and plan again -> skip ['already in the library']; femoral_circles never empty
});
test('hidden heads on both sides with different numbers are one hidden head', () => {
  // base [[100,500,40],[300,500,40]]; local record FH2 hidden, bundle FH1 hidden, both studies showing only
  // [300,500,40] -> both find femur [100,500]: one hidden head, 0 conflicts
});
test('a head hidden on one side and edited on the other, same femur, is one conflict', () => {
  // base [[100,500,40],[300,500,40]]; local FH2 hidden (local study shows only [100,500,40], so its femur is
  // [300,500]); bundle FH1 edited at [305,500,40] with modelCircle [300,500,40] -> 1 conflict; the [100,500] model
  // head stays visible whatever the choice
});
test('a hidden head keeps its femur when the same side dragged the other head toward it', () => {
  // local base [[300,500,50],[320,505,48]]; local record FH1 not_visible, FH2 edited at [305,500,48] with model_circle
  // [320,505,48] (in step, so FH1 hid [300,500]); local study [[305,500,48]]; bundle FH1 edited at [298,500,50] with
  // model [300,500,50], bundle newer, 'newer' -> hidden FH1 pairs with bundle FH1 (1 conflict, the bundle's circle at
  // FH1); local FH2 comes in at FH2; both heads visible.
  // Out of step (local stored result [[320,505,48],[300,500,50]]): elimination with FH2's reference [320,505] still
  // gives FH1 the femur [300,500] -> the same heads, numbered in the base's order (P23)
});
test('heads with no base circle pair all at once, nearest first', () => {
  // no base circles; local FH1 manual [300,500,50], FH2 manual [320,505,48]; bundle FH1 manual [319,505,48], bundle
  // newer, 'newer' -> bundle FH1 pairs with local FH2 (1.4 px), not local FH1: FH1 [300,500] (local), FH2 [319,505]
  // (bundle); conflicts ['FH2']
});
test('overlapping heads, each side edited a different femur: both come in, no conflict', () => {
  // base [[300,500,50],[320,505,48]]; local FH1 edited at [312,500,50], modelCircle [300,500,50]; bundle FH2 edited
  // at [330,505,48], modelCircle [320,505,48] -> both in hand, conflicts []
});
test('unsaved and damaged films are skipped and named', () => { /* 'being edited', 'annotation file damaged' */ });
test('the same bundle twice in a row is already in the library', () => {
  // plan, then build the library and local record the first import leaves (apply the merge item's levels, comment,
  // mark and flags; record = mergedRecord(...)), plan again -> skip ['already in the library'], merge []
});
test('the same bundle twice with Model results ticked is already in the library', () => {
  // as above with options.models true: after the first import's patch (predictionId = entry.model.predictionId) and
  // localFacts = the placed bundle sidecar's facts, the second plan skips ['already in the library'], no action
});
test('the same bundle twice over a film whose local run failed is already in the library', () => {
  // local processingError set, no localFacts; entry.model present -> base 'bundle'; apply the patch; second plan
  // with localFacts = the bundle sidecar's facts -> skip ['already in the library']
});
test('a local base merges over the stored result, never over the study geometry', () => {
  // local.geometry L4 = the hand position (the study shows the edit); localFacts[id].geometry L4 = the model's;
  // local record has L4 edited -> merge[0].model.L4 deepEquals levelsFromGeometry(localFacts[id].geometry).L4, and
  // mergedRecord gives L4 'edited' with model_corners from the stored result (P16)
});
test('a film whose stored result cannot be read takes the bundle\'s, else is skipped, else has no base', () => {
  // hasModelResult(local), localFacts[id] null, entry.model present -> base 'bundle';
  // the same without entry.model and a shown hand level -> skip ['its saved segmentation is missing'];
  // qc.models set, no predictionId, localFacts present -> base 'local'
});
test('each base writes the study patch its table row gives', () => {
  // bundle: predictionMatchesStudy({ ...local, ...patch, geometry: fast.geometry, measurements: fast.measurements },
  //   { prediction_id: entry.model.predictionId, geometry: entry.model.geometry, measurements: entry.model.measurements })
  //   is true and deriveStatus is not 'fail' over a failed local film;
  // none (projected): isHandPlaced(patched) true, hasStoredImage(patched) false, predictionId null
});
test('a none base over a failed lumbar film with cervical bundle hand levels projects as cervical', () => {
  // local region auto, processingError set, predictionId and qc.models from an older lumbar run, no localFacts;
  // bundle hand C3–C5 and no sidecar -> base 'none'; the projected levels show C3–C5 (handShown counts them)
});
test('a none base with no hand level taken takes its record image from the bundle record', () => {
  // local unsegmented, no record; bundle film placed by hand (no sidecar) whose record has a comment, with
  // options.levels false (and again with a comment-only bundle record) -> base 'none', writeRecord true, hand {};
  // recordImage deepEquals { file: image.file ?? local.fileName, sha256: image.sha256, width: image.width_px,
  // height: image.height_px } of entry.record.image
});
test('applyImport applies a local-base merge that had no action', () => {
  // a local-base merge whose plan emitted no action; placedIds [] and merged holds its patch -> the study takes the
  // patch; a merge not in merged is left as it was; an add whose id is not in placedIds is not added
});
test('a bundle file with a problem brings no levels but its comment and flags still come', () => {
  // entry.record with levels.L2.corners = { sa: [1, 1] } (Task 2's broken fixture) -> bundleLevelsRefused
  // 'its annotation file is damaged'; local levels unchanged; the bundle comment is taken; with no local record
  // writeRecord is false; plan.bundleLevelsRefused names the film
});
test('a refused bundle is named even when the film ends flags only', () => {
  // the frame guard refuses the bundle levels and only the flags differ -> flag [id]; plan.bundleLevelsRefused has it
});
test('hand heads from both sides: a hidden head and an edited one are one conflict', () => {
  // local FH1 hidden (annotator), bundle FH1 edited at the same place -> conflicts 1; 'library' keeps it hidden,
  // 'bundle' gives the circle; from.FH1 names the side
});
test('hand heads from both sides: more than two come in, the losing side\'s are dropped and counted', () => {
  // no base circles (every femur unknown); local FH1 manual [100,500,40], FH2 manual [300,500,40]; bundle FH1 manual
  // [500,500,40], FH2 manual [700,500,40] (no two within a radius) -> four unpaired.
  // 'newer' with equal saved_at -> hand keeps the two local heads; conflicts ['FH1', 'FH2']; from local for both.
  // bundle newer -> the two bundle heads; conflicts ['FH1', 'FH2']
});
test('a local base with no hand heads keeps its own head numbering', () => {
  // local base, no hand heads; the bundle study lists the heads in the other order -> levels.FH1/FH2 follow the
  // stored result's slots (previous is local.geometry)
});
test('a film the bundle changes only by flags is flags only', () => {});
test('importPromptText', () => {
  assert.equal(importPromptText({ add: [], merge: Array(384), flag: Array(94), skip: [], conflicts: 0 }, 'G:/x/478 annotated'),
    'Import from 478 annotated: 384 to merge · 94 flags only.');
  assert.equal(importPromptText({ add: Array(2), merge: Array(1), flag: [], skip: Array(3), conflicts: 2 }, 'b'),
    'Import from b: 1 to merge (2 conflicts) · 2 to add · 3 to skip. The films stay in this folder, so keep it where it is.');
});
test('importMessage', () => {
  assert.equal(importMessage({ added: 0, merged: 384, flagged: 94, unreviewed: 45, skipped: [] }),
    'Imported 0 studies, merged 384, flagged 94, skipped 0 · 45 back in To Review');
  assert.equal(importMessage({ added: 0, merged: 1, skipped: [],
    notMerged: [{ id: 'SP-1000', fileName: 'a.dcm', reason: 'changed during the import' }],
    bundleLevelsRefused: [{ fileName: 'b.dcm', reason: 'outside the image' }] }),
    'Imported 0 studies, merged 1, skipped 0 · 1 not merged: a.dcm (changed during the import) · 1 without the bundle\'s levels: b.dcm (outside the image)');
});
test('nothingToImportMessage names a film whose bundle levels were refused', () => {
  assert.equal(nothingToImportMessage({ add: [], merge: [], flag: [], skip: [{ fileName: 'a.dcm', reason: 'already in the library' }],
    bundleLevelsRefused: [{ fileName: 'a.dcm', reason: 'outside the image' }] }),
    'Nothing to import: already in the library: a.dcm · 1 without the bundle\'s levels: a.dcm (outside the image)');
});
```

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/bundle.test.js test/hand-merge.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `combineHand`, `mergeComment` and the planner. Keep `bundle.js` pure. Drop `bringsNewerRecord`; `outranks` and `findLocal` stay, with `findLocal` reading `localRecords[id]?.record?.image?.sha256`.
- [ ] **Step 4: Run and see them pass.** Run: `node --test test/bundle.test.js test/hand-merge.test.js test/bundle-io.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat: import merges matched films by the hand-work rule, with options`.

---

### Task 10: The import confirm — measure, place, write, one state change

**Files:**
- Create: `renderer/data/import-merge.js`, `test/import-merge.test.js`
- Modify: `renderer/screens/studies.js` (`readLocalRecords` `:1080-1101`, `importBundleFrom` `:1113-1155`, the prompt
  `:1612-1630`, `confirmImport` `:1176-1238`), `main.js` (`before-quit` `:672-675`)

**Interfaces:**
- Consumes: Task 9's plan and merge items; Task 1's `measureRequest` and `measuredGeometry`; Task 2's `mergedRecord`;
  Task 3's `withReviewMoved` and `hasUnsavedEdits`; Task 5's `replaceLabelRecord` and `editorHoldsEdits`; Task 6's
  `storedImageFacts`; Task 4's `backupPredictions` and `settlePredictionBackups`; `api.measure`, `readLabelRecord`,
  `predictionFacts` and the existing `importBundle`; viewer.js's `replaceMeasured`, `getPrediction` and
  `forgetPrediction`; the existing `releaseStudy` (analysis.js), `forgetLevelEditor`, `syncRecordFlags` and
  `recordWritesSettled` (level-editor.js). No step calls `loadPrediction`, `savePrediction` or `deletePrediction`
  itself: `storedImageFacts` reads the sidecar, and the main process backs it up and puts it back (P20).
- Produces (`renderer/data/import-merge.js`, pure over injected dependencies):
  - `stillPlanned(item, state, { held }) -> boolean`. The live study with `item.id` still has the planned study's
    `addedAt`, `predictionId`, `geometry` (same reference), `qc` (same reference), `calibration` (same reference),
    `reviewedAt` and `labelFile ?? null`; `state.running !== item.id`; and `held` (`editorHoldsEdits(state, item.id)`) is false. A subject or
    note typed meanwhile does not count. A film that fails it is named `changed during the import` (P19).
  - `mergedQc(item, qc) -> qc`: `{ ...qc, review_moved: item.reviewMoved }` when `item.reviewMoved` is set (the line is
    written as the planner built it: `by: 'import'` only for a lost mark, a carried `by: 'rerun'` line stays);
    without `review_moved` when `item.reviewedAt` is non-null; else `qc` as it is.
  - `actionsToPlace(plan, kept, backups) -> action[]`: the adds' actions plus the actions of the merges in `kept`; a
    bundle-base merge's action is kept only when its backup outcome in `backups` is `saved` or `none`. The confirm
    calls it at step 4, so a film dropped at the measure or the backup never has the bundle's stored result placed
    over its own.
  - `restoreIds(items, placedIds, applied, backups) -> id[]`: the bundle-base merges whose action was placed, whose id
    is not in `applied`, and whose backup outcome is `saved` or `none` (P20). A sidecar placed without a backup is
    never unlinked.
  - `measureMerges(items, { measure, getState, held, onProgress }) -> Promise<{ measured: Map<id, { geometry,
    measurements, qc }>, failed: [{ id, fileName, reason }] }>`.
    - An item that fails `stillPlanned` is `failed` at once.
    - An item with `fast` takes it, its qc through `mergedQc`.
    - An item with `projected` makes one `measure(measureRequest(projected, item.calibration))`, in sequence. Its
      geometry is `measuredGeometry(projected.region, result)`, and its qc is `mergedQc(item, { ...qcBase, coverage?,
      manual_edits: { landmarks: true, femoral: item.femoralHand } })`.
    - A rejection becomes `failed`, with the error's message as the reason.
  - `writeMerges(items, measured, { imageFacts, replaceLabelRecord, getState, held, onProgress, mergedRecord =
    <Task 2's mergedRecord> }) -> Promise<{ patches: Map<id, patch>, failed: [...] }>`. `mergedRecord` is injected,
    with the real one as the default, so a test can pass a fake.
    - Before each item: `stillPlanned`, else `failed` (`changed during the import`).
    - Each item runs inside its own `try/catch`: a throw (in `mergedRecord`, the patch, anything) makes that item
      `failed` with the fixed reason `it could not be merged`, and the loop goes on.
    - An item with `writeRecord` gets its image facts: `await imageFacts(id)` when the base is not `'none'` (a
      rejection makes the item `failed` with the fixed reason `its stored result could not be read`), else
      `item.recordImage` with no mask (P10). It builds `mergedRecord(...)`
      with `recordSavedAt` and `recordAppVersion` and `study: { ...liveStudy, ...item.studyPatch }` (so the record's
      view and region describe the study as patched; its flags are the live study's at write time, because
      `replaceLabelRecord` writes `withRecordFlags(record, liveStudy.flags)` (Task 5 step 4), and step 8's
      `syncRecordFlags` brings them to the merged flags after the state change; if that sync fails, the records-failed
      clause names it, as today) and calls `replaceLabelRecord({ studyId: id, addedAt, file:
      item.labelFile, studyLabelFile: item.studyLabelFile, expect: item.expect, savedAt: item.expectedSavedAt, record,
      changed: 'changed during the import' })`. A result other than `written` makes the item `failed` with its reason.
    - The patch is `{ ...studyPatch, geometry, measurements, qc, reviewedAt, labelComment: comment, flags }`, plus
      `labelFile: item.labelFile` only when the record was written (P17). An item without `writeRecord` keeps the
      study's own `labelFile`.
- Produces (`studies.js`):
  - `pendingImport = { dir, inputs, options, plan, studies }`. Every toggle assigns a NEW `pendingImport` object (the
    repaint gate compares by reference).
  - The prompt's controls (P21 pins the visible words), each built with `keyAttr: 'data-find-key'` so a redraw keeps
    focus, and each in the focus fallback map:
    - boxes through `checkbox()`: `import-levels` `Hand-edited levels from the bundle`, `import-marks`
      `Review marks`, `import-comments` `Comments`, `import-flags` `Flags`, `import-models` `Model results from the
      bundle (replace this library's)`;
    - the line `Same level edited on both sides:` and three buttons with `aria-pressed`: `import-conflict-newer`
      `keep the newer`, `import-conflict-library` `keep this library's`, `import-conflict-bundle` `keep the bundle's`.
  - Each toggle re-plans with `planImport({ ...inputs, options })` and redraws. It reads nothing again.
  - Progress: module `importProgress = null | { phase, done, total }`, a NEW object at each step, shown in the bar as
    `Merging ${done} of ${total}…` while measuring and `Writing ${done} of ${total}…` while writing. It goes in
    `update()`'s repaint key BEFORE `bulkFlags`, as `confirmingResegment` does (the key's last two slots are rewritten
    in place by position).

**`importBundleFrom` reads (before planning).** None of these may reject the whole import: a rejected read is
`damaged` or null for that film only.
- `readLocalRecords` returns whole statuses through `readLabelRecord`.
- `localFacts[id] = await predictionFacts(id)` for every matched-candidate local film with `hasModelResult` or
  `qc.manual_edits.landmarks`, kept only when `(facts.predictionId ?? null) === (local.predictionId ?? null)`;
  else null. A stored result that is not the study's own (a cut-off import, a failed save) is never merged over, and a
  re-import under either option then takes the bundle's.
- `unsaved` = ids for which `hasUnsavedEdits` holds, with the unsaved reads (Task 3; the old model is
  `getPrediction(id)?.geometry ?? localFacts[id]?.geometry`).

**`confirmImport` order (P7, P19, P20, PB4):**
1. Take the locks as today (`importing`, `setFlagsBusy('import')`, which also locks the Analysis screen, Task 6) and, in
   the same synchronous block, add a `beforeunload` listener that calls `event.preventDefault()`, sets
   `event.returnValue = false` (Electron then cancels the close) and toasts `Wait for the import to finish.` Set
   `placedIds = []`, `applied` empty, `backups` empty, `stateApplied = false` and `settled = false`. Then `await
   recordWritesSettled()`.
2. `measureMerges(plan.merge)`. A failed film is named and left out of `kept`.
3. `backups = await backupPredictions(bundle-base merge ids in kept)`. A `failed` outcome takes that film out of
   `kept` and names it (`its saved segmentation could not be read`). Never show an error's own message: it can
   carry a path.
4. `importBundle({ dir, actions: actionsToPlace(plan, kept, backups) })` (today's S28 lost-id rule for adds). Set
   `placedIds` from `result.placed` on the line after it resolves. A merge film is dropped and named only when its
   action was in the `actionsToPlace` list sent and its id is missing from `result.placed`. A merge with no action
   (most local-base merges) is never dropped here; `applyImport` gates it by `merged` alone (Task 9).
5. `writeMerges` over the merges that are still in, with `imageFacts = storedImageFacts`.
6. One synchronous block, no await: `applied` = the patches that still pass `stillPlanned` (one that fails is
   named); for each applied merge, by its base, `forgetLevelEditor(id)`, then for `'bundle'` and `'none'`
   `forgetPrediction(id)` and `releaseStudy(id)` (no old prediction snapshot or cached image outlives it), for
   `'local'` `replaceMeasured(id, patch.geometry)`; then ONE `setState({ studies: applyImport(getState().studies,
   plan, placedIds, applied) })`; then `stateApplied = true`. Today's code forgets before its one `setState` the same
   way (`studies.js:1196-1199`).
7. Settle the backups once: build `request = { restore: restoreIds(merges, placedIds, applied, backups), discard:
   every other id with a `saved` backup }`, then set `settled = true`, then `settlePredictionBackups(request)`. A
   `failed` restore names the film (`its own stored result could not be put back`); the import goes on. A settle
   never runs twice: a restore whose backup is gone deletes the sidecar.
8. `syncRecordFlags` for the adds, the flag films and the merged films, as today.
9. Toast `importMessage(...)` with: `unreviewed` = the applied merges whose item has `markLost` (HW10: a film
   whose bundle mark failed counts even when it was not reviewed here); `conflicts` = the summed length of
   `item.conflicts` over the applied merges; `choice` = `options.conflict`; `notMerged` = every film dropped at
   steps 2–7, with its reason; `bundleLevelsRefused` = the plan's list (Task 9).

Steps 4–8 run inside a `try/catch` that does not rethrow. On a throw, unless `settled` is set, it settles once with
`{ restore: restoreIds(merges, placedIds, stateApplied ? applied : an empty one, backups), discard: every other id with
a `saved` backup }`, inside its own `try/catch` whose error is dropped. Then it toasts the fixed sentence `The import
stopped part-way. Import the bundle again to finish it.` (never an error's own message) and returns: step 9 does not
run, and today's outer catch never sees the error. A `finally` removes the `beforeunload` listener and releases the
locks.

**`main.js`:** move `quitting = true; stopBackend();` from `before-quit` to `will-quit`. `before-quit` runs before the
windows close, so a quit the import's `beforeunload` cancels would otherwise leave the app running with its backend
stopped and the "backend stopped" dialog suppressed. `will-quit` runs only once every window has closed and the quit
went ahead.

- [ ] **Step 1: Write the failing tests** (`test/import-merge.test.js`, fake dependencies, no DOM)

```js
test('a fast item takes its fields and makes no measuring call', async () => {});
test('a projected item is measured once with the calibration it ends up with, in order', async () => {});
test('a failed measure names the film and places nothing for it', async () => {
  // measure rejects for item 2 -> failed [{ id, fileName, reason: 'The bundled backend is not ready.' }]; measured lacks it
});
test('actionsToPlace leaves out every film dropped before placement', () => {
  // merges A (kept, backup saved), B (failed at measure, not in kept), C (bundle base, backup failed), D (local base,
  // calibration only); one add -> the add's action, A's and D's; never B's or C's
});
test('mergedQc writes the planner\'s line as it is, or drops an old one when the film ends reviewed', () => {
  // item.reviewMoved { by: 'import', codes: ['L3'] } -> qc.review_moved equal to it;
  // item.reviewMoved { by: 'rerun', codes: ['L3'] }, reviewedAt null -> stays by: 'rerun';
  // item.reviewedAt 'T' with qc.review_moved -> gone
});
test('restoreIds with nothing applied puts back every placed bundle-base film that has a backup', () => {
  // the backstop's request before the state change: bundle-base A and B placed, backups saved and none -> [A, B];
  // bundle-base C placed, backup failed -> not restored; local-base D -> not restored
});
test('restoreIds puts back only the films whose patch is not applied', () => {
  // bundle-base A placed and applied (no record on either side, writeRecord false) -> not restored;
  // bundle-base B placed, record write skipped, backup saved -> restored; local-base C not applied -> not restored
  // (nothing was placed); bundle-base D not placed -> not restored; bundle-base E placed, not applied, backup failed
  // (cannot happen after actionsToPlace, but) -> not restored
});
test('writeMerges writes each record with the expectations the plan chose and builds the patch', async () => {
  // replaceLabelRecord called with studyLabelFile, expect, savedAt = expectedSavedAt and record.saved_at = recordSavedAt;
  // patch.reviewedAt from item; patch.labelFile === item.labelFile
});
test('a merge with no record on either side keeps the study\'s own labelFile', async () => {
  // writeRecord false -> replaceLabelRecord not called; the patch has no labelFile key
});
test('a record that could not be written keeps the film out of the patches and names it', async () => {
  // replaceLabelRecord -> { status: 'failed', reason: 'its annotation file could not be written' } -> failed with that reason;
  // { status: 'skipped', reason: 'changed during the import' } -> failed with that reason; neither is in patches
});
test('an imageFacts rejection names the film instead of failing the import', async () => {
  // imageFacts rejects with 'EBUSY ... C:\\Users\\x\\...' -> failed reason 'its stored result could not be read' (no path)
});
test('a throw while building one film\'s record fails that film only', async () => {
  // the injected mergedRecord is a fake that throws for item 2 -> item 2 failed 'it could not be merged'; items 1 and
  // 3 written
});
test('a film changed during the import is named and not written', async () => {
  // getState gives the study with a new reviewedAt -> failed reason 'changed during the import'; replaceLabelRecord not called
});
test('a hand-only film takes its record image and writes no outlines', async () => { /* imageFacts not called; contours null */ });
```

The two screen rules (the backup and restore of steps 3 and 7, the `markLost` count of step 9) are DOM-side. Task 11's
smoke pins them: `a bundle-base film whose record is not written gets its own stored result back`, and the owner's
reviewed-only case reading `· 1 back in To Review`.

- [ ] **Step 2: Run and see them fail.** Run: `node --test test/import-merge.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `import-merge.js` and the studies.js wiring above.
- [ ] **Step 4: Run the unit suite.** Run: `node --test test/*.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat: import confirm measures, places, writes, then one state change; prompt options`.

---

### Task 11: Docs and smoke

**Files:**
- Modify: `docs/bundles.md`, `docs/level-editor.md`, `CLAUDE.md` (`:399-402`, `:782-783`),
  `tools/smoke/smoke-bundle.mjs`, `tools/smoke/smoke-persist.mjs` (`:82`, `:761`, `:821`), `tools/smoke/README.md`
- Create: `tools/smoke/smoke-resegment.mjs`

This task makes two commits, an explicit exception to one commit per task: `docs:` at Step 1, so the docs land before
the smoke run, and `test:` at Step 4. Each has its own conventional prefix; the reviewer does not flag the second.

**Docs (design §10, trap 14, and the readers' additions):**
- `docs/bundles.md`:
  - Rewrite B4 (`:161-170`), "there is no merge" (`:172-178`), S18 (`:180-182`), S42 (`:184-186`, now P14), the
    newer-annotation lines (`:196-198`, `:232-233`) and the S38 resume text (`:128-133`), to the merge rule: base
    (HW13), hand levels from both sides, options, conflicts, marks (HW10), comments, flags, frame guard, calibration
    (HW14), no-op on repeat (HW15).
  - Replace the prompt and toast samples (`:88-95`, `:117-133`) with Task 9's texts and Task 10's labels (P21).
  - Add the two limits P20 names: a film left `not merged` keeps the bundle's calibration reference when HW14 placed
    one (its next run or re-import uses it); an import cut off between placement and its state change leaves those
    films FILM UNAVAILABLE until the bundle is imported again (closing the window is refused while it runs). Add a
    third: a film named `its own stored result could not be put back` reads FILM UNAVAILABLE until the bundle is
    imported again (the re-import takes the bundle's result as base, because a stored result that is not the study's
    own is never merged over) or the film is re-run.
- `docs/level-editor.md`:
  - `:24`, `:33`: re-runs skip a film with unsaved edits; the toolbar title.
  - `:406-408`: a re-run now rewrites the record.
  - `:418-420`, `:431-434`: `saved_at` keeps its meaning, and a re-run keeps it.
  - `:508-510`: a hand-placed film's re-run.
  - The Verification section: name the new smoke.
- `CLAUDE.md`:
  - `:399-402`: T1 and T4 are projected on every region.
  - `:782-783`: `/measure` returns `{measurements, geometry, qc}`.

**Smoke.** First prepare the worktree, following memory's isolated-test recipe:
- run `npm install --no-package-lock`, then `node node_modules/electron/install.js`;
- copy the ONNX graphs from the installed app's bundle when its version is 1.9.1;
- use the main checkout's `.venv/Scripts/python.exe` as `SPINE_CONTOUR_PYTHON`.

Run every suite from Git Bash with a fresh `SPINE_CONTOUR_USER_DATA` under `%TEMP%`.
- **`smoke-resegment.mjs`** (new; ids SP-9350..9359; `injectFilm` with inject-study's sample; real `/predict`):
  1. Segment two films.
  2. On film A, move L4 by hand through the level-editor wiring and Save edits.
  3. Mark both films reviewed.
  4. Tick both. Before the click, `[data-find-key="resegment"]` reads `Re-segment 2 selected`. Click it. The prompt
     reads `COUNTING_TEXT`, then `Re-segment 2 films with the current models? Your hand-edited levels on 1 film are
     kept. Films stay reviewed unless the model moves a level you didn't edit.` Then:
     - Cancel (`[data-find-key="resegment-cancel"]`): `[data-find-key="resegment-prompt"]` is gone and the
       `resegment` button is back;
     - click `resegment` again, then untick B: the prompt is withdrawn;
     - tick B again and click `resegment`: the prompt is back, with the counts line above.
  5. Confirm and wait for `s.batch === null`. Check:
     - A's store geometry L4 equals the hand corners;
     - A's record on disk has the same `saved_at` and L4 `edited`;
     - both films are still reviewed (same model, same film);
     - the toast reads `Re-segmented 2 of 2 films. · 2 kept their review mark`.
  6. Make a stashed editor on A, re-segment A alone, and check the toast names A under `skipped with unsaved edits`.
  7. Write `{` into B's record (damaged), re-run B from the toolbar, and check the toast reads
     `Could not re-run: its annotation file is damaged.` and B keeps its result.
  8. Mark reviewed clears a `review_moved` line seeded into qc.
  9. No console errors.
- **`smoke-bundle.mjs`:**
  - Phase c's import becomes a merge (comment only).
  - Every pinned text that moves to Task 9's (P8; `updated N` becomes `merged N`), with its new string. `<dir>` is
    `path.basename` of the bundle folder, as today; the check descriptions that quote these texts change with them.
    - The `promptText` helper (`:252`) is rewritten to P8's form, `promptText(dir, { merge = 0, conflicts = 0, flags =
      0, add = 0, skip = 0 })`: `Import from <dir>: `, then the nonzero clauses in this order, joined with ` · `:
      `<m> to merge` (with ` (<c> conflict|conflicts)` when `c > 0`), `<f> flags only`, `<a> to add`, `<s> to skip`;
      then `.`; then ` ${KEEP_FOLDER}` only when `add > 0`.
    - `:497` (phase b): `Import from <dir>: 2 to add. The films stay in this folder, so keep it where it is.`
    - `:501`: `Imported 2 studies, merged 0, skipped 0`.
    - `:603`: `Import from <dir>: 1 flags only · 1 to add. The films stay in this folder, so keep it where it is.`
    - `:608`: starts with `Imported 1 study, merged 0, flagged 1`.
    - `:634` (phase c): `Import from <dir>: 1 to merge · 1 flags only.`
    - `:640`: `Imported 0 studies, merged 1, flagged 1, skipped 0`.
    - `:721-722`: `Import from <dir>: 2 flags only.`
    - `:724-725`: `Imported 0 studies, merged 0, flagged 2, skipped 0`.
    - `:769`: `Import from <dir>: 1 flags only · 1 to skip.`
  - The `:674-677` record check becomes "B's comment, A's levels, `saved_at` the later of the two".
  - Phases d and e each run on their own fresh profile, `%TEMP%/spine-contour-bundle-d` and `-e` (`PROFILE_D` and
    `PROFILE_E` beside `:54-56`, the default for their phase), each setting up its own synthetic films and bundles as
    phase a does and cleaning up its own in `finally`. Neither reuses profile A: phase c's cleanup empties it. The
    `SMOKE_PHASE` guard (`:910`) accepts a, b, c, d and e. The suite header's run sequence (`:22-33`) and the README's
    (`tools/smoke/README.md:820-830`) gain, after phase c's lines:
    ```
    SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-d node tools/smoke/launch.mjs
    SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-d SMOKE_PHASE=d node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-d.txt 2>&1
    node tools/smoke/cdp.mjs --quit
    SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-e node tools/smoke/launch.mjs
    SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-e SMOKE_PHASE=e node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-e.txt 2>&1
    node tools/smoke/cdp.mjs --quit
    ```
  - Add phase d:
    - a conflict on L4 settled by `keep this library's`, then by `keep the bundle's`, on two fresh imports; the
      prompt shows the P21 labels;
    - the same bundle imported twice gives `Nothing to import: already in the library: …`;
    - a reviewed-only bundle film over an unreviewed local film whose L3 sits 5 px off: the toast reads
      `… · 1 back in To Review`, and the film shows `L3 differs from the reviewed film — check it`;
    - `a bundle-base film whose record is not written gets its own stored result back`: tick `Model results from the
      bundle`, let the prompt plan, then rewrite the film's annotation file on disk with a new `saved_at`, and click
      Import. The film is named under `not merged`, its sidecar on disk carries its old `prediction_id`, and its
      study's `predictionId` is unchanged;
    - a film whose local run failed, with a bundle entry that has a stored result and no annotation file: after the
      import it reads the bundle's status (not Failed, not FILM UNAVAILABLE), and its sidecar's `prediction_id` equals
      its study's `predictionId`; no `.import-backup` file is left for it;
    - a film opened before the import whose merge has a `'none'` base (no model result on either side, its run failed
      over an older result): after the import RESET TO PREDICTION is disabled;
    - a measure refused by a backend made unreachable is not needed: Task 10's `actionsToPlace` test pins the rule;
    - closing the window is refused during the confirm, in one evaluate: `const p = confirmImport(); const e = new
      Event('beforeunload', { cancelable: true }); dispatchEvent(e); const r = { prevented: e.defaultPrevented, toast:
      getState().toast }; await p;`. `prevented` is true, `toast` reads `Wait for the import to finish.`, the import
      completes, and a second dispatch after `p` is not prevented (the listener is gone). The real window close stays
      with Task 12's owner check: a CDP `Page.close` from a script has no user activation, and Chromium may then let
      the close through.
  - Add phase e (P19): call `setFlagsBusy('import')` from the page with a film open; the toolbar Re-run is disabled
    and titled `Wait for the import to finish.`; Mark reviewed is disabled and its note (`reviewNote`) reads
    `Wait for the import to finish.` (the screen clears the button's title when it is blocked, `analysis.js:1392-1398`);
    Edit refuses with that toast; then `setFlagsBusy(null)`.
- **`smoke-persist.mjs:821`:** in phase restart the mark is already gone before section E's re-run (the nudge at
  `:669` settles through measure-queue's `writeStudy`, which writes `reviewedAt: null`), so the mark is seeded:
  - beside `SEEDED_FAILURE` (`:82`), `const SEEDED_REVIEW = '2026-09-29T12:05:00.000Z'`;
  - the store patch that seeds the failure (`:761`) becomes `{ ...x, ...SEEDED_FAILURE, reviewedAt: SEEDED_REVIEW }`;
  - `:821` becomes `the re-run kept the review mark (HW2: same film, same model)`, asserting `afterRerun.reviewedAt
    === SEEDED_REVIEW`. The processingError-cleared check stays. Before the run the study's geometry equals the
    sidecar's (RESET TO PREDICTION, then Save edits), and section E already counts on the same film giving the same
    geometry, so no level moves and the mark is kept.
- **README:** describe `smoke-resegment.mjs` and the changed bundle phases and texts, with phases d and e's profiles
  and launch lines.

- [ ] **Step 1: Write the docs.** Commit (the first of this task's two commits) with the message `docs: the merge rule for imports and re-runs; stale CLAUDE.md lines`.
- [ ] **Step 2: Write and run the smoke suites.** Run: `node tools/smoke/smoke-resegment.mjs > tools/smoke/out/smoke-resegment.txt 2>&1`, then smoke-bundle phases a, b, c, d and e in order (the run sequence above), smoke-persist, smoke-studies, smoke-levels and smoke-region-change. Expected: every check PASS, with each count recorded in the Ledger (each smoke-bundle phase's count on its own).
- [ ] **Step 3: Run the unit suite.** Run: `node --test test/*.test.js`. Expected: PASS, with the count recorded in the Ledger.
- [ ] **Step 4: Commit** (the second) with the message `test: smoke for Re-segment, merged imports and the kept review mark`.

---

### Task 12: The owner's gate

Not code. Prepare it, then hand it to the owner. Nothing is pushed.

- [x] **Step 1: Make a copy of the owner's library for testing.**
  1. Measure `%APPDATA%\spine-contour` first and tell the owner the size.
  2. Copy it into a scratch profile folder outside the worktree.
  3. Unzip `478 annotated or flagged for delete_CJW_12-4-26.zip` from G: into its own new, empty folder.
- [x] **Step 2: Dry-run the new planner on the copy (P24).** Read-only, in the way of the earlier dry run
  (`library-check/dry-run-import.mjs` in the session scratchpad: it takes `<renderer src> <userData> <bundle dir>`):
  import the worktree's `renderer/data/bundle.js` and build `planImport`'s inputs exactly as Task 10's
  `importBundleFrom` does. No new helper:
  - `localHashes`: hash the candidate films as the earlier dry run did (`readLocalHashes`' rule: a stored digest, else
    the film's bytes for a local film whose file name a bundle entry shares).
  - `localRecords`: only for candidate films (film digest or file name shared with a bundle entry, as
    `readLocalRecords` picks them) that name a `labelFile`. A name `isLabelFileName` (`bundle-io.js`, what `labelPath`
    checks) rejects is `{ status: 'damaged' }`. Otherwise `readJsonStatus(<userData>/labels/<name>)`, with
    `{ status: 'ok', value }` mapped to `{ status: 'ok', record: value }` as the `read-label-record` handler does;
    `missing` and `damaged` pass through.
  - `localFacts`: only for candidate films with `hasModelResult` or `qc.manual_edits.landmarks`:
    `sidecarFacts(await readJsonOrNull(<userData>/predictions/<id>.json))` (null when the read throws), kept only when
    `(facts.predictionId ?? null) === (study.predictionId ?? null)`, else null.
  - `unsaved`: the ids for which `hasUnsavedEdits({ held: false, study, oldModel: localFacts[id]?.geometry ?? null,
    record: localRecords[id]?.record ?? null })` holds (no editor is open and no prediction snapshot is held in a
    read-only run).

  Call `planImport` with the default options. Record in the Ledger, as counts only (no film names): merge, flags
  only, add, skip by reason, conflicts, `markLost`, films with a bundle base, `bundleLevelsRefused` and unsaved. These
  are the numbers the checklist below uses in place of 384 / 94 / 45 / 18.
- [x] **Step 3: Launch the worktree build on the copy** (`SPINE_CONTOUR_USER_DATA` set to the copy) and give the owner this checklist (design §9), with Step 2's numbers:
  - Import the unzipped bundle. The prompt reads `Import from <folder>: <merge> to merge (<conflicts> conflicts) ·
    <flags> flags only · <add> to add · <skip> to skip.`, followed by ` The films stay in this folder, so keep it where
    it is.` when `<add>` > 0. This is Task 9's rule: each clause only when its Step 2 count is nonzero (` (1 conflict)`
    for one), `<folder>` the unzipped folder's last segment. Write the exact string, Step 2's numbers filled in, into
    the checklist before handing it over.
  - Spot-check some of the hand-edited films: each keeps its hand levels, and every untouched level is the new
    model's.
  - The films whose bundle mark failed (`markLost`) sit in To Review, each with an `… differ from the reviewed film —
    check them` line; the toast says `· <markLost> back in To Review`.
  - The films the new model failed on no longer read Failed: each shows the bundle's levels, and reads Reviewed when
    the bundle reviewed it, Needs review when it brought hand levels, else Segmented. Step 2 gives how many there are.
  - Tick a set and Re-segment. The closing message's counts (kept, back in To Review, skipped) match what you see.
  - During a long import, choose File > Exit (Cmd+Q on a Mac). The app stays open with `Wait for the import to finish.`,
    the import keeps going, and a Re-run afterwards works (the backend was not stopped).
- [x] **Step 4: Record the owner's answer in the Ledger.** Fixes go through their own task and commit. Re-run the affected suites, then ask again.

---

### Task 13: The release (only on the owner's say-so)

- [x] **Step 1:** `git fetch origin --tags`. Confirm the latest tag is still `v1.9.1`; if it moved, rebase onto
  `origin/main` and re-run Tasks 11's suites.
- [x] **Step 2: Bump the version to 1.10.0.**
  - Update `package.json:3` and `renderer/data/version.js:2` together.
  - Add a `## 1.10.0` section at the top of `CHANGELOG.md`, ending with `[Release notes](docs/releases/1.10.0.md)`.
  - Write `docs/releases/1.10.0.md` in `docs/releases/1.9.1.md`'s layout: what changed, What is not known,
    Verification (the counts and what was not run, and "These are software checks, not clinical validation.") and
    Compatibility (no record or store schema change; `qc.review_moved` is new; older apps ignore it).
  - Add a dated head paragraph to `CLAUDE.md`, and fix the stale "release PR open, not merged" wording at `CLAUDE.md:3`.
- [x] **Step 3:** Run `node --test test/*.test.js`. Expected: PASS, including `test/version.test.js`.
- [ ] **Step 4: Commit.** Message: `chore: release 1.10.0`. Push the branch and open the PR only when the owner says so. There is no gh CLI here; the owner merges the PR in the browser, and that publishes.

---

## Ledger

Rulings, counts and review notes made during execution go here, in order, each dated. The planning rulings P1–P24 are
above.

- **2026-12-12, plan review.** Three independent reviewers (design coverage, accuracy against the code, the
  implementer's view) each had a skeptic try to refute every finding. 45 findings, 42 confirmed and 3 confirmed in
  part; none refuted. Folded in as P16–P24 and in the tasks:
  - two that would have lost hand work at import (the local base read from the study geometry, P16; created files
    without `saved_at`, P17);
  - null parts on C7 and C2 (Task 1), the C7 centroid in the unsaved test and one shared unsaved rule (Task 3);
  - head assignment order (P23), what a merge writes per base (P18), the `markLost` count, the long confirm's lock and
    re-checks (P19), the sidecar backup (P20), the labels (P21), a bundle file with a problem (P22), the owner's
    real counts (P24);
  - never-rejecting reads, the expected `labelFile`, a bare `recordWarning`, `kept`, `plainNames`, the test helpers,
    the repaint key and focus attribute.
- **2026-12-12, second plan review.** Two reviewers re-read the revised plan, one checking that each earlier finding
  was resolved and one checking the tasks against each other, and a skeptic tried to refute each new item. 22 items,
  17 confirmed and 5 in part; none refuted. Folded in:
  - femoral heads now take the stored result's slots (P23 rewritten): the level editor reads the model's heads by
    slot, so re-numbering them would have read both heads as edited and frozen them as hand work at the next save;
  - the stored-result backup moved to disk in the main process, put back only for films whose patch is not applied
    (`restoreIds`), each film's backup and restore caught on its own (P20, Tasks 4 and 10);
  - a carried `by: 'rerun'` line stays as it is; a hand-only merge drops the old prediction snapshot and cached image;
    a leftover file at a fresh annotation-file name is replaced; the hand-only carrier reads as placed by hand and
    takes its region from the hand levels;
  - the toast's sources, the planner's per-film refused list, the merge item's remaining fields;
  - the missing tests (P16, the study patch per base, P13's heads, P22, the repeat import with models ticked), the
    stale 384 / 94 sentence, the phase-e Mark reviewed check and the owner check's status line.
- **2026-12-12, scoped check of the changed parts.** Two reviewers, each with a skeptic, traced the new femoral-head
  rule and the import's backup and restore against the code. 9 items, 5 confirmed and 4 in part; none refuted. The
  head rule held for every traced case (a swapped run, a hand head, a hidden head in either order, a far hand head, a
  one-circle base, a bundle base). Folded in:
  - heads from the two sides pair by femur, never by id, and the repeat-import check compares heads as a set (P13,
    Task 9); `mergeLevels` returns `rekey`, the run recomputes `shown` after the merge, and the import maps `from`
    through `rekey`; with no previous centres the kept circles are those farthest from the hand heads;
  - the level editor re-keys a stale record's heads to the stored result's slots (Task 2);
  - the confirm refuses a window close while it runs and settles the backups on a throw; a stored result that is not
    the study's own is never merged over; each film's record build is caught on its own; fixed reasons instead of
    error messages that can carry a path; a merge's action is written out whole;
  - the calibration reference left on a `not merged` film is documented, not undone (P20).
- **2026-12-12, final check of the revised parts (workflow `wf_a3782d74-c19`).** 14 items, 13 confirmed and 1 in part;
  folded in on 2026-12-13:
  - heads are matched all at once by where they came from (`matchHeads`; an edited head by its record's
    `model_circle`), in the merge, the editor's re-key and P13's pairing by femur, because the two heads usually
    overlap and the nearest circle can be the other femur's (P13, P23, Task 2);
  - P13's order and overflow are pinned; `recordProblem` requires the image size and digest;
  - the confirm sets the state and then settles the backups exactly once, `actionsToPlace` keeps dropped films'
    actions out, the backstop catches without rethrowing, the release is keyed on the base, `beforeunload` uses
    `preventDefault`, and `main.js` stops the backend on `will-quit`; the stored-result id is read from
    `prediction_id` and compared with `?? null` on both sides; the fake write result uses `status`.
- **2026-12-13, check of the revised parts (workflow `wf_cd4a8bf4-98b`).** 11 items: 8 confirmed, 3 in part; folded in:
  - a head hidden by hand is matched by the circle it hid (`withHeadOrigins`, when `headsInStep` says the file was
    written against that stored result), so an identical re-run of SP-9575's hidden-plus-placed layout changes
    nothing; the editor skips its re-key for a file in step; P13 finds a hidden head's femur by origin, pairs unknown
    femurs all at once and pins the overflow order; non-hand references are dropped when there are more than
    non-hand heads; the planner's test records are full records; Task 2 runs the editor suites that exist;
  - the confirm's backstop returns after its fixed toast and its own settle cannot throw, `placedIds` is taken as
    soon as placement resolves, the forgetting moved into the state change's synchronous block, `stillPlanned`
    compares `calibration` and calibration writes refuse during the import, the close check dispatches
    `beforeunload` itself, and `docs/bundles.md` names the third limit.
- **2026-12-13, pre-flight scan (workflow `wf_adb0244c-b2f`).** Five scanners (each task against itself, and each
  producer against its consumers) and five verifiers, before Task 1. 39 findings: 6 blocking, 33 minor; 36 confirmed,
  3 in part, none refuted. Every ruling is folded in (the findings and rulings are in
  `.superpowers/sdd/2026-12-12-hand-work-reruns-import/preflight-findings.md` and that folder's `progress.md`; where
  two rulings differed, heads display as `Head 1`, and Task 12 builds the app's inputs with no new helper):
  - order and ownership: Task 2's head test no longer calls Task 3's `reviewMoves` (the assertion is Task 3's
    `a hand head dragged toward the other femur is not a move`); `rerunToastText` and its test moved into Task 6,
    which shows the toast, and Task 7 consumes it; Task 9 says `studies.js` stays stale until Task 10; Task 11 makes
    two commits on purpose;
  - tests that contradicted their rule or could not pass: Task 5's create-only case (a study that already holds the
    name is skipped), Task 9's update list (seven more tests, `planOf` and the direct calls; no `now`, an absent
    `unsaved` reads empty), the C7 case in `recordProblem accepts records older versions wrote`, and
    `smoke-persist.mjs:821` (the review mark is seeded, so the kept mark is tested);
  - shapes and names: a `modelCircle` is always `{ center, radius }` and every `matchHeads` caller reads stored
    `[x, y, r]` slots first; `levelPoints` feeds the frame guard; `appVersion()` replaces `APP_VERSION`; codes display
    through `rowName`, so a head reads `Head 1` (the HW11 line and `rerunToastText`; stored codes stay codes);
    `notMerged` and `bundleLevelsRefused` entries are `{ fileName, reason }`; a `'none'` base takes its record image
    from the usable record when no hand level was taken; `applyImport` gates merges by `merged` alone, and the confirm
    drops a merge only when its sent action was not placed; `writeMerges` takes `mergedRecord` injected; the record
    an import writes carries the live flags until `syncRecordFlags`;
  - lists and coverage: Files, Consumes and run commands (Tasks 2, 3, 4, 6, 8, 10); the addedAt re-check after the
    run core's two new awaits; tests for `recordHeadModels`, `levelPoints`, `storedImageFacts`, the backup wrappers'
    gating, an action-less merge, the refused-levels clauses and a warning-only toast; P6, P10, P12 and P13 reworded
    to match; smoke-resegment pins the button label, Cancel and the withdrawal; smoke-bundle lists every moved pin
    and runs phases d and e on their own profiles; the owner's dry run builds the app's inputs (records mapped to
    `record`, the `predictionId` filter, `unsaved`) and the checklist's prompt follows Task 9's rule.


- **2026-12-13, execution (subagent-driven).** Pre-flight: 39 findings, every one adopted, folded in as `7ad7df1`.
  Tasks 1–11 each built by a fresh implementer and passed by a fresh task reviewer (Tasks 6, 9, 10 and 11 after one fix
  round): `d8e1b4c`, `4abe5ad`, `3e00ec6`, `b2e8038`, `6597ae7`, `707adda`+`22070b3`, `616d625`, `8c236ef`,
  `6250701`+`c252938`, `3e2bcf2`+`7b0b11b`, `ccd306f`+`30619c2`+`26cbb9f`. The final whole-branch review (four lenses, a
  skeptic per serious finding, a triage of 64 deferred minors) confirmed two Important findings: an untouched head
  moving onto the hand head's reviewed spot kept the mark (FW-1), and a hide recorded through Mark reviewed was not hand
  work (FW-2). One fix wave answered them and 17 smaller items (`4c10be2`..`47de50a`); its scoped re-review found every
  item addressed and nothing new above Minor. Counts at `47de50a`: unit 1529/1529; smoke-resegment 35/35; smoke-bundle
  a 19/19, b 24/24, c 38/38, d 51/51, e 9/9; smoke-studies 309/309; smoke-levels (dom) 202/202; smoke-persist 46/46 then
  60/60.
- **2026-12-13, Task 12 Step 2 (the owner's copy, read-only).** Library 2300 films, 0 annotation files, 140 failed
  (44 in the bundle). Bundle 478 entries, 384 records, 367 with hand levels (347 moved or placed, 20 hides only), 0
  model-sourced hides (FW-2 changes nothing here). Plan: 384 to merge (base local 366, none 13, bundle 5), 94 flags
  only, 0 add, 0 skip, 0 conflicts, 0 `bundleLevelsRefused`, 0 unsaved; `markLost` 186 (169 with hand levels, 17
  without), 194 kept, 4 never reviewed. Prompt: `Import from 478 annotated or flagged for delete_CJW_12-4-26: 384 to
  merge · 94 flags only.` These replace §9's 384 / 94 / 45 / 18.
- **2026-12-13, rehearsal before the gate.** On a second copy, the real import through the UI and a same-model
  Re-segment of 30 merged films, checked by four independent read-only verifiers (counts only, no screenshots). Toast
  `Imported 0 studies, merged 384, flagged 94, skipped 0 · 186 back in To Review`. Every one of the 3656 hand levels is
  in its annotation file exactly; 3651 are shown exactly, and the other 5 (2 films) are outside the film's region (see
  below). 2223/2223 untouched levels are this library's new-model levels (none fell back to the old model). Flags, 52
  comments and 384 `saved_at` dates arrived as planned, with nothing changed outside the plan. The same-model
  Re-segment changed no hand level, no annotation file and no mark (12/12 kept); the 5 films that failed on
  2026-12-12 failed again with the same reason and kept their hand levels. Found, all by the approved rules: on 9
  merged films the bundle's explicit Full spine region gives way to this library's Auto (HW14), so on 2 of them 5
  hand levels stay in the file but are not shown until Region is set to Full spine and the film is segmented again.
  That is put to the owner at the gate.
- **2026-12-14, owner's gate.** Found at the hands-on test: the planner took a bundle entry's `prediction.json` as
  "the bundle's model result" whenever the file was there. 5 of the 478 entries are films placed by hand in the bundle
  (no prediction id, no model record) whose folder still carries an old run's sidecar (another prediction id; one run
  empty, four cervical runs on lumbar films). With Model results from the bundle ticked, those 5 films lost this
  library's new-model result to the stale run (its image, mask, qc and prediction id); their hand levels and marks
  came through, the outline under them did not. Fix (owner: "only use model results a film actually shows"; HW13
  "the bundle film has one" now says so): in `planMatched` the sidecar counts only when the bundle's study names it
  (`predictionId` equal, absent read as null on both sides, as P16 reads this library's) and the study is not placed
  by hand, and every decision and read there uses that result. So the 5 films keep this library's base with no
  prediction placed and no prediction id patched; a film with no result here takes no base rather than the old run.
  The add path is unchanged (an added film comes whole, its folder's files with it). Commits `77c7325` (fix),
  `ef9f1e7` (4 tests: ticked over a film's own result, a sidecar of another id, no result here, the control),
  and this one. Counts: unit 1533/1533 (was 1529; the 3 new tests failed on the base before the fix, the control
  passed); smoke-bundle a 19/19, b 24/24, c 38/38, d 51/51, e 9/9. Not re-run: the owner's dry run (its base
  counts, local 366 / none 13 / bundle 5 at the default options, may move). The 5 films already imported into the
  test copy still hold the stale run, and the fix does not repair them: a fresh copy, or re-segmenting them, is the
  way back (not tried).
- **2026-12-14, owner's gate: result.** The owner ran the branch from source (before the fix, `91f6abc`) on a copy of
  their library (2300 films, re-segmented with the 1.9.1 models on 2026-12-12) and imported the 2026-12-04 bundle (478
  films; 384 with label records, 367 with hand levels) with all five boxes ticked, Model results from the bundle
  included. They found a film that read Reviewed but showed no segmentation: the bug in the bullet above (5 films placed
  entirely by hand in the bundle took an old run's `prediction.json` the film never showed as their model result,
  replacing this library's new result; their hand levels and marks came through, the outline under them did not).
  Fixed by `77c7325`, tests `ef9f1e7` and `49ad268` (the second from the fix's independent code review, which approved
  the fix), docs `a7c5771`; unit 1533/1533 and smoke-bundle a 19/19, b 24/24, c 38/38, d 51/51, e 9/9 at `ef9f1e7`. In
  the test copy the owner then re-segmented those 5 films with Re-segment: file reads confirm new model results, hand
  levels and Reviewed marks kept, and the annotation files' `saved_at` unchanged (the bullet above's "not tried" way
  back, now tried). The owner did not re-test the import after the fix and chose to release ("let's just move to
  release"). A read-only dry run of the fixed planner on a fresh copy of the library (the bullet above's "not re-run"):
  default options 384 to merge (base local 366, none 13, bundle 5, the same as on 2026-12-13), 94 flags only, 0
  skipped; 194 stay Reviewed, 186 go to To Review, 4 never reviewed. With Model results ticked: base bundle 244, local
  127, none 13; 377 stay Reviewed, 3 go to To Review, 4 never reviewed. Flags arrive on all 478 films (`94 flags only`
  counts the films with no annotation file). Put to the owner and kept as they are, named in the release notes' limits:
  (a) an explicit region set in the bundle (e.g. Full spine) is not taken over a film this library already holds: 9
  films in the owner's bundle, on 2 of which 5 hand levels stay hidden until Region is set and the film is segmented
  again (the levels stay in the annotation file; the rehearsal's finding, HW14); (b) the closing toast's `N back in To
  Review` also counts films never reviewed in this library (M-FR-9); (c) an import of 384 films takes about 13 minutes
  (rehearsal: 768 s), because every merged film with hand levels is measured again and every annotation file
  rewritten, even when the bundle's own result is the base and its levels are unchanged (reusing the bundle's numbers
  is planned later). Not run: a packaged build or installer, macOS, a GPU run of this branch, the owner's re-test of the
  fix, an import into the owner's real library.
- **2026-12-14, release 1.10.0 (Task 13).** `git fetch origin --tags`: the latest tag is still `v1.9.1`, `origin/main`
  still `34b2ffa`, so no rebase. The release commit `chore: release 1.10.0`, on `49ad268`: `package.json` and
  `renderer/data/version.js` at 1.10.0 (there is no `package-lock.json`), a `## 1.10.0` section in `CHANGELOG.md`,
  `docs/releases/1.10.0.md`, the dated head paragraph in `CLAUDE.md` (and 1.9.1's marked released: PR #92, merge
  `34b2ffa`), Task 12's and Task 13's ticks and this Ledger. Unit 1533/1533 on the release tree, `test/version.test.js`
  included; no smoke suite re-run (no code change since `49ad268`). Nothing pushed: the push and the release PR (Step 4)
  follow; merging it to `main` with a merge commit publishes v1.10.0.

#### Rulings made during execution (39)

- [Pre-flight] Ruling: every finding is adopted with the verifier's better_ruling where given (else the proposed one), with these choices — spec binds, plan amended before Task 1, briefs regenerated — cost if wrong: a re-amendment.
- [Pre-flight] Ruling F-S2-5 vs F-PA-2 (head names in the HW11 line and toasts): F-PA-2 wins. Codes stay stored as codes (qc.review_moved.codes ['FH1']); every display (Task 3's reviewMovedText, Task 6/7's rerunToastText, any batch text that names codes) joins rowName(code), so a head reads 'Head 1'. Task 6's pin becomes 'Re-run moved Head 1 since the review — check it'. — why: 'FH1' is an internal code the owner never sees elsewhere; the editor's rows say 'Head 1'. — cost if wrong: one string change across three texts.
- [Pre-flight] Ruling F-S1-4: recordHeadModels gets a direct test in test/label-record.test.js (where it lives); Files list gains level-editor-wiring.test.js and hand-merge.test.js; levels.js note gains headsInStep.
- [Pre-flight] Ruling F-S1-5: Task 2 exports levelPoints(code, geometry) -> [x, y][] from levels.js (built on pointsOf; absent parts skipped; a head gives its centre only); frameFits uses it.
- [Pre-flight] Ruling F-S1-6: panel test pinned to test/status.test.js.
- [Pre-flight] Ruling F-S2-1: rerunToastText and its tests move into Task 6 (data/batch.js and test/batch.test.js join Task 6's Files); Task 7 consumes it.
- [Pre-flight] Ruling F-S3-6: Task 11 makes two commits (docs: at Step 1, test: at Step 4) — an explicit exception to one-commit-per-task.
- [Pre-flight] Ruling F-PA-3 / F-S3-7 / F-PB-8 (Task 12 dry run): step 2 builds planImport's inputs exactly as importBundleFrom does (value->record mapping, labelPath-rejected name -> damaged, localFacts only for hasModelResult or manual landmarks with matching predictionId, unsaved via hasUnsavedEdits with held false). No new helper.
- [Pre-flight] Ruling F-PB-3: Task 10 drops a merge only when its action was in actionsToPlace and its id is missing from result.placed; applyImport gates adds by placedIds and merges by `merged` only; Task 9 gains the action-less merge test.
- [Task 2] Ruling: `rekey` holds an entry per hand head only ({} with none); every consumer (Tasks 6, 9, 10) maps with `rekey[code] ?? code` — matches the brief's "maps each hand head's" — cost if wrong: a consumer reading rekey[code] directly gets undefined; carried into those dispatches.
- [Task 2] ⚠️1 smoke seeds without `image` (smoke-studies.mjs:1853, :2088) read as 'not a label record' under recordProblem — Ruling: not a gap. Those seeds feed only the flag-sync path (withRecordFlags), which never calls recordProblem; the plan (Task 9, plan line ~1558) already rules "recordProblem is never loosened to make an old fixture pass". Carried to Task 11: any smoke seed that reaches recordProblem (re-run, Re-segment counts, import) must carry an image block. — cost if wrong: a smoke failure in Task 11, fixed there.
- [Task 2] Minor 2 (unknown-source edited/manual entry refused as no usable geometry): Ruling: keep — P4's intent, hand work never dropped silently.
- [Task 2] Minor 3 (image check before hand-geometry check): Ruling: keep — only a doubly-broken file's reason text differs.
- [Task 3] ⚠️ Reset to prediction drops review_moved — Ruling: accept. Reset is a deliberate act that replaces the very levels the line names; the film stays unreviewed (status Segmented, still not reviewed). — cost if wrong: one qc key carried through resetToPrediction.
- [Task 3] ⚠️ the line feeds imageConfidence (lumbar badge 'Review recommended') — Ruling: accept. It is a review reason; the badge agrees with the film being in To Review; no measurement is fabricated. — cost if wrong: exclude REVIEW_MOVED in confidence.js.
- [Task 5] Task 5: implementer DONE_WITH_CONCERNS 6597ae7 (unit 1409/1409); concerns: 9 ids for 10 studies so one test uses one film; extra cases inside named tests; deleted-during-write -> file removed + skipped 'changed' (brief named no status; Ruling: accept — the study is gone, the caller must not set labelFile — cost: a different reason text); fresh name accepts any read regardless of expect (brief's exception).
- [Task 5] ⚠️ fresh-name file flags could go stale if a flag change lands between write and the caller's labelFile patch — Ruling: not reachable. Task 6 rewrites only `file: current.labelFile, expect: 'present'` (never a fresh name); the import holds the import lock, under which setStudyFlags refuses (studies.js:1202-1204). — cost if wrong: one stale flag list in a new file until the next flag sync.
- [Task 5] ⚠️ replaceLabelRecord has no demo guard — Ruling: not reachable. Demo studies never get a labelFile (saveLevelEdits refuses demos, level-editor.js:433), Task 6 rewrites only when labelFile is set, and bundles match real films only. Carried to Task 6's reviewer as a check. — cost if wrong: a demo's file written.
- [Task 6] Ruling (I6-1, brief silent): the interactive run shows ONE closing toast when both exist: `${rerunText} ${notice}`, where notice is the exact sentence today's code toasts (persistence-off: 'Studies are not being saved this session, so the segmentation images were not stored.'; sidecar failure: `Saved the measurements, but ${warning}`). When rerunToastText is null, today's notice toast stands alone, unchanged. The re-run text goes first so the toast never starts with 'Could not' and ends on the failure. — cost if wrong: one string order.
- [Task 7] Ruling: 'N annotation file(s) not updated' = singular/plural agreement — the plan's '(s)' is shorthand; the app agrees counts elsewhere. — cost if wrong: one string. Task 7 reviewer: a0004732816ea7207 (opus) on review-22070b3..616d625.diff
- [Task 9] Task 9 review split by file (204 KB diff): part A hand-merge.js a4a973267bbac5826 (opus), part B bundle.js ae1e081f68446bf73 (opus), both on review-8c236ef..6250701.diff. Ruling: two disjoint-scope reviewers, not duplicate seats — one reviewer cannot hold a 204 KB diff in one pass.
- [Task 9] Important I9-A1: P13's elimination and multi-candidate logic are not guarded — four mutations (study circles alone [the forbidden rule]; not removing shown heads' own circles; two-left → first; multi-candidate → first candidate) pass all 140 tests. Ruling: the code stands (reviewer verified it correct by probing); add discriminating tests — the reviewer's two verified cases (out-of-step local side, base [[320,505,48],[300,500,50]], local study [[305,500,48]], bundle FH1 hidden [300,500,50] with bundle study [[320,505,48]] → conflicts [], from {FH1:'local',FH2:'local'}; no base, local FH1 hidden with study [[300,500,40]], bundle FH1 manual [298,500,40], FH2 manual [102,500,40], choice 'library' → FH1 hidden and FH2 [298,500]) plus one each for 'not removing own circles' and 'two left → unknown'. — cost if wrong: none (tests only).
- [Task 9] ⚠️ interpretation 9 (unknown-femur shown heads pair by their own circle, :472) — Ruling: own circle. The brief's literal text pairs "the unknown shown heads"; their femur is unknown precisely because their references matched no base circle, and their current positions are what the person placed. — cost if wrong: a rare mis-pair surfaces as a named conflict (the choice keeps one).
- [Task 9] Spec ❌ (minor): the 'without the bundle's levels' clause is capped at five names + ', …' (bundle.js:661-668, :687); the brief writes it uncapped. Ruling: keep the cap — it matches 'not merged', and a 339-film bundle would otherwise give an unreadable toast — cost if wrong: one helper call.
- [Task 9] Important I9-B1 (plan-mandated, step 6 wording): with Model results ticked, a repeat import erases the HW11 line (bundle.js:461-462 falls back to qcBase.review_moved; a bundle base's qcBase is entry.model.qc). Ruling: the merged film's review_moved is (a) when a mark is lost this import, the new {by:'import', codes} line — except that when the local film already carries a line with the same `by` whose codes include every newly computed code, the local line is kept (also closes Minor B1, the both-marks-failed narrowing); (b) when no mark is lost and the film ends unreviewed, local.qc?.review_moved ?? null for every base; (c) when it ends reviewed, none. — spec HW11/HW15 (a repeat import is a no-op) bind; step 6's wording is the plan's slip — cost if wrong: a reason line differs on a repeat import; hand work unaffected.
- [Task 9] Important I9-B2 (plan-mandated, a gap in step 9): a reviewed calibration in the bundle is dropped silently when nothing else differs (skipped 'already in the library'). Ruling: step 9's unchanged test also counts 'the bundle's reference would be placed (bundle.js:442's condition) and is not deep-equal to local.calibration' as a change, so the film merges and places it; a repeat import is then unchanged. — the approved design's call 5 ('a bundle's manual ruler scale comes in when your film has none') binds — cost if wrong: one extra merge per such film.
- [Task 9] Out-of-scope (re-review): plan Task 9 step 6 (plan:1476) still states the superseded `reviewMoved is qcBase.review_moved ?? null` — Ruling: I9-B1's rule supersedes it; Task 10's dispatch says item.reviewMoved is authoritative and is never recomputed. Plan text left as is (the ledger is the record).
- [Task 10] Ruling: a merge whose action was sent but not placed is named 'its files could not be placed' and counted as not merged (not 'malformed') — the brief requires a name and pins no text; the wording matches the run's other reasons — cost if wrong: one string.
- [Task 10] Important I10-1 (plan-mandated: the brief puts today's S28 lost-id rule at step 4): the lost-add check (studies.js:1454-1456) now runs minutes before the one state change (1493), with writeMerges' awaits between; workspace.js has no import guard and allocates ids by nextId(state.studies) (:73), so a Workspace load during the write pass can take an add's planned id and applyImport appends it too — two studies, one id. Ruling: recompute taken/lost from getState() inside the step-6 synchronous block, just before applyImport, filtering lost adds out of placedIds there (the step-4 check may stay); extract it as a pure helper in import-merge.js with a unit test; S28's naming and orphan semantics unchanged. — spec PB4 + S28(a) (no two studies share an id) bind; the brief's step placement is the slip — cost if wrong: none (today's guarantee restored).
- [Task 10] ⚠️ a film whose annotation file was written but whose patch was then dropped (step 6 'changed during the import', or a throw before the state change) keeps the rewritten record while its study stays — Ruling: accepted as a third documented limit in docs/bundles.md (Task 11). Reachable only through the backstop paths, which P19's refusals (Edit, Save edits, Mark reviewed, Re-run, selects, Calibration, batch/delete via barBlocked) make near-unreachable; importing the bundle again repairs it (the local record then holds the bundle's hand levels and the merge goes through). — cost if wrong: one more record backup in main.js later.
- [Task 11] ⚠️ owner's case pinned in two halves in the smoke (d1 hand L2 arrives over a shared model result; d3 re-segmented L3 inferred, not read) — Ruling: the combination is pinned at the unit level: test/bundle.test.js:986 'a hand level on one side only is taken from that side' (re-segmented local base moved L4 +30, bundle hand L2 arrives, L3 source 'model' from the base, projection shows both) plus Task 2's mergeLevels tests; Task 12's dry run checks the owner's real numbers. Smoke strengthening is M11-B1.
- [Final review] FW-1 (merge-correctness-1, confirmed Important; was M3-3): headsStayed removes hand circles from `shown` but not from `reviewed`, so an untouched head that moves any distance onto the hand head's reviewed spot keeps the mark (19 px and 199 px reproduced). Ruling: fix — also remove from `reviewed` each circle equal (1e-6) to a hand circle, at most one per hand circle, leftover allowance = hands not found there; the verifier checked this fix keeps all suites green. — cost if wrong: none.
- [Final review] FW-2 (hand-work-safety-1, confirmed Important): a committed hide recorded with saved:null (Mark reviewed's writeReviewRecord, and Save edits after a restart) is written not_placed/model or not_visible/model, which isHandEntry does not count, so a re-run or import brings the level back. Ruling: fix on the READ side if it is safe — a record entry with source 'model', no geometry and state not_placed/not_visible is hidden by hand (it covers records already written, including the Dec-4 bundle's, which 1.8.0 wrote) — after confirming no other writer produces that pair for anything but a hide; keep hasCommittedEdits consistent; else fix the write side in openEditor for both writers. Test: committed hide, Mark reviewed, re-run → level stays hidden; and the same through an import. — cost if wrong: a level the person never hid stays hidden (visible in the editor's list as hidden, restorable).
- [Final review] Ruling (reverses the Task 9 part B ruling): the 'without the bundle's levels' clause names every refused film, uncapped, like skipSummary — the refused films' bundle hand levels are lost to a re-import, and past five names the person cannot find them; the skip clause beside it is already uncapped. — cost if wrong: a long toast on a systematic refusal.
- [Final review] merge-correctness-2 (partly/Minor, owner-level design question): a re-run of an unreviewed film clears its review_moved line (HW11 'and so does the next run's result'), so films the import sent to To Review leave it after an in-place Re-segment before anyone checks them. Ruling: keep per the approved spec (HW11, the spec's §8 test list, SP-9161); raise it with the owner at the gate as a design question. — cost if wrong: To Review loses films nobody checked after a re-run.
- [Final review] concurrency-state-1 (partly/Minor): the import's close refusal has no way out if an await stalls. Ruling: part 1 of its fix only (a timeout on main.js's /measure fetch, as /processors has); the bounded-refusal part is deferred (M-FR-1). — cost if wrong: a stalled placement read can still trap the window.
- [Final review] Concern: flagsRefusal keeps its period (released 1.8.0 text, title and toast; sibling 'Wait for the delete to finish.' too). Ruling: keep — a released text used as both title and toast; FW-11's rule applies to the new texts. — cost if wrong: two periods.
- [Final review] Concern: FW-2 read side — a C7 reduced to its centroid only, then marked reviewed with no record (not_placed/model, no geometry), now reads as hidden (before: the model's C7; both lose the centroid edit). Ruling: accept — the path needs a committed centroid-only C7, a lost stash and Mark reviewed with no record; HW8 is extended by ruling and the docs say so. — cost if wrong: such a C7 is hidden after a re-run (restorable in the editor).
- [Rehearsal] Ruling: the region finding (1) goes to the owner at the gate as a design question (keep the bundle's explicit region choice?), not a fix wave — it is the approved HW14 behaviour, nothing is lost from the annotation file, and recovery is two steps per film. — cost if wrong: 2 films show fewer hand levels until re-run under Full spine; 9 films' region choice must be set again.

#### Deferred minors (72)

- [Task 1] mid-file `import` statements in test/levels.test.js:~1990 and test/predictions.test.js:~283 — hoist to top.
- [Task 2] M2-1 duplicated circle helpers in hand-merge.js (sameDisc/SAME_EPS vs sameGeometry; slotDisc vs circleFrom; discOf; centreDistance) — use sameGeometry and one exported slotDisc
- [Task 2] M2-4 module header says "never shares" but withHeadOrigins returns entries by reference — say "never mutates"
- [Task 2] M2-5 add a headsInStep assertion for an edited head with null modelCircle (legacy record → out of step).
- [Task 3] M3-1 no test pins hasCommittedEdits' study-heads-vs-record-heads half (hand-merge.js:389) — add the reviewer's probe case (study [[15,140,5],[20,140,5]], record FH1 edited [15,140,5], old model [[10,140,5],[20,140,5]] → false)
- [Task 3] M3-2 head sets compared whole: a re-run that kept a hand FH1 but could not rewrite the file reads unsaved (fails safe; skipped until saved) — consider one-to-one pairing with |S| >= min(|M|,|R|)
- [Task 3] M3-3 (plan-level) review test loose when a model head moves onto the reviewed hand head's spot — consider removing from B any circle equal to a hand circle **(fixed as FW-1)**
- [Task 3] M3-4 test/hand-merge.test.js:3 header comment over line width.
- [Task 4] M4-1 (PRIORITY, data-adjacent) settle-prediction-backups handler (main.js:416-426): dedupe each list and never discard an id restore handled — a duplicate restore id unlinks the original it just put back, and an id in both lists whose restore failed loses its only backup **(fixed in the final wave)**
- [Task 4] M4-2 test/bundle-io.test.js:675 stale comment "the renderer never sees a sidecar"
- [Task 4] M4-3 api.test.js prefix strip tested on one wrapper only
- [Task 4] M4-4 report pasted counts only, not output. **(report only)**
- [Task 5] M5-1 no direct test of the fresh-name guard when the study gains a name during the window (add a T2 row: studyLabelFile null, study names `file` during the read → skipped)
- [Task 5] M5-2 T6's second half encodes an outcome the app would not produce (static read stub) — comment it or read from the last save and assert CHANGED
- [Task 5] M5-3 fresh-name exception ignores expect/savedAt (studyLabelFile null + expect 'present' overwrites) — optionally skip that combination
- [Task 5] M5-4 case-insensitive lookup now in three places (level-editor.js:655-658, :400-403, :584-587) — fold onto fileNamedByStudy.
- [Task 6] M6-1 damaged-file return (analysis.js:441-455) skips the post-await preflight — run preflight() before it.
- [Task 6] M6-2 labelFile captured before the step-1 awaits and never compared with current.labelFile — treat a change as superseded.
- [Task 6] M6-3 decoded images not closed on a synchronous throw in the merge block (analysis.js:553-575) — wrap like the measure call.
- [Task 6] M6-4 the Calibration screen calls rememberCalibration on every image open / calibrationchange, so during an import opening an image toasts 'Wait for the import to finish.' and shows a scale as applied that was not remembered — the brief says opening stays allowed.
- [Task 6] M6-5 'The annotation file was not updated: its annotation file could not be written.' repeats itself (rerunToastText + Task 5's REWRITE_FAILED) — needs a text ruling at the final wave. **(fixed in the final wave)**
- [Task 6] M6-6 test gaps in hand-work-run.test.js: delete/re-add during the measure or facts await; view/region change or deletion during the label read; running + runStage 'Updating the annotation file' during the rewrite; a run-level edited (moved) head whose model heads come back swapped.
- [Task 6] M6-7 segmentStudy ~450 lines (analysis.js 1811) — consider extracting the merge+review block.
- [Task 7] M7-1 planResegment (data/batch.js:71) drops regionRunReason films silently (unreachable today; cervical.js:36 returns null) — add a title clause or a comment.
- [Task 7] M7-2 test/batch.test.js:366 `seg` helper drops overrides (brief's own helper).
- [Task 8] M8-1 countResegment does not await labelWritesIdle() before readLabelRecord (the run core does) — prompt counts only.
- [Task 8] M8-2 countResegment has no outer guard; an odd-store throw leaves the prompt on COUNTING_TEXT (Cancel works) — wrap per-film body, count as damaged, or .catch and withdraw.
- [Task 8] M8-3 askToDeleteSelected (~937) and askToSetRegion (~946) do not clear confirmingResegment (unreachable today).
- [Task 8] M8-4 a film with unsaved edits AND hand levels counts in both handFilms ('kept') and unsaved ('will be skipped') — brief's literal rule; consider excluding unsaved films from handFilms. **(fixed in the final wave)**
- [Task 8] M8-5 Re-segment disabled during an export (flagsBusy) while Segment is not — intended by the brief.
- [Task 9] M9-A1 P15 "newer" in two places (hand-merge.js timeOf/bundleIsNewer vs bundle.js savedAt/bundleSavedLater) — export one, drop the other.
- [Task 9] M9-A2 overflow "shown before hidden" rank (:563) has no deciding test.
- [Task 9] M9-A3 test/hand-merge.test.js header lists only Tasks 2–3.
- [Task 9] M9-B1 (folded into I9-B1's ruling) both-marks-failed second import narrows the line. **(closed by ruling I9-B1)**
- [Task 9] M9-B3 step 9 compares comment === localComment unnormalized (bundle.js:477) — a spurious merge that only trims; compare against normalizeComment(localComment).
- [Task 9] M9-B4 sameHandLevel duplicated (bundle.js:312, hand-merge.js:421); savedAt/bundleSavedLater restate timeOf/bundleIsNewer (= M9-A1).
- [Task 9] M9-B5 one film can show two names in one toast (bundleLevelsRefused uses local.fileName, skips use the bundle study's name) — only for digest matches under another name.
- [Task 9] M9-B6 laterMark (:337-340): an unparseable first date is never replaced by a parseable later mark.
- [Task 9] M9-B7 test gaps — no frame-guard refusal under a bundle base; no repeat-import test for a film reviewed here (covered by I9-B1's fix); bundle.test.js:1532 tautological labelFile assert; the all-zero importPromptText case dropped (an empty plan yields 'Import from b: .' — Task 10 must keep the nothingToImportMessage guard: carried into Task 10's review).
- [Task 9] M9-B8 planMatched ~165 lines; the base table could be a helper.
- [Task 9] M9-B9 an unknown base image size names a refused bundle 'outside the image' (wrong reason; damaged sidecars only).
- [Task 9] M9-R1 a calibration-only merge with a local record rewrites the annotation file with unchanged content (writeRecord true, local savedAt) — harmless.
- [Task 10] M10-1 import-merge.js:126-136 try also wraps measureRequest/measuredGeometry/result.measurements — a local TypeError message becomes the toast reason; keep the error's own message only for the measure rejection, 'it could not be merged' otherwise. (Note: 'never show an error's own message' — check what reason text the measure rejection shows.)
- [Task 10] M10-2 studies.js:1379-1380 docblock says a rejection 'before step 4' is toasted as is; both rejections now come from step 4 and reach the backstop sentence. **(closed)**
- [Task 10] M10-3 studies.js:1440 restates import-merge.js's backedUp rule inline; export and reuse.
- [Task 10] M10-4 the bar reads 'Merging N of N…' through backup and placement (cosmetic; long only with many adds).
- [Task 10] M10-5 docs/bundles.md names the new ways to reach the calibration-left-on-disk limit (a failed record write, a film changed during the import). **(closed in Task 11 docs)**
- [Task 11] M11-B1 no smoke merge check reads an untouched level's geometry over a re-segmented library (assert studyBody(Y,'L3') in d3, or a newer predictionId in d1).
- [Task 11] M11-B2 d4 cannot tell 'placed then put back' from 'never placed' — watchProgress and assert 'Writing 1 of 1…' was seen.
- [Task 11] M11-B3 HW15 smoke only for default options — the Model-results-ticked repeat is pinned by the unit test bundle.test.js:1398.
- [Task 11] M11-B4 smoke does not drive the Re-segment batch's damaged-file path — pinned by unit tests batch.test.js:488, :552-554.
- [Task 11] M11-B5 smoke-bundle d3 close.toast reads the store toast without clearing it first (setState({toast:''}) as phase e does).
- [Task 11] M11-B6 phase d helpers duplicate phase a's inline fixture.
- [Task 11] M11-B7 phase c's merged-record check no longer compares image/schema/app_version.
- [Task 11] M11-A1 bundles.md:179 'gets its own stored result back' → 'keeps its own stored result' for an unplaced merge (atomic copy; restoreIds skips unplaced ids).
- [Task 11] M11-A2 bundles.md:236, :240-241 'else none … reads Hand-placed' and 'drops its model record' hold only when a hand level shows.
- [Task 11] M11-A3 bundles.md:183-185 'nothing is applied' — the same part-way toast follows a throw after the state change (settle, flag sync) when merges are applied.
- [Task 11] M11-A4 bundles.md:277 I9-B1 sentence omits: a merge that ends Reviewed drops a carried line; a covering line is kept only with the same `by`.
- [Task 11] M11-A5 no short how-to for the owner's workflow (unzip into a permanent folder; import before Save edits/Mark reviewed on those films; leave Model results unticked to keep the re-segmented results). **(fixed in the final wave)**
- [Task 11] M11-A6 tools/smoke/README.md does not say smoke-studies must run on launch.mjs's default profile (smoke-studies.mjs:1627 hardcodes its labels folder).
- [Task 11] M11-A7 'damaged' means two things in bundles.md (unreadable record → malformed entry; parseable record failing recordProblem → levels refused).
- [Task 11] M11-A8 CLAUDE.md /measure line undersells full-spine qc (cervical, lumbar, global_sva subrecords).
- [Task 11] M11-R1 level-editor.md 'every level placed by hand' ignores a hand level exactly on the model's position (segmented) and a hidden one (not_visible).
- [Final review] M-FR-1 the close refusal's bounded-refusal part (concurrency-state-1 fix part 2).
- [Final review] M-FR-2 merge-correctness-4 — with one base circle a hidden head can claim it and the film shows no head (backend returns 0 or 2 circles; older stored results only).
- [Final review] M-FR-3 regressions-rules-tests-1 — a film with committed edits, no annotation file and no stored result can never be re-run, and the toast's advice is a dead end (pre-1.1.0 edits or a cut-short session with a missing sidecar).
- [Final review] M-FR-4 a committed centroid-only C7 recorded through Mark reviewed with no record reads as hidden after a re-run.
- [Final review] M-FR-5 studies.js:910's comment and docs/ROADMAP.md:303 still say a single-row delete is allowed during a batch; FW-8 now refuses it for a queued or running film (plain Segment batches too).
- [Final review] M-FR-6 FW-4 gap for failed films — a failed film still showing an earlier result whose stored result is missing or not its own, matched by a bundle entry with no stored result and a record to write, still merges over base 'none' and rewrites its file with nothing placed (FW-4's predicate is hasModelResult, which excludes failed films). Not reachable in the owner's fresh library (failed films have no geometry).
- [Final review] M-FR-7 study-flags.js:75 still says 'The label record could not be updated…' (outside FW-12's scope).
- [Final review] M-FR-8 final-fix-report.md says the unsaved tests read through handLevels; they read recordLevels (code consistent either way).
- [Final review] M-FR-9 the toast's 'N back in To Review' counts films that were never reviewed in this library (fresh-library import); wording could say 'N in To Review'.
