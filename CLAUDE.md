# Spine Contour

**2026-12-14 release 1.10.0 (hand work survives re-runs and imports; release PR open, not merged):** branch
`claude/hand-work-reruns` (worktree `.claude/worktrees/hand-work-reruns`) off `main` @ `34b2ffa` (v1.9.1), built
subagent-driven by plan `docs/superpowers/plans/2026-12-12-hand-work-reruns-import.md` (Tasks 1–13; its `## Ledger`
holds the rulings, 72 deferred minors, the counts, the dry runs, the rehearsal and the gate) from spec
`docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md` (HW1–HW26). Every run (Re-run, the run card, RUN
WITH MARKS, Segment and the Find tab's new **Re-segment N selected**, which asks first after counting hand-edited
films) reads the film's annotation file, keeps each level moved, placed or hidden by hand, takes every other level from
the new model, measures once and rewrites the file with `saved_at` kept; the pure merge is
`renderer/data/hand-merge.js`, the run core `segmentStudy` in `renderer/screens/analysis.js`. A bundle import merges a
film the library already holds level by level over one model result (five boxes and a conflict choice;
`renderer/data/bundle.js` `planImport`, the confirm's passes `renderer/data/import-merge.js`), instead of B4's
newer-wins whole replacement; a reviewed film keeps its mark only while the levels nobody edited stay within 2 px, else
To Review with the free-form `qc.review_moved` line. No record, store or bundle schema change. Counts: unit 1533/1533
(1529 at the fix wave `47de50a`); at `47de50a` `smoke-resegment.mjs` 35/35, `smoke-bundle.mjs` a 19/19, b 24/24, c
38/38, d 51/51, e 9/9 (again at `ef9f1e7`), `smoke-studies.mjs` 309/309, `smoke-levels.mjs` dom 202/202,
`smoke-persist.mjs` 46/46 then 60/60. Rehearsal on a copy of the owner's re-segmented library (2300 films, the Dec 4
bundle of 478): merged 384, flagged 94, 186 back in To Review, 768 s, every one of 3656 hand levels in its file. The
owner's gate (2026-12-14, all five boxes ticked) found 5 hand-placed bundle films whose stale old-run `prediction.json`
replaced this library's result under Model results; fixed by `77c7325` (tests `ef9f1e7`, `49ad268`, docs `a7c5771`;
the bundle's result is the base only when its study names it and the film is not hand-placed), reviewed; the owner did
not re-test and chose to release. Kept as told: an explicit bundle region does not replace this library's (9 films, 5
hand levels hidden on 2), the toast's `back in To Review` counts never-reviewed films (M-FR-9), 384 films take about 13
minutes. **Not run:** a packaged build or installer, macOS, a GPU run, the backend suite (no backend change), the
owner's re-test of the fix, an import into the real library. Merging the release PR to `main` with a merge commit
publishes v1.10.0.

**2026-12-10 release 1.9.1 (PR #91, fine-tuned lumbar and cervical landmark models; RELEASED as v1.9.1: PR #92, merge
`34b2ffa`):** branch `ccr-88de433a-g0oqe2` restarted from `main` @ `baecedb` (v1.9.0), with PR #91's single commit
`921de56` (from `mjayasur/Spine-Contour-region-research` `hrnet-finetune`) merged in unchanged by a merge commit, then
`7b2c566` (a test fix) and the 1.9.1 release commit. PR #91 swaps `backend/weights/hrnet_landmarks.pt` (`2cc7f79…` ->
`d5a0cb9…`) and `backend/onnx/cervical_anatomical_hrnet.onnx` with its sidecar (checkpoint `f2bb9e48…` -> `5222c134…`,
still labelled epoch 16, four export parity checks); no code changes. Both CI jobs failed on
`test_checkpoint.py::test_hrnet_landmark_checkpoint_loads_and_emits_twenty_two_heatmaps`, which pins the checkpoint's
`epoch` (1, now 12) after the model had loaded; `7b2c566` updates it. Read without torch (a restricted unpickler,
nothing executed), the new lumbar checkpoint's `finetune_config` says: initialised from `2cc7f79…`, 16 epochs, lr 1e-5,
sampling 40% original, 22% annotated lumbar, 22% annotated full-spine, 16% Astra pseudo-labels, no selection rule; its
`validation` block and `val_px` are byte-identical to the previous checkpoint's (copied, not re-measured), so the test's
`misses == 0` assertion checks copied numbers. The PR gives no accuracy figures; the release note says all of this. Unit
1328/1328 (no desktop change). Not run here: backend pytest (no torch in this container), the smoke suites, anything on
real films. The release PR #92 was merged to `main` with a merge commit (`34b2ffa`, tagged `v1.9.1`), which published
v1.9.1 and carries PR #91's commit `921de56`.

**2026-12-10 release 1.9.0 (PR #89, the fine-tuned region detector and a wider neck crop; RELEASED as v1.9.0: PR #90,
merge `baecedb`):** branch `ccr-88de433a-g0oqe2` restarted from `main` @ `5df84e0` (v1.8.0), with PR #89's single commit
`7304e6f` (from `mjayasur/Spine-Contour-region-research` `region-detector-finetune`) merged in unchanged by a merge
commit, then the 1.9.0 release commit. PR #89 replaces `backend/onnx/crop_detector.onnx`, the two-class YOLO26-s that
since 1.7.0 routes every Auto detect film and frames the full-spine crops, with fine-tuned weights (same size and
format; `crop_detector.json` unchanged), now tracked in Git LFS (`.gitattributes`; the old 38 MB plain blob stays in
history), and widens `full_spine.CERVICAL_CONTEXT` from 1.3 to 1.4 (the four square neck crops of `cervical_windows`).
The PR carries no training notes, routing accuracy or measurement comparison; the release note says so, and the README's
accuracy figures predate this detector. The merged tree equals PR #89's head (its Windows and macOS checks passed). Unit
1328/1328 (no desktop change). Not run here: backend pytest, the smoke suites, anything on real films. Merging the
release PR to `main` with a merge commit publishes v1.9.0 and marks PR #89 merged.

**2026-11-17 release 1.8.0 (flags on films, with PR #85 and PR #86; RELEASED as v1.8.0: PR #88, merge `5df84e0`):** on the owner's
instruction ("make a pull request and combine the other pull requests 86 and 85") the flags branch `claude/study-flags`
(next paragraph; tip `8d2923d` before this) took Michael's two open pull requests by merge commits, so merging the release
PR marks both merged: PR #85 (`mjayasur/claude/readme-refresh`, head `6e50273`, the README rewrite; one conflict, the old
download paragraph, resolved to his side with the flags text kept in its Parameters block) as `e2d91e5`, and PR #86
(`mjayasur/claude/bulk-set-region`, head `fff3c22`, **Set region of N…** on the Find bar: `renderer/data/region-change.js`,
`confirmingRegion` in `renderer/screens/studies.js`) as `f40d98e`. Both pull requests predate 1.7.0 (base `a889b07`). PR #86
and the flags work both changed the Find bar; the five conflicts keep both: the bar reads Delete, Export, Flag, Set
region…; `confirmingRegion` is in `update()`'s key beside `confirmingSelected` (the flag list's and the open menu's slots
stay the last two); the Set region prompt closes the open flag list as the Delete prompt does; a region change keeps a
film's flags. Two fixes on top of PR #86, each its own commit: `270eeb6` a bulk region change clears `regionHints` (crop
marks), as `changeRegion` on the Analysis screen does since 1.7.0; `3c4b3cf` the prompt reads "1 of their saved results".
`c87a8a7` adds `smoke-studies.mjs` section 21 (the merged bar). Then the 1.8.0 release commit (`package.json`,
`renderer/data/version.js`, `CHANGELOG.md`, `docs/releases/1.8.0.md`; the new README names no version, so it has no link
to bump). Counts on the release tree, each suite on its own launch: unit 1328/1328; `smoke-studies.mjs` 309/309;
`smoke-reviewer.mjs` 180/180 (its "no dropdown on the bar" check now expects the one Set region select); `smoke-parameters.mjs`
87/87; `smoke-levels.mjs` dom 202/202; `smoke-persist.mjs` 46/46 then 60/60; `smoke-bundle.mjs` a 19/19, b 24/24, c 37/37;
`smoke-flags-scale.mjs` 35/35; `smoke-region-change.mjs` 16/16. **Not run:** the owner's own test (the flags plan's Task 14: he asked
for the pull request before it); anything on real films; the backend suite locally (no backend file changed); a packaged
build; the native dropdown of the Set region select (the suite dispatches a choice to the page), including whether a
press that also commits an open FLAGS or SUBJECT editor still opens it (that commit rebuilds the bar under the press).
Merging the release PR to `main` with Create a merge commit publishes v1.8.0. **Before that reaches Michael's trainer, tell
him** label records gain an optional `flags` list (a validator on the old schema file rejects them).

**2026-11-16 flags on films (BUILT; pushed on 2026-11-17 inside the 1.8.0 release PR, see the paragraph above):** branch `claude/study-flags` (worktree
`.claude/worktrees/study-flags`) off `origin/main` @ `4eea101` (v1.7.0), built by plan
`docs/superpowers/plans/2026-11-16-study-flags.md` (Tasks 1-13; its `## Ledger` holds rulings 1-18, the per-task commits,
the deferred minors, the counts and what was not established) from spec
`docs/superpowers/specs/2026-11-16-study-flags-design.md` (FL1-FL25). A film carries `flags`, free-text labels of the owner's
own (1 to 40 characters, at most 20, `,` `;` and line breaks end one, a leading `#` is dropped, matched ignoring case), set
from the Find list's FLAGS column and the bar's Flag button (many ticked films at once) and from a flags block above the
comment on the Analysis screen, filtered by a header menu (any or every, `No flags`), and carried into the Parameters tab
(a column and a dropdown), both CSV exports (`Flags` after `Note`; `<visit> flags` after the film dates), bundles (merged
on import, never removed) and the label record (`flags` after `comment`). The rules are `renderer/data/flags.js`; every
change goes through `setStudyFlags` in `renderer/study-flags.js`, which rewrites only `flags` in an existing record and
leaves `saved_at` alone; the import/export lock is the store key `flagsBusy`, and the export, the import and both deletes
wait for label-record writes in flight (`recordWritesSettled` in `renderer/level-editor.js`) before they touch a record.
Comments are untouched. Every task was reviewed (Tasks 4, 6, 7, 8 and 12, and Task 13's Pass A, after fix rounds). The
final whole-branch review (Fable) said "ready for the owner's test with fixes" (0 Critical; I1 the record lock worked one
way only, I2 text over 40 characters was refused silently, I3 nothing had been run at several hundred films) and one fix
wave answered it (`8b01a87`, `62ef191`, `a1b67f1`, then a test and a docs commit; rulings 6 as amended, 16-18 in the plan's
Ledger, which also has the review's part). Counts after the wave: unit 1321/1321; `smoke-studies.mjs` 286/286;
`smoke-reviewer.mjs` 180/180; `smoke-parameters.mjs` 87/87; `smoke-levels.mjs` dom 202/202; `smoke-bundle.mjs` a 19/19,
b 24/24, c 37/37; `smoke-persist.mjs` 46/46 then 60/60; `smoke-flags-scale.mjs` 35/35 (400 invented films: a FLAGS-cell
keystroke about 60 ms, the same as the search box; a 300-film bulk change about 75 ms to the store, about 1.2 s to its 300
records; not the owner's real library). **Not run:** the owner's gate (plan Task 14); anything on real films or his
library (the suites use invented films on a scratch profile); the narrow-window layout
at a real resize (checked at 1180 px by a device-metrics override); the native save dialog of the CSV exports and the
bundle's folder pickers; the `the label record could not be updated` toast clause; an import's placement racing a bulk
flag change in the running app (forced only in unit tests); a packaged build. A single-row delete does not refuse flag
changes (it waits for the writes in flight instead: `deletingStudies` would fail a running batch's next film). Nothing is pushed. The
release (`CHANGELOG.md`, `docs/releases/`, `package.json`, `renderer/data/version.js`) is the owner's later commit, and its
notes must say that every CSV column after `Note` moved one place right and that label records gain an optional `flags`
list a validator on the old schema file rejects (tell Michael first). See HANDOFF's first "Where things stand" section and
the architecture contract's `## 2026-11-16 amendment: flags on films`.

**2026-11-12 release 1.7.0 (PR #84, the YOLO region detector and Mark crops; RELEASED as v1.7.0: PR #87, merge `4eea101`):** branch
`claude/release-1.7.0` from `main` @ `a889b07` (v1.6.1), with PR #84's eleven commits (head `0da455e`, from
`mjayasur/Spine-Contour` `claude/yolo-crop-pipeline`) merged in unchanged by a merge commit, then the 1.7.0 release
commit. Auto detect routes and frames films from the two-class YOLO26-s `crop_detector.onnx` boxes
(`server.route_film`, score >= 0.15), falls back to 1.6.1's region searches when a box is missing or its crops disagree
(`models/full_spine.py`), and reads the anterior side from the landmark models (a right-facing film is mirrored and read
again). `film_detection.py`, `view_classifier.py`, `/classify-view`, Settings → Automatic view selection and Crop method
are removed. Mark crops (`renderer/data/crop-marks.js`) stores optional `regionHints` on the study (no STORE_VERSION
bump) and sends them as the `region_hints` form field (validated in `backend/region_hints.py`). The merged tree equals PR #84's head (Windows and macOS checks
passed). On the owner's Windows workstation: unit 1265/1265, backend 734 passed / 3 skipped, `verify_onnx` verified all
eight graphs (its GPU parity exit 3 is the known Intel UHD 770 `cervical_hrnet` case, a graph this release leaves
unchanged); the owner tried the build by hand on a scratch profile. The release PR (#87) was merged to `main` with a
merge commit, which published v1.7.0 and marked PR #84 merged.

**2026-10-29 release 1.6.1 (PR #79, the +15% upward lumbar crop on full-spine films; RELEASED as v1.6.1: PR #80, merge
`a889b07`):**
branch `ccr-88de433a-g0oqe2` restarted from `main` @ `5f3dfcd` (v1.6.0), with PR #79's single commit `69e06ae` (from
`mjayasur/Spine-Contour-region-research` `codex/restore-upward-lumbar-crop`) merged in unchanged by a merge commit,
then the 1.6.1 release commit. `full_spine.lumbar_windows` now extends each of its seven shifted and scaled crops upward
by 15% of its height (`max(0, round(t - .15*(b - t)))`, sides and bottom fixed) and returns only the extended ones,
1.5.0's `fixed_pipeline.crop_windows` `all_up15` rule; 1.4.0 never had it. It feeds `_lumbar_candidates`, which
`search_orientation` runs for full-spine films and for Auto detect's `film_detection`; lumbar-only films use
`framing.locate` and are unchanged. The merged tree equals PR #79's head (its Windows and macOS checks passed). Unit
1258/1258 (no desktop change). Merging the release PR to `main` with a merge commit publishes v1.6.1 and marks PR #79
merged.

**2026-10-26 release 1.6.0 (PR #77, the 1.4.0 pipeline with fine-tuned models; RELEASED as v1.6.0: PR #78, merge
`5f3dfcd`):** branch
`ccr-88de433a-g0oqe2` restarted from `main` @ `4836e70` (v1.5.1), with PR #77's two commits (`0e9d9c5`, `129dc01`, from
`mjayasur/Spine-Contour-region-research` `codex/pre-finetune-pipeline-new-models`) merged in unchanged by a merge
commit, then `ae9642f` (1.5.x results) and the 1.6.0 release commit. PR #77 restores most files to their `62f88cc`
(v1.4.0) contents: the regional pipeline, crop search, the U-Net vertebral model (HRNet now the default), Crop
localizer and Toolbar removal; it keeps 1.5.0's fine-tuned S1 detector and epoch-16 anatomical cervical HRNet
(re-exported with its original decoder, and now also the full-spine neck model, `full_spine._anatomical_crop_points`),
puts the region detector and view classifier back to 1.4.0's plain-git graphs, and `129dc01` swaps
`backend/weights/hrnet_landmarks.pt` for a third lumbar checkpoint (`2cc7f79…`) with no training notes. Its wholesale
restore also removed this file's 1.5.x paragraphs (restored here), the README's 1.5.x text, the fine-tuning docs
(still at the `v1.5.0` tag) and the OCR-install retry. `ae9642f` makes 1.5.x results read as measured: `modelLabel`
and `landmarkReviewReasons` know `seven-measurements-20261023` and `cervical_slope_hrnet` again (without it a 1.5.x
cervical film read "S1 detection needs review"), `renderer/data/measurement-sources.js` and its canvas and Global SVA
uses are back, and `globalSvaMeasureGeometry` drops `measurement_sources` / `source_geometry` so a re-measured
full-spine film is drawn and measured from the shared points the restored backend reads. Unit 1258/1258. Not run here:
backend pytest (PR #77's Windows and macOS checks ran it), the smoke suites, the Windows GPU check PR #77's author asked
for. Merging the release PR to `main` with a merge commit publishes v1.6.0 and marks PR #77 merged.

**2026-10-25 release 1.5.1 (PR #74, GPU processing back to the 1.4.0 runtime; RELEASED as v1.5.1: PR #76, merge
`4836e70`):** branch
`ccr-88de433a-g0oqe2` restarted from `main` @ `9e6241e` (v1.5.0), with PR #74's single commit `d98bee1` (from
`mjayasur/Spine-Contour-region-research` `codex/restore-single-crop-gpu-runtime`) merged in unchanged by a merge
commit, then `e768b49` (a test fix) and the 1.5.1 release commit. PR #74 removes 1.5.0's CUDA runtime, adaptive crop
batches, OOM retries and the `s1_batch` graph, runs every model call one crop at a time (`fixed_pipeline.py`
`crop_predictions`), puts `_load_model`'s cache back to four models, and migrates a saved `cuda:GPU-…` processor to
`cpu` in `backend-client.cjs` `normalizePerformance`; the fine-tuned weights, decoders and routes are unchanged. Its
Windows check failed on `test_real_directml_invalid_adapter_aborts_without_fallback`, which the rollback had pointed
at `vertebra.onnx` (removed in 1.5.0); `e768b49` restores main's `hrnet.onnx` version. Unit 1253/1253 on the merged
tree. The reported GPU failure was not reproduced on Windows GPU hardware here. Merging the release PR to `main` with a
merge commit publishes v1.5.1 and marks PR #74 merged.

**2026-10-25 release 1.5.0 (PR #72, fine-tuned models and the fixed measurement pipeline; RELEASED as v1.5.0: PR #73,
merge `9e6241e`):** branch `ccr-88de433a-g0oqe2` off `main` @ `62f88cc` (v1.4.0), with PR #72's single commit `50927e0` (from
`mjayasur/Spine-Contour-region-research` `codex/fixed-seven-measurement-pipeline`) merged in unchanged by a merge
commit, then the 1.5.0 release commit (`package.json`, `version.js`, CHANGELOG, `docs/releases/1.5.0.md`, the README
link). PR #72 changed no version file, so its merge alone would have published nothing (v1.4.0's tag is `62f88cc`).
The release commit also corrects README's Models, Crop localizer and Toolbar removal text, which PR #72 left
describing the removed U-Net choice and two settings the fixed pipeline no longer applies (`backend/server.py` records
them only as `requested_*`; the Settings switches are still shown, a known limitation in the release note). Unit
1252/1252 on the merged tree; backend pytest, the smoke suites and a packaged build were not run in this session (PR
#72's own Windows, macOS and NVIDIA preview checks passed). Merging the release PR to `main` with a merge commit
publishes v1.5.0 and marks PR #72 merged.

**2026-10-20 release 1.3.1 (the selected level's points in the edit bar; BUILT, at the owner's gate, not pushed):**
branch `claude/segmentation-points-display-2df267` (worktree `.claude/worktrees/design-system-extraction-eaac17`,
moved off upstream `92c8e87` onto `fork/main` @ `eac0eb9`, v1.3.0, with `checkout -B`). The owner's ask: in edit mode
the SA / SP / IA / IP chips appeared only while a level was being placed by hand, so selecting a level that was already
placed (L5) listed nothing. `renderer/viewer/level-handles.js` `selectedLevelChips(editor)` (pure: one chip per handle
of the selected placed level in Tab order, in the placement's labels and colours, the focused handle marked; null while
placing, with nothing selected, or for a hidden or unplaced level) and `renderer/components/viewer.js`
`buildHandleChips` / `updateEditBar` (the chip row keyed on the placing, the selected code, its geometry and the
focused handle; a chip click is `setFocusedHandle`; hidden while the W/L panel is open; the divider follows the chips).
The help line adds "or pick a point and nudge it with the arrow keys". Unit 1152/1152; `smoke-levels.mjs` (dom)
149/149 with four new checks in section 3. Docs: `docs/level-editor.md` and HANDOFF §3 amended. **Second fix on the
branch, issue #68** (the owner: a film Auto detect labelled lumbar could not be changed to cervical, nor the parameters
shown). Reproduced over CDP on a synthetic Auto detect film with a lumbar result: idle, the pick works (the result
clears, the cervical rows list, Run segmentation appears); the select was disabled, with no tooltip, whenever ANY run
or batch was in flight anywhere (`regionSelect.disabled = running || batch || demo || editing`), which on a 477-film
library under its batch is the report. Now `screens/analysis.js` `regionLock(open, state, what)` (pure, exported,
four tests in `test/analysis.test.js`): locked for the film's own turn (`running === id`, or `batch.ids[done]` of a
non-stopping batch), edit mode (R21) and a demo study, each with its title; a run or batch on other films leaves both
selects live; `changeRegion` and `update()` read it, and the bar's Run segmentation carries `WAIT_FOR_BATCH` /
`WAIT_FOR_RUN` / the editing title. New `tools/smoke/smoke-region-change.mjs` 15/15 (batches and runs simulated in
the store; README section). Unit 1156/1156. Docs: `docs/automatic-film-detection.md`. **Third fix (2026-10-21, the
owner's choice "strip for every film"):** Run segmentation sat in the UNSEGMENTED strip for a lumbar film (1.3.0) but
on the region bar for a cervical, full-spine or Auto detect film; now `describeCard`'s null branch for a previewed
film is gone, so the strip serves every unsegmented film with its film on the stage (`currentImages`, the backend
preview included), and the bar's `alignmentRunButton` is removed (View original and the two selects stay); a film
whose preview or decode fails keeps the full card. `smoke-region-change.mjs` 16/16 (the fixture film written to
`%TEMP%` so the preview-only `/calibrate` can read it); `smoke-reviewer.mjs` 128/131, its three misses in section 5's
real run, which fails on this laptop's stale `backend/onnx/femoral.onnx` (a 768-input graph; the backend feeds 640)
before any screen read. Docs: `docs/level-editor.md`, `docs/automatic-film-detection.md`, HANDOFF's 2026-10-19
strip decision amended. **Fourth (2026-10-21, the owner: "select SA, then click on the image to place it"):** a chip
of the selected placed level ARMS its point: `levels.js` `aimHandle` / `cancelAim` and the editor's `aiming` flag
(cleared by `selectLevel`, `startPlacing`, `setFocusedHandle` to another handle and `dropStaleHandle`);
`level-handles.js` `aimedStep` (the bar's `PLACING L4 · SA`, the step's help, `aiming` on the chip);
`level-editor.js` `aimHandle` / `cancelAim` / `placeAimedPoint` (the clamped film click moved through `moveHandle`,
committed like a drag release, paused while the W/L panel is open); the viewer's `handlePointerDown` starts no drag
while armed and `handleClick` places, Escape disarms ahead of the W/L panel, the chip `is-aiming` (hollow dot,
`aria-pressed`). The FAILED card is a strip too once the film is on the stage (the full card's scrim covered the
toolbar, so a failed Auto film's Edit was unreachable after the strip change; `smoke-levels.mjs` §12 caught it).
Unit 1161/1161; `smoke-levels.mjs` dom 154/154 (five new checks in section 3, L4 reverted after);
`smoke-region-change.mjs` 16/16 on the same launch.
The 1.3.1 release commit is on the branch; the owner checks the dev build, pushes to `fork` and opens the PR to
`main`, whose merge publishes v1.3.1.

**2026-10-19 Find list header filters, the REGION column and the Unknown view (BUILT, at the owner's gate, not pushed,
shipping as one release with the reviewer navigation round below):** the same branch `worktree-reviewer-navigation` and
worktree, on top of that round, off `origin/main` @ `cc1b548` (v1.2.0). The owner's ask: the Find list's VIEW column read
`Standing lateral` on a cervical film (the view is the patient position, seeded on import; the anatomical region a run
detects was shown nowhere); the import made every folder choose a view, defaulting to Standing lateral, which is wrong
for most films ("make it Unknown"); and filtering lived in a bar of dropdowns while sorting lived in the headers ("filter
and sort every column from the headers"). Spec `docs/superpowers/specs/2026-10-19-find-list-header-filters-region-view-design.md`
(F1-F9), plan `docs/superpowers/plans/2026-10-19-find-list-header-filters-region-view.md`, seven tasks, each reviewed:
(1) `data/cervical.js` `regionKey(study)` (the region a person set, else the one the run detected, else a result with
none is lumbar, else `unknown`) and `regionLabel`; (2) the view is `string | null`, `null` (Unknown) until a name or a
person sets it -- `newStudy`, `rowForSegments` and `seedFields` seed null, `validateStudy` accepts null (no
`STORE_VERSION` bump), and `inferenceView` reads null, blank and `unknown` as lateral so an Unknown view passes the
segmentation gate (the backend classifies the film during the run; a non-lateral film fails with its own reason and the
run never writes `view`); (3) `Unknown` on every screen (the list, the grid, the drawer's placeholder, the Analysis
header and the sidebar line, the import table's VIEW selects with Unknown first and the default, the grid's View
filter through `NO_VIEW`); (4) `data/find.js` owns `findFilters` (`{ subject, region, view, workspace, folder, status }`,
session-only like `findSort`) with `findFilterOptions`, `normaliseFindFilters`, `patchFindFilters`, `matchesFindFilters`
and `activeColumns` -- OR within a column, AND across columns, a column with no ticks passes everything -- and
`findOrder` / `findVisible` / `findNeighbour` / `findPosition` read it, so previous / next follows the menus; (5) the
REGION column between SUBJECT and VIEW (`Unknown`, `Lumbar`, `Cervical`, `Full spine`, muted for Unknown, sortable with
Unknown last), and the CSV's `Spine region` cell reads the label; (6) every header but STUDY and DATE carries a funnel
(`data-find-key` `filter-<column>`) that opens a menu (`components/filter-menu.js`): All, None, one checkbox per value
(`filter-<column>-<value key>`, with `__unknown__` and `__hand__` for no view / region and no workspace root), the sort
directions in the column's words, a close button; SUBJECT's menu is a text box; the bar's Workspace, Folder and Status
dropdowns and `findStatus` are gone (the grid keeps `paramFilters` and its own bar); a menu stays open through its own
ticks, closes on another change to what it shows, on Escape (from anywhere, a document-level listener registered with
the outside-press one), a press outside (a press on a row only closes: the pointerdown rebuild replaces the row before
its click arrives, so a row is not also opened; since the final review, R16, a press on the bar or a header closes the
menu in place and its click goes through) or opening a film; (7) the other suites, the records, the whole-branch run.
Unit 1123 -> 1142; `smoke-reviewer` 119/119, `smoke-parameters` 58/58, `smoke-studies` 155/155, `smoke-workspace` 100/100, `smoke-seeding` 36/36, `smoke-persist` 42/42 then 55/55, `smoke-levels` dom 145/145,
`smoke-bundle` 17/17, 18/18 and 9/9 (the suites not run and why are in HANDOFF). The final whole-branch review returned
"With fixes", and one fix wave (`1528bcf`) built rulings R13-R16: the STATUS and REGION menus always offer their whole
vocabulary (the seven pills, Processing included, and the four regions), so a tick on them never dissolves and a
review queue reviewed to its end reads the empty copy and `– / 0` (R13); the region bar's two selects yield the arrow
keys, which navigate instead of changing the region (R14); opening a film neither parks its bytes nor starts a preview
or decode until a 150 ms settle on the same mount (R15); and `Unknown` typed in the drawer or in a CSV View cell stores
null, the Analysis header reads `UNKNOWN` for an undetected Auto detect film, a bundle update keeps the local view under
a null one, and WORKSPACE rows carry the root path on their title (R16). Unit 1147; `smoke-reviewer` 131/131,
`smoke-studies` 157/157, `smoke-levels` dom 145/145. Known limits: a 1.2.0 build refuses a library in which this build
stored a null view (F8); bundles exported with Unknown views import only into this version or later (a 1.2.0 build skips
those films as malformed, because its `validate` refuses a non-string view), and a 1.2.0 library in which the drawer had
cleared a view to `''` gets a null view on this build's first save, so 1.2.0 can no longer read it either; SUBJECT's
text matches `subjectId` only, as the grid's does. Gate feedback G1 (the owner's first look): the REGION track had pushed
the table's floors past the page column's 1088 px cap, cutting off the actions column at every window; the floors are
tightened to a 996 px sum, the trash cell is sticky at the right edge, and the return-to-row scroll waits on a timer
instead of an animation frame (which a hidden window never fires). No version bump: the release is the owner's step
after their gate. See HANDOFF's first "Where things stand" section.

**2026-10-19 reviewer navigation (BUILT, at the owner's gate, not pushed; its status dropdown and `findStatus` were replaced by the header menus above before release):** branch `worktree-reviewer-navigation` in
worktree `.claude/worktrees/reviewer-navigation`, off `origin/main` @ `cc1b548` (v1.2.0). The owner's ask: flip through
films with the arrow keys instead of going back to the list, over the list as filtered; filter the list by status;
unsegmented lumbar films opened to a dark stage; ticking a row far down the list scrolled the app off the window. Four
commits, each verified over CDP on a scratch profile: (1) `d670f0d` the scroll fix -- the tick box's hidden native
input is absolutely positioned and had no positioned ancestor, so forty rows made the DOCUMENT scrollable to the last
row's depth and a tick near the bottom focused that input and slid the shell off the top; `.checkbox-row` is now
`position: relative` (load-bearing comment in `styles/components.css`), and the Studies screen centres the open study's
row on the frame after the router places it (`revealRow`), so Back lands on the film you left; (2) `a81de5c` the
status filter -- a third dropdown after Folder, `state.findStatus` (session-only, like `findSort`), options All
statuses, Not reviewed (Segmented, Needs review or Hand-placed) and the seven pills in workflow order (`data/find.js`
`STATUS_FILTERS`, `matchesStatus` by the pill the row shows, `normaliseStatusFilter`); (3) `3146038` previous / next
-- `data/find.js` `findOrder`, `findVisible`, `findNeighbour`, `findPosition` are the ONE definition of the list's
order and filters (`matchesQuery` moved there from `screens/studies.js`, which re-exports it); on the Analysis screen
Left/Up and Right/Down open the row before and after the open study, stepping from its own place in the order whether
or not it still passes the filters (review-then-arrow goes straight down a Not reviewed list), no wrap, ignored inside
text entry, dropdowns (but not the region bar's two selects, final review R14), sliders, with a modifier and in edit
mode (the viewer nudges handles); the header carries
Previous and Next buttons with `3 / 42` between them (an en dash when the filters hide the film); `openId` is a key of
the Analysis host (`router.js` `ANALYSIS_KEYS`, that screen only) so the host remounts for the new film as a click on
the list does, and the module-scope subscription skips an update whose openId is not its mount's; (4) `2020b27` an
unsegmented lumbar film (a requested region of Lumbar, or an Auto detect run that found lumbar) shows its X-ray by
default (`showOriginal` through `ensureFilm`, the level editor's loader; `loadOriginal` dispatches by region), the
region note reading the progress or why the original could not be read, and the UNSEGMENTED card drawn as a STRIP
along the bottom of the stage once the film is there (`components/viewer.js` `describeCard` `strip`,
`.run-card-strip`, the same classes and button, so the harness drives an unsegmented film as before; the footer
watermark lifts above it). An Auto detect, cervical or full-spine unsegmented film (every new film is Auto detect)
keeps `previewOriginal`: the backend's preview, no card, Run segmentation on the region bar, as before (corrected at
the final review, which found "every unsegmented film … the strip" in these records); then `9dbb63c`, two
fixes the re-run suites found (the return-to-row scroll leaves a row already in view alone; a Failed lumbar film's
note keeps to its stored reason). Unit 1113 -> 1123; `tools/smoke/smoke-reviewer.mjs` (new) 64/64, `smoke-parameters`
58/58, `smoke-studies` 151/151, `smoke-workspace` 100/100, `smoke-persist` 42/42 then 55/55, `smoke-levels` dom
145/145 (the bundle suite's counts in HANDOFF). No version bump: the release is the owner's step after their gate. See
HANDOFF's first "Where things stand" section.

**2026-10-15 annotation bundle export and import (BUILT and through its final review, at the owner's gate (plan Task
9), on top of the gated editor round, not pushed):** the same branch `worktree-annotation-round-2` in worktree
`.claude/worktrees/annotation-round-2`, on top of the editor round below (its tip `7dec644` is the 1.2.0 release commit,
backed up on `origin`; these commits are not pushed), off `origin/main` @ `06c8cdd` (v1.1.1). A study's data lives in
four places (its row in `studies.json`, the prediction sidecar, the label record, the original film) and nothing moved
them between computers; a folder bundle now does. Spec
`docs/superpowers/specs/2026-10-15-annotation-bundle-export-import-design.md` (B1–B9; dated amendment notes at §4.2,
§5.6 and §5.8 from the final review), plan `docs/superpowers/plans/2026-10-15-annotation-bundle-export-import.md`
(rulings PB1–PB10; its Ledger holds the execution rulings S1–S44, S37–S44 from the final whole-branch review, and the
deferred minors with the review's triage), user doc `docs/bundles.md`. **Export all** / **Export N selected** on the
Find bar (`data-find-key` `export-bundle`, the CSV's selection rule, B6) writes
`spine-contour-export-<YYYY-MM-DD>-<HHMM>`: `manifest.json` (written last; schema `spinecontour.bundle/1`) and per film
a folder with `study.json` (`filePath` null), `prediction.json`, the label record, `calibration.json` (B7) and
`film/<file>` (the original, hashed as it is copied, B3). **Import bundle…** in the dropzone (`import-bundle`) reads
one, plans it in `planImport` (a film matches by its SHA-256, never by name; it is added, or updated when the bundle's
record was saved later than the local one or the local study has none, or skipped as `already in the library`, `being
edited` or `malformed`, B4), confirms in an inline prompt (`import-prompt`, B8) and applies what was placed in ONE
`setState`. Imported films stay in the bundle folder (B5). New: `renderer/data/bundle.js` (pure; imports only
`persistence.js`, `label-record.js` and `labels.js`; `hasStashedEditor` is handed in by the screen), the root CommonJS
`bundle-io.js` (`isStudyId`, `isLabelFileName`, `isSafeName`, `exportBundle`, `readBundle`, `hashFiles`,
`placeImport`; in both electron-builder allowlists; `main.js`'s `REAL_STUDY_ID` and `LABEL_FILE` became its validators,
PB1), the channels `export-bundle`, `read-bundle`, `hash-films` (at most 500 paths) and `import-bundle` as
`exportBundle`, `readBundle`, `hashFilms` and `importBundle` in `preload.js` and `renderer/api.js` (only `importBundle`
is gated by `assertWritable`; the renderer never sees film or sidecar bytes, PB2), `safeStem` moved to
`data/labels.js`, and `exportBundleTo`, `importBundleFrom` and `confirmImport` exported from `screens/studies.js` for
the smoke suite (PB7). `a810827`..`188b103` (ten commits, Tasks 1–7; `5b3002c`, `0e79356` and `50d6311` are review fix
rounds), two records commits (`27a817b`, `135a25a`: `docs/bundles.md`, the contract's 2026-10-15 bundle amendment,
HANDOFF, this file, `docs/level-editor.md`, ROADMAP §1, README, the 1.2.0 release note and CHANGELOG, the plan's
Ledger), and the final review's fix wave (`eb90e6f` code and tests, `630af13` tests and the suite's header, a records
commit). Unit 1110/1110 (1024 when the plan began, 1102 before the fix wave); after the fix wave, each on its own fresh
`%TEMP%` profile (phase c reuses a's), synthetic films, DOM, store and file reads, no screenshot: `smoke-bundle.mjs` a
17/17, b 18/18 and c 9/9 (the same before it), `smoke-studies.mjs` 151/151 and `smoke-workspace.mjs` 100/100 (Tasks 5
and 6 were also walked from source over CDP). Rulings that shape it: S1 (the main process suffixes a clashing bundle
folder), Review Focus 3, PB6 and S4 (a missing or unsafe film counts as missing and the rest of the study still
exports), S10 (folder names never end in a dot or a space), S12 (a damaged label record skips that entry as
malformed), S20/S21 (a film-less entry matches by its result's digest; an update keeps a local sidecar the bundle
names but did not bring), S25/S26/S28/S29 (an import blocks the bar's other actions, a pending plan is withdrawn when
the library changes, an add whose id was taken meanwhile is dropped and named, a stale read says so), S30
(`Importing…`), and from the final review S38 (`readBundle` parses the sidecar and calibration, so a damaged one is
`malformed`; `placeImport` writes calibration, sidecar, then the label record LAST, skips a study whose bundle file is
gone or damaged or whose calibration the store refuses, and stops only on a data-folder write failure, resolving
`{ placed, skipped, failed }`), S39 (a full or read-only export folder rejects the export instead of listing films as
missing), S37/S40 (`notRead` names files, never an SP id; `· <k> files could not be read`) and S42 (a local record
whose read rejects is never written over). The release stays 1.2.0 (PB10): no version bump, both rounds in one PR, the
release note and CHANGELOG extended. Not run: the human gate (plan Task 9, the owner's: a real library exported to a
stick and imported on the second computer, a re-run and window / level on an imported DICOM), a packaged build, a real
film (no screenshot of one), the other smoke suites on this tree (their counts are from before the bundle), backend
pytest (no backend change). Nothing pushed.

**2026-10-15 annotation editor round 2: a comment on the record, Hand-placed, REVERT (BUILT, owner gate passed, 1.2.0
release commit `7dec644` backed up on `origin`, waiting on the bundle's gate, no PR):** branch
`worktree-annotation-round-2` in worktree `.claude/worktrees/annotation-round-2`, off `origin/main` @ `06c8cdd` (v1.1.1,
the merge of PR #64). Three gaps the owner raised: nothing in the annotation said why, a failed film
placed by hand stayed Failed (R24), and one edit could not be undone on its own. Spec
`docs/superpowers/specs/2026-10-15-annotation-editor-round-2-design.md` (E1–E7), plan
`docs/superpowers/plans/2026-10-15-annotation-editor-round-2.md` (rulings P1–P10). The label record gains an optional
`comment` (a `COMMENT` box in the Vertebral levels panel's footer, 2,000 characters, one more unsaved change while it
differs; `labelComment` on the study is its display copy, shown read-only on the Analysis screen and searched by Find;
`normalizeComment`, `recordComment`, `setComment`, `commentChanged`, `setLevelComment`). `deriveStatus` reads `hand`
(`Hand-placed`) for a real study whose result no model produced (`isHandPlaced`): after Needs review in the sort, counted
in TO REVIEW, `.badge-hand`. The level editor's commit passes `clearFailure` to the measure queue
(`commitGeometry(studyId, geometry, { clearFailure })`), whose write nulls `processingError` and `processingErrorAt` in
the same patch as the measurements, which CLOSES R24 (the owner's E2). An Edited level has REVERT (`revertLevel`,
`revertPlacedLevel`; `source` back to `model`, E7). `9d5b4e6`..`fa0c181` (eight commits) and a records commit (the design
handoff's sections 2, 3, 6, 9, 11 and the new 12a, `docs/level-editor.md`, ROADMAP §8, the port and studies-table specs,
the contract, the level editor plan's Ledger, this file, HANDOFF). Unit 1005/1005 (975 on the base);
`smoke-levels.mjs` dom 141/141 and film 25/25 on a fresh `%TEMP%` profile, DOM, store and file reads only. The final
review's fix wave (`7be532f` and a records commit): I1, Place then Discard (or CLEAR, or unchecking the only placed
level) on a failed film no longer reads Hand-placed with nothing placed (the editor keeps `entryFailure`; an empty
hand-placed projection goes to the screen's `clearResult`, not `/measure`, and the film reads Failed again, or
Unsegmented when it held no failure at Edit, as a film that never ran or a hand-placed film reopened in a later
session); I2, the comment box's footer is never detached by a rebuild, so Ctrl+Z and composition survive it; unit
1014/1014, `smoke-levels.mjs` dom 145/145 and film 25/25, `smoke-studies.mjs` 151/151. Gate feedback G8 (the owner,
D21): the level handles shrink with the film below 1:1, from 6 px at 1:1 and above to a floor of 3 px
(`handleRadiusImagePx`, `handleScale` in `renderer/viewer/level-handles.js`), their outline and focus ring in step, the
grab radius keeping its 14 px floor; unit 1024/1024. Gate feedback G9 (the owner, 2026-10-16, D22, after Mike's PR #65
was merged in as `be4bd80`): zoomed in on a cervical film the handles were "still too big" (past 1:1 they magnified
with the film under R28); now the handle-sized parts (the discs, their outline, the focus ring, the placement dots)
take the UNFLOORED ratio and, after a second look ("a tiny bit too small" at a flat 6 px beside the magnified
outline), grow past 1:1 with the SQUARE ROOT of the zoom (`6·√ratio` image px: 8.5 CSS px at 2x, 12 at 4x, 17 at 8x),
still shrinking to the 3 px floor zoomed out; the grab radius is max(14 px, the drawn disc); unit 1113/1113. G10 (D23, `5b9ff72`): the clinical drawer's STUDY track is
`fit-content(280px)` instead of a fixed 110px and `.clinical-grid-id` wraps anywhere, so a long film name grows the
column or wraps inside its cell instead of running over SUBJECT (`smoke-workspace.mjs`'s pinned template follows).
G11 (D24, same commit): `drawDynamicLayer` draws the C2 centroid as a cross in C2's colour outside edit mode on
cervical and full-spine films (`drawCentroidCross`, which also draws C7's on a full-spine film as before), labelled
while C2C7_SVA is selected; unit 1113/1113. ~~Nothing
pushed, no release note (the owner picks the number at the gate; 1.2.0 is the suggestion);~~ Its owner gate passed on
real films and its 1.2.0 release commit is `7dec644` (the tip is backed up on `origin`, no PR yet); the companion
bundle spec (`specs/2026-10-15-annotation-bundle-export-import-design.md`) is ~~built after this gate~~ now built, on
the same branch: see the paragraph above.

**2026-10-13 level plates, gate feedback G7 (~~BUILT, release 1.1.1 committed, not pushed~~ RELEASED as v1.1.1: PR #64,
merge `06c8cdd`):** branch `claude/level-plates`
in worktree `.claude/worktrees/level-plates`, off `origin/main` @ `cbbeb4e` (the merge of PR #60, v1.1.0). The owner's
film faces right, and the level editor's fixed rightward label plate sat inside every body. Now each plate sits outside
its level on the posterior side (D20, R43: `labelPlacement` in the new pure `renderer/viewer/level-labels.js`; a body
by its posterior edge against its corners' mean x, C2 by IP against its centroid, an endplate by SP against SA, and
under 1 px, always for T4, the side opposite the film's anterior side; a side −1 plate's right edge 14 px left of the
anchor) and any plate can be dragged in edit mode, a double-click putting it back (R44: `state.platePositions`, code →
`[dx, dy]` image px, in the store and both FRESH_VIEW copies, written only by `components/viewer.js`; handles win;
never persisted or recorded; `drawLevelEditor` returns the plates drawn; `clientToImage` gains `{ clamp: false }`).
`6463f63` (code, tests, `smoke-levels.mjs` section 19) and a records commit (the plan's D20, G7 and Ledger rows, Task
15's item; `docs/level-editor.md`; the contract; HANDOFF decisions 136–138; the design handoff's §5 and D20; ROADMAP
§8's plate clause struck), then the
1.1.1 release commit (`package.json`, `version.js`, CHANGELOG, `docs/releases/1.1.1.md`, the README link). Unit
974/974 (953 before); `smoke-levels.mjs` dom 121/121 on a fresh `%TEMP%` profile, twice, DOM reads only. Not run: the
film phase, the gate chain and the other suites, a packaged build, backend pytest (no backend change). Nothing pushed;
merging its PR to `main` with a merge commit publishes v1.1.1. Open: ~~the owner's R24~~ (closed 2026-10-15 by E2, above); PR #62 (release accuracy gate) is open and,
once merged, blocks publication until its variables and token are set; PR #63 (in-app training) overlaps the retraining
brainstorm; PR #61 closed unmerged as superseded (HANDOFF's first section, Next). (The body of this paragraph is as written
on 2026-10-13, before PR #64 merged: its "Nothing pushed" and "Open" are history, not the state now.)

**2026-10-10 vertebral level editor, window / level, label record (RELEASED as v1.1.0 on 2026-10-12: PR #60, merge `cbbeb4e`):** branch
`worktree-level-editor` in worktree `.claude/worktrees/level-editor`, off `origin/main` @ `20fd4c5` (v1.0.17). Edit mode
is a level editor: the right panel becomes the Vertebral levels panel, sixteen levels in five groups (C2–C7, T1 · T4,
L1–L5, S1, two femoral heads) with a visibility checkbox, a state badge and Place… / CLEAR / CANCEL each
(`renderer/components/level-editor.js`, the model `renderer/data/levels.js`, the wiring `renderer/level-editor.js`, the
only writer of `state.levelEditor`). The stage places a missed level by clicks (4, 3 for C2, 2 for T1/S1, 1 for T4, 2–4
rim points for a head), gives only the selected level handles, and nudges with the arrows; projected levels reach
`study.geometry` through `/measure` as before, and so do T1 and T4 since 2026-10-22, projected on every region (T1's
superior endplate as `t1_superior`, T4's centroid as `t4_centroid`), while visibility and rim points live only in the
level model and the record. Save edits writes `userData/labels/<stem>.label.json` (schema `docs/design/level-editor/label-record.schema.json`;
`labelFile` on the study; deleted and quarantined with it), and since gate feedback G6 (2026-10-12, D19, R40/R41) Mark
reviewed writes the zero-change record of a film that has none (`writeReviewRecord`, sharing `writeRecord` with Save
edits; `ad2b70b` and a records commit, unit 948/948, `smoke-levels.mjs` dom 112/112);
its review round 1 (R42) reads a segmented film's stored image only for that record (`imageInfo(id, { storedOnly:
true })`, the cache or the sidecar, never `/decode`), so opening the next film straight after the click cannot fail
it: unit 953/953, `smoke-levels.mjs` dom 114/114; both are in v1.1.0.
Window / level decodes the original film through a new
`POST /decode` and windows the film layer only, display only (D1, D11); since gate feedback G3/G4 it works in every
mode and belongs to the view like zoom and pan (`state.filmWindow`, written only by `renderer/film-window.js`;
FRESH_VIEW resets it, Back and edit mode keep it), a right-button drag windows once it moves and a double right-click
resets (D15–D17, R37);
`qc.model_versions` names each graph. A film
with no result opens in edit mode on its original and can be placed by hand (`isHandPlaced`, R16); Re-run is disabled
while editing (R17). The old edit bar's RETRACE / ADD / DELETE CIRCLE and the landmark Tab, nudge and hit-test code are
retired. Plan `docs/superpowers/plans/2026-10-10-level-editor.md` (Decisions D1–D20; its Ledger holds R1–R45 and every
deferred minor); spec `docs/design/level-editor/HANDOFF.md`; user doc `docs/level-editor.md`; the contract's 2026-10-10
amendment; HANDOFF's first "Where things stand" section. The final whole-branch review ("With fixes") landed `7e9d502`
and `e3d5df7`: an Auto film with no model run takes its region from its placed levels on every projection (R20), Region
and Orientation are disabled while editing (R21), a femoral head needs a radius of 0.5 px (R22); a hand-placed film
that had failed still read Failed, ~~the owner's call at the gate (R24)~~ (closed 2026-10-15 by E2: it reads Hand-placed).
The wave's re-review was clean; its one residual,
a rim-point drag or nudge that would leave a head under 0.5 px, is refused (`f3a3a32`, R25). Unit 925/925 after the
review of G3/G4 (918 after G3/G4, 901 after the gate feedback's review wave, 898 after G2, 888 after R25, 887 after the
wave, 879 before it); `smoke-levels.mjs` dom 102/102 after that review (film 23/23 after G3/G4, not re-run); backend
pytest 762 passed, 3 skipped. The pre-gate
smoke run of 2026-10-11 on the final tree (`9287473`), every suite on its own fresh `%TEMP%` profile, one app at a time,
DOM reads only: landing 16/16, parameters 58/58, studies 151/151, workspace 100/100, persist 42/42 then 55/55, parity
15/15, gate1 25/25, gate2 26/26, gate3 26/26, chip 20/20, chord 28/28, femoral-confidence 16/16 then 5/5, disc-heights
13/13, partial-segmentation 8/8, accuracy 17/17, global-sva 21/21, levels dom 75/75 and film 23/23, processing 15/15,
onnx-localizer 10/10; two suites were stale since before the branch base and read 34/36 (seeding: the export's region
and segmental columns and 1.0.14's header line) and a 240 s batch timeout (manual-calibration: Auto detection takes
about 275 s for two films on this CPU) — fixed in `f610a8d`, after which seeding reads 36/36 and manual-calibration
5/5, 7/7, 5/5 (retired checks and baselines in `tools/smoke/README.md`). The film phases need the ONNX graphs: this
worktree's `backend/onnx/` holds hard links to the main checkout's (gitignored). Not run: a packaged build, the human
gate (Task 15, checklist prepared in the plan), `smoke-cervical.mjs` and `smoke-segmental.mjs` (no cervical film here),
`smoke-calibration.mjs` (no Tesseract binary and no ruler films here). The owner's gate feedback of 2026-10-11 (the
plan's "Gate feedback" section, Ledger rows G1 and G2) is built: G1 zoom to 8x (`9e2deec`), and G2 the step chips choose
which point the next click places, in any order, with UNDO clearing the most recently set point (`placing` is
`{code, points, current, history}`, `setPlacingStep` / `selectPlacingStep`, rulings R26 and R27; `068c8e2`, unit
898/898, `smoke-levels.mjs` dom expected 79/79 but not re-run). Their review (approved, four minors) landed `dcd0cb5`
and a records commit: past 1:1 the overlay keeps its image-pixel size and magnifies with the film (R28), a LEFT-first
chord's take-back of a re-placing press restores the placing from before it (`restorePlacing`), ROADMAP §8's fixed
chord clause struck, HANDOFF decisions 114–116; unit 901/901. Then G3 and G4 (D15–D17, rulings R29–R34, HANDOFF
decisions 117–125): window / level outside edit mode as the view's (`filmWindow`; the level editor carries no window),
the right-button drag and the double right-click (`isDoubleClick`), `8cf213d` and its records commit; unit 918/918,
`smoke-levels.mjs` dom 94/94 (section 17 new) and film 23/23, parity, gate1–3, chip and chord green on the same
launch. Their review (approved, five minors; HANDOFF decisions 126–128) landed `8332dfb` and a records commit: a kept
window is decoded again at the mount when another study's run took the film's cache entry, and forgotten when it cannot
be (R35, `windowNeedsDecode` / `redecodeKeptWindow`); the open W/L panel outranks Pan for the left button (R36); a right
press windows only once it has moved 3 CSS px (R37, `exceedsSlop`); D15 worded as the behaviour (Back and the
sidebar's return keep the window); unit 925/925, `smoke-levels.mjs` dom 102/102 (the film phase and the other suites
not re-run). Then G5 (D18, R38/R39, HANDOFF decisions 129–131): the label record lists each level's and head's
`edited_points` (`changedPoints`, `edited` exactly when not empty) and an `edits` summary, both optional under the same
schema id, with the window re-review's two minors folded in; `3e552e6` and a records commit, unit 939/939
(`smoke-levels.mjs` dom 105/105 and film 25/25 after it; the G5 review's three minors `c31ce66`, unit 940/940). The
retraining brainstorm's prompt is `docs/superpowers/NEXT-SESSION-retraining.md`. Pushed to `origin` (Feches) at the
owner's choice on 2026-10-12 with the 1.1.0 release commit `54c2511` (`package.json`, `version.js`, CHANGELOG,
`docs/releases/1.1.0.md`, the README link); PR #60 merged it to `main` as `cbbeb4e` the same day, tagged `v1.1.0`,
which published v1.1.0. The human gate's checklist (Task 15) stays the owner's on the released build.

**2026-10-07 release 1.0.16 (crop search restored):** branch `ccr-af336f0e-7wacoa` off `main` @ `f2e39e0`, the merge
of Michael's PR #57 (`0bd01c5`), which retires 1.0.13's trained crop method: Settings shows Crop search only,
`normalizePerformance` (backend-client.cjs) and `runtime.parse_options` route a saved or requested `model` to `search`,
and `validPerformance` accepts `search` only. `crop_detector.onnx` still ships and `--verify-models` still loads it; no
run uses it. PR #57's merge published nothing: `package.json` still said 1.0.15, whose tag is `c53e91d`. This commit is
the bump only (`package.json`, `version.js`, CHANGELOG, `docs/releases/1.0.16.md`, the README link). Unit 614/614;
backend tests and smoke suites not run here. Merging the release PR to `main` publishes v1.0.16.

**2026-10-02 release 1.0.15 (issue #39 Failed-status follow-up):** branch `claude/issue-39-failed-status-port` (the main
checkout, no worktree) off `main` @ `9992b99` (v1.0.13), merged with `origin/main` @ `e7ae5a3` (v1.0.14, PR #52) as
`0b92fbd` (a CHANGELOG conflict only). Five additions on 1.0.13's Failed status: films with no result read Unsegmented,
and Processing is the running film and every film waiting in the batch (`displayStatus(study, runningId, batch)`);
Failed is the new `--danger` red; `processingErrorAt` beside `processingError` gives the dated tooltip `failureTitle`;
the Analysis screen's red `failedRunNote` and the FAILED card in `describeCard`; stored reasons pass through
`renderer/data/failure.js` `failureReason`. Spec `docs/superpowers/specs/2026-10-01-failed-status-port-design.md`; plan
`docs/superpowers/plans/2026-10-01-failed-status-port.md` (counts and rulings in its `## Ledger`). Unit 614/614.
Merged-tree smoke: landing 16/16, studies 151/151, workspace 100/100, parameters 58/58, persist 41/41 then 53/53. Real
films (ten copies, RTX 4070) checked by DOM reads on the pre-merge branch, no screenshots. Stale smoke expectations
fixed: `97b7478` (1.0.12's Keep column name) and `e980f64` (1.0.11's segmental columns in the paired export). Pushed to
`origin` (Feches, the only remote in this checkout) at the owner's choice on 2026-10-02; merging the PR to `main`
publishes v1.0.15.

**2026-10-01 release 1.0.14 (landing page):** branch `claude/landing-page-logo-flash-5782c3` (worktree
`.claude/worktrees/design-system-extraction-eaac17`, moved off upstream `92c8e87` onto `fork/main` @ `9992b99`, v1.0.13,
with `checkout -B`). The landing panel drops the CREATED BY card (the owner's ruling: no author names) for the contact
paragraph and the methods-paper title with a `(METHODS PAPER · FORTHCOMING)` tag; both CSV exports drop the authors'
`#` line outright (the owner turned down a paper-title replacement), so the block is TWO comment lines and the header is
line 3 — every test/smoke read by position moved up one (`slice(2)`, header `[2]`, first row `[3]`). The logo flash: `ack` was in router.js `SCREEN_KEYS`, so
every tick remounted the landing page and the new `.landing-hero` replayed `riseIn` (opacity 0.07 at 40 ms); `ack` is
out of `SCREEN_KEYS` and landing.js updates its checkbox and Enter from a module-scope subscription. Unit 587/587;
`tools/smoke/smoke-landing.mjs` 16/16 (9/16 before). Still naming the authors, left on purpose: README's copyright line,
`package.json` `author`, `design-reference/template.html`.

**2026-10-01 release 1.0.13:** branch `ccr-b0ba7894-fm5spq` off `fork/main` @ `7ce278f` (v1.0.12, PR #48), with
Michael's two single-commit PRs merged in unchanged by merge commits: PR #50 (`8264de8`; a stored
`processingError` gives a `fail` status, Failed, sorted first, retried by batch, blocking Mark reviewed until a run
succeeds; `LEVEL_RGB` gains C2–C7 and every outline, lumbar included, draws in the level colour; `measurementWarnings`
hides the five lines named in #46 for cervical and full-spine studies only, while status still counts them) and PR #49
(`4a7f491`; `performance.cropMethod` `search` (default) or `model`, `backend/learned_region.py` and
`backend/region_detector.py`, Crop search fallback per region). The two touch no file in common. Merged as is at the
owner's request: `backend/onnx/crop_detector.onnx` (10.7 MB) is a plain git blob force-added inside the ignored
`backend/onnx/`, not LFS like `backend/weights/`, so a retrained graph adds another blob to history; moving it to LFS
is open. Unit 587/587; backend tests not run locally (each PR's Windows/macOS workflow ran them and the bundled-model
check). Not run: a source launch. Merging the release PR to `fork/main` with a merge commit publishes v1.0.13.

**2026-09-30 release 1.0.12 (CSV keep-column lift):** branch `claude/csv-keep-column-name` (worktree
`.claude/worktrees/csv-keep-column`) off `fork/main` @ `16088cd` (v1.0.11, PR #43). It carries exactly one feature
commit cherry-picked from the held similar-cases branch `claude/image-similarity-visualization-400922` (Plan B Task 5,
`e8eb247`): `Keep column name` and `Keep N unmapped columns` on the Workspace mapping card (`KEEP_NAME`,
`keepColumnName`, `keepUnmapped`, `keepableCount` in `renderer/data/csv.js`; the card in
`renderer/screens/workspace.js`; `.workspace-keep-row` in `styles/screens/workspace.css`; two tests). The cherry-pick
applied cleanly: main's changes to those files since `efe1df6` all lie outside the mapping card. Unit 582/582. Not
run: a source launch of this tree (the card was walked by hand on 2026-09-14 on the branch it came from). Everything
else from the similar-cases work (embeddings, Find similar, comparison mode, `Export dataset`, the three outcome
fields) stays held on its branch for the owner's offline testing; when that branch later merges `fork/main`, git sees
this commit's content as already applied and only the release files conflict. The 1.0.12 release commit is on this
branch; merging it to `fork/main` with a merge commit publishes v1.0.12.

**2026-09-28 release 1.0.11:** branch `claude/happy-faraday-vjiqgk` off `fork/main` @ `03d42a4` (PR #41), with
`fork/main` @ `110ff47` (PR #42, segmental lordosis and angulation) merged in. The merges of PR #37, #41 and #42
built both installers but published nothing: `tools/packaging/publish_release.py`
refuses a version whose tag already belongs to another commit, and `package.json` still said 1.0.10. Every
publication needs the bump in `docs/release-main.md` (`package.json`, `renderer/data/version.js`, `CHANGELOG.md`,
`docs/releases/<version>.md`, the README link). The 1.0.11 release commit is on the branch; merging it to `fork/main`
publishes v1.0.11 and moves `latest-windows`. Physical GPU qualification on a workstation is unreported for this
revision (PR #41's "Draft pending Windows validation" note).

**2026-09-27 GPU processor setting:** branch `claude/gracious-ptolemy-a4pxts` off `fork/main` @ `1c83e05` (v1.0.10 and
PR #37). Windows and NVIDIA per-program GPU preferences never reached inference: the backend is a separate process and
shipped CPU-only ONNX Runtime. **Settings → Processing → Processor** now chooses the CPU (default) or a GPU the backend
lists (`GET /processors`, `backend/processors.py`); 64-bit Windows installs `onnxruntime-directml==1.24.4` by requirement
markers (never both ONNX Runtime builds in one venv; `run.py` uninstalls first). Saved as `performance.processor`: `cpu`
or the PCI identity `gpu:<vendor>:<device>[:n]`, never Windows' adapter index, which each run re-reads through DXGI
(ONNX Runtime reads its list once per process). A GPU failure retries that model on the CPU (ONNX Runtime's own silent
retry is off); `qc.processing.processor` and per-model `providers` record what ran, and the Analysis header shows GPU, GPU + CPU or
CPU from the providers. CI has no GPU: check a workstation with `spine-contour-backend.exe --verify-models`, then one
film. See `docs/gpu-processing.md` and the 2026-09-27 contract amendment.

**2026-09-11 filename grammar / note:** branch `claude/spine-contour-filename-parse-b6c1bb` off `fork/main` @
`6704586` (v1.0.7). Filename stems are read as underscore-separated fields — subject, then a timepoint, view or
`M-D-YYYY`/`YYYY-MM-DD` date in any order, then plain fields as a new `note` — by `inferFromStem`; `seedFields` seeds
`filmDate` and `note`; `studyFromFile` seeds picked/dropped films; the drawer has a fifth NOTE column and `toCsv` a
`Note` column. See the pre-op/post-op spec §8.1 (amended). A load never rewrites a stored subject, even one the old
parser stored as the whole stem (user decision: delete and re-add such films). The paired export (`data/pairing.js`,
`toPairedCsv`) now groups films into VISITS (subject + label + film date): a label's visits are numbered by date when a
subject has several, two same-day films merge under the unnoted-primary rule, a merged visit's PI-LL mismatch is
derived from the merged PI and LL, and every merge, disagreement and cross-film derivation is flagged in the toast and
in the file (spec §11.2/§11.3 amended). (2026-09-12) The study name on the Find list and the Parameters grid shares
one rule, `.study-name` at the end of `styles/screens/studies.css` (280px cap, wrap anywhere, no ellipsis; it must stay
after `.param-open`, whose `all: unset` would erase it), and the Find list's STUDY track flexes with a floor; the
sidebar's open-study card is an icon-only button when collapsed (`openStudyCard(state, collapsed)`). Both CSV exports
name a film by `studyName` (the stem) — `toCsv`'s `Study ID` holds it — and the SP-nnnn record id is shown nowhere a
person looks: not in either file, not in a tooltip (user rule 2026-09-12); `fileStem` moved to `data/labels.js`
(re-exported by `csv.js`). **Release commit `51ecba2` (v1.0.8, 2026-09-13) is on the branch, pushed to `fork`; the user
opens the PR to `fork/main` and merges it with Create a merge commit, which publishes the installers.** Read HANDOFF's
first "Where things stand" section (the rulings and what was not run) and `docs/superpowers/NEXT-SESSION.md`.

**2026-09-10 circle editing / confidence:** v1.0.7 supports 0/1/2 editable femoral circles and hides raw femoral masks. See `docs/releases/1.0.7.md` and the latest architecture amendment. Overall confidence is a categorical QC assessment, never a repurposed femoral percentage. Manual edits preserve original score provenance; reset restores QC too.

**2026-09-10 manual reference persistence:** v1.0.5 fixes calibration before study
creation and Windows path matching. Applied references/explicit clears are saved
by original-file digest and reused in calibration and prediction. See
`docs/manual-calibration-persistence.md`; retain per-image provenance and the
existing disc-height definitions. Unapplied edits are drafts, not saved references.

**2026-09-10 toolbar removal:** v1.0.4 starts from Cody's merged PR #8 (`6106463`).
The user explicitly requests pushing the tested release directly to the fork's
`main`. Settings adds `toolbarRemoval` (default false); see `docs/toolbar-removal.md`.
Fast bottom-strip cleanup precedes inference and reduces the output image/mask
height, preserving the source x/y origin. Calibration always reads the untouched
upload. Do not generalize this to top/left crops without coordinate restoration.

**2026-09-09 ONNX/localizer amendment:** `codex/onnx-localizer` starts from Cody's merged PR #7 (`c7aab15`) and prepares v1.0.3. All desktop inference uses ONNX Runtime; PyTorch builders now live in `backend/models/training.py` for export/test only. Install `backend/requirements-export.txt` and run `python tools/export_onnx.py` before development tests or launching from source. Settings adds `cropLocalizer` (default true). OFF bypasses model-based crop search/reframing while retaining cheap empty-border cleanup; ON retains the full search. The user explicitly requested this exception to the earlier always-search rule. See `docs/onnx-inference.md` and the latest architecture amendment. Package ONNX graphs/runtime, not Torch/timm/torchvision or `.pt` weights; this supersedes the older bundling advice below.

**2026-09-09 low-memory mode:** `codex/low-memory-progress` starts from Cody's merged PR #6 (`ceff2ef`) and prepares v1.0.2. See `docs/low-memory-processing.md`. `/predict-stream` now provides actual stage/count events and heartbeats; no timer-generated stages or guessed overall percentages. Keep the full crop search and HRNet presence checks in both modes.

**2026-09-09 partial-segmentation fix:** `codex/partial-segmentation` starts from the merged v1.0.0 main (`f177247`) and prepares v1.0.1. Missing anatomy is now a supported result, not a whole-image failure. See `docs/partial-segmentation.md` and the updated architecture contract. Preserve nulls and absent levels through editing, saving and export; do not reinstate all-five/S1/hip requirements or infer A/P from image side when S1 is absent.

**2026-09-09 main promotion:** `codex/release-v1.0.0-main` starts at Cody's merged PR #4 (`594e63f`) and targets `Feches/Spine-Contour:main`. It retains all 305 incoming commits and prepares v1.0.0 numbered Windows/macOS releases. Current release instructions are in `docs/release-main.md`; `CHANGELOG.md` and `docs/releases/1.0.0-commits.md` summarize the incoming history. The older branch/status notes below are historical.

**2026-09-09 combined release:** `codex/combined-next-release` combines calibration/disc-height PR #2 and accuracy PR #3, retaining both histories. It targets Cody's installer branch `ui-redesign-cw` for the v0.2.0 preview. Merging builds Windows and macOS installers; manual feature-branch builds produce review artifacts only. See `docs/releases/0.2.0.md` and `docs/release-preview.md`.

**2026-09-09 calibration integration:** `codex/batch-opencv-calibration` is based on the latest Feches studies tip (`cbe5adb`). Single and batch predictions now return source-bound image calibration; loaded studies persist it and CSV exports include it. Folder scanning is automatic without reference teaching. See `docs/batch-calibration.md` and the 2026-09-09 architecture amendment.

Electron desktop app that measures spinopelvic parameters from lateral lumbar
radiographs. A Python/FastAPI backend runs three PyTorch models locally; the Electron
main process spawns it on a random `127.0.0.1` port and polls `/health`.

**Currently mid-redesign — plans 01–06 of 07 are done; plan 07 is deferred past the first
release.** Plan 06's automated verification is green and its Gate 1 passed on 2026-09-03, but
**Gate 2 was not run** — the user chose on 2026-09-04 to skip it and hand the branch to the
developer who wrote the Python backend — and **the preview installer has never been tested with
plan 06's code in it**.

**Branch `claude/femoral-confidence-1.0.7` (2026-09-10)** — the backend developer's editable femoral
circles and overall image confidence (`ee735e1`, off v1.0.5) merged with `fork/main` @ `b083d7d` (v1.0.6) and
renumbered to 1.0.7; the Analysis header carries both his confidence badge and the status badge with disjoint
vocabularies; verification counts in `docs/releases/1.0.7.md`; next: a PR to `fork/main` superseding PR #10, whose
merge publishes 1.0.7.

**Branch `claude/studies-table-ui-updates-953945` (2026-09-10) — DONE, merged with `fork/main` v1.0.5.** It sits on
`fork/main` @ `6106463` and has been merged with `fork/main` @ `71d483f` (v1.0.5) — **`fork/main` is the trunk
now**: the backend developer took `fork/ui-redesign-cw` (the 2026-09-08 handover tip) and released v1.0.0–1.0.3 on top
of it through fork PRs #4–#8; `fork/ui-redesign-cw` is an ancestor of `fork/main`, the older
`claude/studies-ui-updates-bb040d` tip (`4f76063`) is superseded, and upstream `origin/main` still has the OLD
single-page UI and is never a base. It holds the studies-table work: spec
`docs/superpowers/specs/2026-09-10-studies-table-review-design.md` (`e6178fe`) and plan
`docs/superpowers/plans/2026-09-10-studies-table-review.md` (`f6e421b`; Tasks 1–9, its `## Ledger` at the end): Delete
over the ticked visible rows; sortable Find headers; SUBJECT editable in place; a stored `reviewedAt` and the fourth
status, Reviewed; a development-only demo toggle. On the branch before the v1.0.5 merge: unit 505/505;
`smoke-studies.mjs` 136/136; `smoke-persist.mjs` 40/40 then 47/47; `smoke-parameters.mjs` 58/58; `smoke-workspace.mjs`
100/100; `smoke-seeding.mjs` 36/36 (not re-run). The human gate passed 2026-09-10 (user). The merged tree reads unit
513/513; its smoke-suite counts are recorded in the plan's `## Ledger` and in the release PR's description once the
suites have run on the merged tree. Pushed to `fork`. **Next:** the 1.0.6 release commit, then a PR to `fork/main`
whose merge publishes the v1.0.6 installers; the packaged-build checks (no DEMO STUDIES row, no
`library-preferences.json`) run on that installer. **Done 2026-09-10:** v1.0.6 published (PR #11, `b083d7d`). The paragraphs below are historical.

**Superseded 2026-09-10 (kept for the record):** **Branch `claude/studies-table-ui-updates-953945` (2026-09-10) — PLANNED, execution not started.** It sits on
`fork/main` @ `6106463`, which is **the trunk now**: the backend developer took `fork/ui-redesign-cw` (the 2026-09-08
handover tip) and released v1.0.0–1.0.3 on top of it through fork PRs #4–#8; `fork/ui-redesign-cw` is an ancestor of
`fork/main`, the older `claude/studies-ui-updates-bb040d` tip (`4f76063`) is superseded, and upstream `origin/main`
still has the OLD single-page UI and is never a base. The branch holds the approved spec
`docs/superpowers/specs/2026-09-10-studies-table-review-design.md` (`e6178fe`) and the plan
`docs/superpowers/plans/2026-09-10-studies-table-review.md` (`f6e421b`; Tasks 1–9: Delete over the ticked visible rows,
sortable Find headers, SUBJECT editable in place, a stored `reviewedAt` and the fourth status Reviewed, a
development-only demo toggle). Unit 479/479 on this base; no code task has started. `docs/superpowers/NEXT-SESSION.md`
is the execution prompt. The branch paragraphs below are historical.

**Current branch (2026-09-06): `claude/studies-ui-updates-bb040d`**, 7 commits of user-requested
studies/UI work on top of `origin/ui-redesign-cw` @ `0022d91`, pushed to `fork`. Unit 293/293 and
every `tools/smoke/` suite green, including a new `smoke-chord.mjs`. **One thing is unverified: an
installed app now opens on an EMPTY library, and that branch of the demo gate has never run in a
packaged build** (it is `!app.isPackaged`, so every test had demos on) — check it first the next
time a preview installer exists. `origin/ui-redesign-cw` is the real trunk and carries the newer
backend; the local and fork `ui-redesign-cw` are an older lineage sharing the name, and `main` does
not contain the redesign at all. See `docs/superpowers/HANDOFF.md` before doing anything: "Handing this
to the backend author" if you are merging a new segmentation model, "Resume plan 07 here" for
what plan 06 changed under plan 07 (the contract was amended in step; the plan-07 document was
not), and "Release prerequisites" for what stands between this branch and a production release.
`docs/ROADMAP.md` carries the deferred work that has no plan yet.

**Branch `claude/preop-postop-study-fields` (2026-09-07)** sits above the studies branch (which
already carries spec task 1, the Parameters tab) and holds **spec task 2 complete**: subject, timepoint,
film date and an editable view on the record; the Workspace card's per-folder assignment table; the
drawer's Study group; the Parameters grid's timepoint, view, subject and paired-only filters (paired-only
defaults to `All paired`) and subject sort; three export columns. Plan
`docs/superpowers/plans/2026-09-07-study-fields.md` (Tasks 1–11, its `## Ledger` at the end), all
reviewed, three human gates passed, the final whole-branch review clean after one fix wave. Unit 379/379;
`smoke-parameters.mjs` 46/46; `smoke-seeding.mjs` 36/36; `smoke-workspace.mjs` 100/100. Pushed to `fork`.
**Merged back into the studies branch on 2026-09-07 (fast-forward; both branches at the same commit); the next work is spec task 4
(the paired export) or task 3 (compare with pre-op, after plan 07), each needing its own plan.**
`docs/superpowers/NEXT-SESSION.md` is the prompt.

**Branch `claude/preop-postop-paired-export` (2026-09-08)** sits on the studies tip (`adf3c19`, where task 2 was
merged back) and holds **spec task 4 complete**: `renderer/data/pairing.js` (grouping, judging, the toast), `toPairedCsv`
and `delta1` in `csv.js`, `toastDuration` in `components/toast.js`, the `Export paired CSV` button on the Parameters
filter bar, smoke section 13 and the records. Plan `docs/superpowers/plans/2026-09-08-paired-export.md` (Tasks 1–6, its
`## Ledger` at the end): every task reviewed, the human gate passed, the final whole-branch review clean after one fix
wave (`b37b759`). Unit 402/402; `smoke-parameters.mjs` 58/58; `smoke-seeding.mjs` 36/36; `smoke-workspace.mjs` 100/100;
`smoke-studies.mjs` 59/60 (one stale check since `0f8f821`, see `docs/ROADMAP.md` §5). Pushed to `fork`. **Merged back
into the studies branch on 2026-09-08 (fast-forward; both branches at the same commit). The user's next work is batch
segmentation of loaded films, ahead of a release — brainstorm it first; spec task 3 waits for plan 07 and the ROADMAP
items wait behind it.** `docs/superpowers/NEXT-SESSION.md` is the prompt.

**Branch `claude/batch-segmentation` (2026-09-08)** sits on the studies tip (`192f303`) and holds **batch
segmentation, DONE, reviewed and gated, awaiting the merge back**: spec
`docs/superpowers/specs/2026-09-08-batch-segmentation-design.md` (its §6 is HANDOFF decisions 51–66) and plan
`docs/superpowers/plans/2026-09-08-batch-segmentation.md` (Tasks 1–7, executed by subagent-driven development on
2026-09-08; its `## Ledger` at the end holds every ruling). One click on the Find tab segments the ticked or visible
unsegmented films one after another with count-only progress, a Stop and one closing toast; the Find tab has
workspace/folder filters and row ticks shared with the Parameters tab; `IN QUEUE` is `UNSEGMENTED`; `state.running`
stays a single id; `segmentStudy(studyId, {batch})` is the exported run core. Task 5's seven-check human gate passed
2026-09-08 (user). The final whole-branch review (Opus) found one delete/batch race, fixed in `9d4b267` (docs
`ec7ffff`). Unit 426/426; `smoke-studies.mjs` 103/103 (the stale diagnosis check fixed); `smoke-workspace.mjs`
100/100; `smoke-parameters.mjs` 58/58; `smoke-persist.mjs` 36/36 then 44/44. Pushed to `fork`. **The merge back into
`claude/studies-ui-updates-bb040d` waits for the user's say-so** (a fast-forward while the studies tip is still
`192f303`); after it, the release prerequisites and the ROADMAP items; spec task 3 waits for plan 07.
`docs/superpowers/NEXT-SESSION.md` is the prompt.

**Branch `claude/upstream-reconcile-2026-09-08` (2026-09-08)** is the handover tip: the batch was merged back into
`claude/studies-ui-updates-bb040d` (fast-forward to `b7789b3`), then the backend developer's trunk
`origin/ui-redesign-cw` @ `5078b1c` (ruler-based folder calibration and its screen, OCR packaging, a calibration
prompt after every nonempty folder scan, "Delete all studies" with a one-way demo-hiding preference) was merged in
as `2bf3d21`, with `5cf52c7` and `245cae2` reconciling the two sides (both demo gates coexist; delete-all,
batch and single run are mutually exclusive; delete-all prunes the shared selection). Unit 433/433; every smoke
suite green (`smoke-studies.mjs` 103/103 on a fresh launch). The studies branch is fast-forwarded to this tip and
**the same tip is pushed as `fork/ui-redesign-cw`, the branch the backend developer takes** (his merge is a
fast-forward); that push built the first preview installer to carry plan 06 and everything after it, and **the user
installed and checked it (2026-09-09): no demos in the packaged build, a batch ran, the calibration screen was
walked (each image individually — his design, ROADMAP §5), console clean.** HANDOFF's "Handing this to the backend
author" is rewritten for him.
`docs/superpowers/NEXT-SESSION.md` is the prompt.

## Read these first

| Document | What it is |
|---|---|
| `docs/superpowers/HANDOFF.md` | Current state, what's done, what's next |
| `docs/superpowers/specs/2026-08-31-spine-contour-ui-redesign-design.md` | The approved spec |
| `docs/superpowers/plans/2026-08-31-00-architecture-contract.md` | **Binding** module interfaces |
| `docs/superpowers/plans/2026-08-31-0{1..7}-*.md` | Seven sequenced implementation plans |

The architecture contract wins over any individual plan. If a plan contradicts it,
raise the discrepancy rather than guessing.

## Non-negotiables

These come from the spec and apply to every change.

- **Never display a fabricated measurement.** Absent values render `—` (U+2014), never
  `0`, never `N/A`, never a guess. This is a clinical tool; it is the single most
  important rule in the project.
- **Never label a value with a name it isn't.** The backend used to return sacral slope
  under the key `SI` (sacral inclination is its 90° complement). That rename is part of
  plan 02. Don't reintroduce the confusion.
- **No fabricated status either.** Segmentation stages/counts come from `/predict-stream`.
  Heartbeats advance elapsed time only; never invent stage labels or overall percentages.
- **Never draw a construction under the wrong measurement's name.** `state.selectedLevel`
  names which construction the viewer draws, and its domain is `'L1'`…`'L5'` | `'S1'` |
  `'PI'` | `'PT'` | `'SS'` | `'L1PA'` | `null` — not just a vertebral level. Anything
  switching on it must handle the non-level values **explicitly**; falling through to an
  `else` that assumes a vertebra is how the L1 pelvic angle row came to draw the lumbar
  lordosis line. See the architecture contract's `selectedLevel` section.
- **Never mutate the store's geometry in place.** Every edit works on a `structuredClone`
  and commits a new reference; the viewer's redraw gate and the router's key sets compare by
  reference, so an in-place mutation silently stops repainting.
- **All stage pointer and keyboard wiring lives in `renderer/components/viewer.js`.**
  `renderer/viewer/interactions.js` is pure logic with tests; do not add DOM code to it.
- **No bundler, no framework, no runtime dependencies.** Vanilla ES modules.
  `dependencies` stays empty; `devDependencies` stays exactly `electron` and
  `electron-builder`.
- **Do not loosen the CSP** in `index.html`. No CDN, no Google Fonts, no remote
  anything. Fonts are self-hosted from `assets/fonts/`.
- **Keep both electron-builder file allowlists in sync.** `package.json` `build.files`
  and `electron-builder.preview.yml` `files` must match. A missing entry does not fail
  the build — it ships an installer that opens a blank window. Both configs also carry a
  `mac` block (Apple Silicon `.dmg`, unsigned: `identity: null`); keep those two in step
  the same way.

## Commands

```bash
npm run dev                       # launch the app (starts the Python backend too)
node --test test/*.test.js        # renderer unit tests
npm test                          # same
npm run package:mac               # Apple Silicon .dmg into dist/ (needs backend-dist/ built first)
```

If the app launched from this shell dies at `app.isPackaged`, the shell exports
`ELECTRON_RUN_AS_NODE=1` (IDE-hosted terminals do); `unset` it first.

`node --test test/` (directory form) **fails** on Node 24 — it treats the directory as
a CommonJS entry point. Use the glob. Do not "fix" it back.

Backend tests:

```bash
"C:/Users/codyj/spine contour/.venv/Scripts/python.exe" -m pytest backend -q
```

## Backend API

Local only, on a random port. Four endpoints the measurement UI uses, plus the backend developer's two calibration
endpoints (`POST /calibrate`, `POST /calibration-profile`, 2026-09-07; `scipy`, `pytesseract` and the Tesseract runtime
are theirs — the venv needs the two packages for the backend to start):

Automatic ruler calibration needs a Tesseract binary: the installers bundle one, but a source
launch resolves it via `TESSERACT_CMD`, then the PATH, then the standard install folders
(`C:\Program Files\Tesseract-OCR`, `C:\Program Files (x86)\Tesseract-OCR`, or
`%LOCALAPPDATA%\Programs\Tesseract-OCR` on Windows) — see `backend.calibration.resolve_tesseract()`;
when none is found the backend logs `OCR: no Tesseract binary found ...` and every image reads
"Automatic ruler detection is unavailable."

- `POST /predict` — multipart file upload. Returns `image_png`, `mask_png`,
  `femoral_mask_png`, `measurements`, `geometry`, `qc`, `labels` (all base64 where
  relevant). Slow: locates the lumbosacral region, then runs the chosen models.
  Optional form fields `vertebra_model`, `femoral_model`, `s1_model` choose which model
  reads each structure; anything the backend does not offer is a 422, and omitted fields
  take the default.
- `POST /measure` — geometry only, no image. Returns `{measurements, geometry, qc}` (`qc` the coverage record).
  Cheap, which is what makes live re-measurement after landmark correction practical.
- `GET /models` — `{vertebrae: [...], femoral: [...], s1: [...]}`, the offered model ids.
- `GET /health` — `{"status": "ok"}`.
- `GET /processors` — `{processors: [{id, kind, name, memory_mb}]}`: the CPU, then each GPU ONNX Runtime can use.
  `/predict` and `/predict-stream` take an optional `processor` field (default `cpu`); see `docs/gpu-processing.md`.

`measurements` is `{SS, PI, PT, L1PA, LL: {'L1-S1'…'L5-S1'}}` after the plan-02 rename.
`PI–LL mismatch` is derived (`PI − LL['L1-S1']`), not returned.

`qc` review warnings read `qc.femoral.confidence` and S1/search scores in `qc.framing`, and it carries two
records the backend adds: `qc.models` (which model read each structure) and
`qc.framing` (the crop the models ran on, and whether the whole film won). A stored
result therefore says what produced it. See `backend/framing.py` for why a film is
searched at all, and for why the whole film only competes when the search agrees with
it.

The femoral heads overlap on a lateral and segment as one blob; `backend/femoral.py` fits
that blob as the union of two discs, and `qc.femoral.confidence` is how much of the blob the
two discs explain. A pair reported with near-zero separation is superimposed heads, not a
failed fit.

`PI = PT + SS` is a geometric identity, but the backend derives all three
independently. The residual is used as a landmark-quality signal, not assumed to be
zero.

Anterior, middle and posterior disc heights (L1–L2 through L5–S1) are derived from facing endplate keypoints and per-image calibration in `renderer/data/disc-heights.js`, displayed in Measurements, and exported in ordinary/paired CSV. See `docs/disc-heights.md` for definitions and blank-value rules. Spondylolisthesis slip remains unimplemented.

The backend bundle collects `timm` (the HRNet trunk) alongside the other model
packages; keep `--collect-all timm` in both workflows.

## Git

This worktree (`.claude/worktrees/spine-contour-segmentation-failures-82e370`, whose directory name predates this
work) is on branch `claude/spine-contour-filename-parse-b6c1bb` (2026-09-11 → 13), off `fork/main` @ `6704586` (v1.0.7),
carrying the 1.0.8 release commit. The sibling worktree `studies-ui-updates-bb040d` is on `claude/wrap-2026-09-11`
(older code — never launch the app from it while testing this branch; both read the same library). Two remotes:

- `fork` → `github.com/Feches/Spine-Contour` — **push here**
- `origin` → `github.com/mjayasur/Spine-Contour` — upstream, read-only in practice
  (the authenticated account has no write access)

Pushing `ui-redesign-cw` triggers only the preview installer workflow, which publishes
to a `preview-windows` prerelease. It cannot touch the production `latest-windows`
release the README links to. Keep it that way.

The triggers are **exact branch names, no wildcards** (verified 2026-09-06):
`windows-preview.yml` and `macos-preview.yml` fire on `push` to `ui-redesign-cw`;
`windows.yml` fires on `push` to `main` and additionally guards `github.ref`. So a
feature branch like `claude/studies-ui-updates-bb040d` can be pushed to `fork` as a
backup and **publishes nothing at all**. Only renaming a branch onto `ui-redesign-cw`,
or pushing to `main`, builds an installer.

## Conventions

- Conventional commit prefixes: `feat:`, `fix:`, `test:`, `chore:`, `ci:`.
- Commit after every completed task.
- Pure-logic modules get real `node --test` coverage. DOM and canvas code gets explicit
  manual verification steps — say so plainly rather than writing a fake test.
- `renderer/` is browser code and cannot resolve `node:` specifiers. Anything touching
  `node:fs` belongs at the repo root and is imported only by `main.js`.
