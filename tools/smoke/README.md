# CDP smoke harness

Trusted-input smoke checks driven over Chrome DevTools Protocol against the real,
running Electron app. The unit suite (`node --test test/*.test.js`) covers pure logic
only; canvas/pointer behaviour — drags, hover, keyboard nudges, pixel colours — is not
reachable from it. Every defect found in plans 03–04 of the UI redesign was caught by
these scripts or by a human, none by the unit suite. This directory is outside both
electron-builder file allowlists (`package.json` `build.files` and
`electron-builder.preview.yml` `files`), so nothing here ships.

## Launch and quit

```
node tools/smoke/launch.mjs            # SPINE_CONTOUR_PYTHON must point at the venv python
node tools/smoke/cdp.mjs --quit        # clean shutdown through Browser.close
```

`launch.mjs` starts the app from source, detached, on a scratch `SPINE_CONTOUR_USER_DATA`
directory (default `<tmp>/spine-contour-smoke`, wiped on each launch unless
`SMOKE_KEEP_PROFILE=1`) so smoke runs never touch a developer's real `studies.json`.
**`main.js` only honours `SPINE_CONTOUR_USER_DATA` from Task 5 onward** — until then the
app writes to its normal user-data directory regardless, which is expected, not a bug in
this harness.

**A process staying alive is not evidence of a successful launch.** A fatal startup
error shows a modal dialog and the Electron process keeps running. Always assert against
the live DOM over CDP (port 9222 by default, `CDP_PORT` to override) rather than trusting
the exit code or PID.

**And a port being open is not evidence that it is *your* app.** Electron cannot bind a
`--remote-debugging-port` another process already holds; it starts anyway with no CDP
endpoint, and the suites then drive the *older* instance still on the port — different
code, different profile — reporting results that look real. `launch.mjs` therefore probes
`/json/version` before spawning and refuses (exit 3) if anything answers, telling you to
run `node tools/smoke/cdp.mjs --quit` first (then kill stray `electron` processes if the
port stays open). To drive an already-running instance on purpose, set `SMOKE_ATTACH=1`:
it skips the spawn, touches no profile, and its ready line says `"attached": true`.

**On Windows with Node 24 the launcher's own exit code is not a signal.** `launch.mjs` prints its
`{"ready":true,...}` line and then may exit 127 with a libuv assertion
(`!(handle->flags & UV_HANDLE_CLOSING)`, `src\win\async.c`) as it detaches; the app is up and the suites drive it
normally. Observed on every launch on 2026-10-11. Confirm the launch by running a suite, not by the exit code.

## Running the plan-04 suites

For partial-segmentation regression, run `node tools/smoke/smoke-partial-segmentation.mjs`
against the scratch app. It checks L1-only display, keyboard editing, the real `/measure`
endpoint, reset and disk/page reload without screenshots. Optional local image paths run
the production batch with the actual models and save its summary under `out/partial-segmentation/`.

In order, against the launched app. Each suite expects a freshly segmented study.
`smoke-gate1.mjs` and `smoke-gate2.mjs` drag landmarks and re-measure as part of their
own checks, which is fine for those two, but it leaves the study's geometry different
from what was predicted — and `smoke-gate3.mjs` resets landmarks back to the *exact*
prediction recorded in `out/last-run.json`. Running the six suites straight through on
one study makes `smoke-gate3.mjs` fail (measured 22/23 that way); it needs its own
fresh `inject-study.js` + `run-and-wait.js` pair run immediately before it, not the one
from the top of the run, to get 23/23:

```
node tools/smoke/cdp.mjs --file tools/smoke/inject-study.js
node tools/smoke/cdp.mjs --file tools/smoke/run-and-wait.js > tools/smoke/out/last-run.json
node tools/smoke/smoke-parity.mjs
node tools/smoke/smoke-gate1.mjs
node tools/smoke/smoke-gate2.mjs
node tools/smoke/cdp.mjs --file tools/smoke/inject-study.js
node tools/smoke/cdp.mjs --file tools/smoke/run-and-wait.js > tools/smoke/out/last-run.json
node tools/smoke/smoke-gate3.mjs
node tools/smoke/smoke-chip.mjs
node tools/smoke/cdp.mjs --file tools/smoke/inject-study.js
node tools/smoke/cdp.mjs --file tools/smoke/run-and-wait.js > tools/smoke/out/last-run.json
node tools/smoke/smoke-chord.mjs
```

`inject-study.js` embeds its own tiny 157x280 sample film (the `design_src/13462cd9`
reference JPG, base64-encoded in the script) and injects it as study `SP-9000`, inserted
at the front of `state.studies` to match `addStudy`'s front-insertion (screens/studies.js),
then segmentation completes in roughly 7 seconds. `SP-9000` is a reserved id, not `SP-1000`:
from Task 6 on, a store saver persists whatever the harness injects, and a film added
through the app's native file picker on a fresh profile also lands on `SP-1000`. Using a
different id keeps a smoke run from silently overwriting a real, segmented `SP-1000`
study with an unsegmented one, and keeps repeated smoke runs from colliding with each
other in one profile.

`launch.mjs` creates `tools/smoke/out/` and writes the app's console output there as
`out/app.log`; `smoke-gate2.mjs` and `smoke-gate3.mjs` read it to count `/measure`
calls. `smoke-gate3.mjs` also reads `out/last-run.json` — the segmentation result it
resets landmarks back to — which is why every `run-and-wait.js` step above redirects
its JSON output there, overwriting it with the most recently segmented study. If you
run a suite without `launch.mjs` first (or after clearing `out/`), create the directory
yourself first; nothing else in the chain creates it.

Every suite exits non-zero on any failed check and asserts there were no console errors
during the run; a green process exit is sufficient to trust the result, no need to
eyeball output.

**Known baseline** (fresh scratch profile, this branch tip): parity 15/15, gate1
25/25, gate2 32/32, gate3 23/23 (with the fresh precondition above), chip 20/20,
chord 28/28. Use these to spot a real regression later.

`smoke-chord.mjs` covers the left+right chord pan and the cursor-anchored zoom. Its mouse
moves MUST carry the held buttons ({ button: 'left', buttons: 3 }): Chromium silently drops
pointer capture on a mouseMoved with button: 'none', which reads as "capture is lost during a
chord" and is a false negative. It drives the raw `mouse` primitive throughout, because
`cdp.click` and `cdp.drag` hardcode a single button. Since 2026-10-11 (gate feedback G4) the right button alone
windows the film, so a right-first chord begins as a window drag that the left button's arrival turns into the pan
(the suite presses the left button before any move, so the window does not change); unchanged at 28/28. Since the
review of G3/G4 (ruling R37) a right press is only a pending window drag until the pointer has moved 3 px, so the
suite's right-first chords, whose left button joins before any move, never begin one and decode nothing; not re-run
after that change.

**`smoke-label.superseded.mjs` is not in the run order and must not be added back.**
Plan-04 Task 20 built a canvas-drawn label plate; Task 21 replaced it with a DOM chip
(`.viewer-label`) and added `smoke-chip.mjs`, which is green and covers the shipped
behaviour. The old suite still tests the drawn plate, so it fails seven of its sixteen
checks against correct code (9/16, unchanged since plan 04). It is renamed rather than
deleted because it is the record of that debt — but a permanently red line beside green
ones is the same class of problem as a false green: it teaches the reader to skim
failures. Keep it out of the run order and out of any baseline. Do not fix or rewrite
it here; if the drawn plate is ever revived, that is the plan that owns this file.

## Running the plan-05 suites

**`smoke-studies.mjs` needs a profile that does not already contain `SP-9000`.** Its
step-5 check asserts the summary grows to `n+1` studies after `inject-study.js` runs,
but `inject-study.js` de-duplicates by id (it filters `SP-9000` out before prepending
it), so on a profile where an earlier suite already created that study the count does
not grow and the check fails — measured `"14 STUDIES · 1 UNSEGMENTED"` that way (the summary
read IN QUEUE until 2026-09-08). On a fresh profile every one of its checks runs
unconditionally (103 of them after the batch sections were added on 2026-09-08; 60 before
them, 28 before Task 9's). Same class of precondition as `smoke-gate3.mjs`'s above.

**`smoke-studies.mjs` segments `SP-9000` twice** (sections 7 and 8, ~9 s each), so it needs
the Python backend up and takes about 20 s longer than a DOM-only suite. `state.running` is
the running study's *id*, and the only way to prove the list badges the right study — and
that a demo study opened mid-run still shows the demo card — is to watch a real run. Two
consequences:

- **Never run it between `smoke-persist.mjs --phase run` and `--phase restart`.** Section 5
  re-injects `SP-9000` unsegmented, destroying the corrected geometry `--phase restart`
  compares against. (Pre-existing, but newly tempting now that the suite drives runs.)
- **It ends on Studies with `SP-9000` segmented and nothing open on Analysis.** Every suite
  documented as "assumes a segmented study open on Analysis" needs its own
  `inject-study.js` + `run-and-wait.js` pair *after* this one, not before it.

**Sections 10–14 (2026-09-08) segment three more injected copies of the sample film** in two
batches and fail a third on purpose (`SP-9001` has no bytes and no file). They leave
`SP-9002`, `SP-9003` and `SP-9005` segmented, `SP-9004` unsegmented and — since the 2026-10-01
Failed-status port (issue #39), which records the failure on the film — `SP-9001` Failed. A Failed
film counts under UNSEGMENTED, so the summary still ends `n+6 STUDIES · 2 UNSEGMENTED`. Section 14b
opens `SP-9001` (a Failed header pill with its dated tooltip, a red `Last run failed:` region note, a
FAILED card) and leaves it Failed, so section 15's status sort meets a Failed row; section 17
re-injects `SP-9002` and `SP-9003` as throwaway films and deletes them; section 18 changes `SP-9001`'s
Region, which clears the failure. The suite ends at `n+4 STUDIES · 2 UNSEGMENTED` and a TO REVIEW
count that depends on what the real runs produced.

**Two of its checks race the backend and can legitimately fail** (found 2026-09-04, on a
machine warm from repeated runs; four consecutive runs on hand-cleared profiles gave 56, 54, 56,
54) (the suite then had 56 checks; 151 since the 2026-10-01 port). Section 9 clicks
`Re-run segmentation`, waits only for `state.running !== null`, then navigates back to Studies and
samples the row, expecting the badge to still read `Processing`:

```
FAIL  a SEGMENTED study reads Processing while it is the running study  -> {"proc":false,"text":"Segmented","queued":0,"procRows":0}
FAIL  the summary counts the re-running study as unsegmented            -> {"proc":false,"text":"Segmented","queued":0,"procRows":0}
```

The detail object now carries `unsegRows` (the Processing, Unsegmented and Failed rows) in place of `procRows`.

Both details say the same thing: the run had already finished, so `running` was `null` again and
the badge correctly read `Segmented`. **That is the product behaving correctly and the suite
sampling a transient state it does not hold**, so do not "fix" the badge. The suite is what needs
the fix: sample the badge while the run is provably still in flight (assert before navigating, or
poll the row under the condition `s.running === RUNNING_ID` and fail only if that condition was
never observed). Until then, treat a run whose only failures are one or both of these two names
as green, and anything else as a real regression.

**2026-10-19 (header filters round): `smoke-studies.mjs` goes from 151 to 155 checks.** Section 2's header-row check
reads `STUDY, SUBJECT, REGION, VIEW, WORKSPACE, FOLDER, DATE, STATUS` (the REGION column sits between SUBJECT and VIEW).
Section 10's bar checks followed the bar: its Workspace and Folder selects are gone, so the section now opens the
WORKSPACE and FOLDER header menus (`data-find-key` `filter-workspace`, `filter-folder`) and reads their options as
labels (`Fusion2025`, `Added by hand`; `pre-op`, `design_src`), ticks the root by a click on its row, and reads the
funnel's count and title (`Filtered: Fusion2025`), the FOLDER menu narrowing to the ticked root, the summary, and that
the ticks live in the list's own `findFilters` while the grid's `paramFilters` are untouched; then ticks the folder,
types a search that matches nothing (the filters empty copy), and brings every row back with All on each menu (the
workspace All leaves the folder tick, still offered, keeping its one film) and Escape. The helpers `tickValue`,
`openFilterMenu`, `menuLabels` and `cssKey` (a backslash in a root path is doubled in an attribute selector) follow
`smoke-reviewer.mjs`'s idiom; the select helper `pick` is gone. The later `paramFilters` resets stay (they reset the
grid's key, which the list no longer reads); section 10's own reset also writes `findFilters` to its default. Measured
155/155 on a fresh scratch launch after `smoke-parameters.mjs` (58/58), the two documented race checks included.

**2026-10-19 (the final review's fix wave): `smoke-studies.mjs` goes from 155 to 157 checks.** Section 10 reads the
WORKSPACE root row's `title`, the root's full path (`C:\smoke\Fusion2025`; Added by hand has none, ruling R16). Section 7
now waits (`waitForDom`, up to 15 s) for SP-9000's card to settle into the UNSEGMENTED strip before it reads the Run
segmentation button's place and clicks it. Since ruling R15 the film's decode starts 150 ms after the open, so it could
land between that read and the click and move the button to the strip at the bottom of the stage. One run read 137/156
that way: the click hit the film, no run started, and every check that needed the run failed after it. Measured
157/157 on a fresh scratch launch, run first on it (`smoke-reviewer.mjs` followed on the same launch).

`smoke-persist.mjs` runs in three phases across two real restarts, and phases 2 and 3
read `out/persist-state.json` written by phase 1:

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-persist.mjs --phase run
node tools/smoke/cdp.mjs --quit
SMOKE_KEEP_PROFILE=1 node tools/smoke/launch.mjs
node tools/smoke/smoke-persist.mjs --phase restart
```

There is a third phase, `--phase measurefail`, but it is **not part of the standard run**
and there is currently no way to execute it. See below before trying.

**The suite reads `SPINE_CONTOUR_USER_DATA` itself** (2026-10-19): phase 1's check 11 reads the label file under the
profile folder after Save edits, so pass the launcher's folder to the suite as well as to `launch.mjs` (the same
variable in the same shell, on both phases), or that check reads a file in the default profile and the phase reads
41/42.

`SMOKE_KEEP_PROFILE=1` on the relaunch is what makes it a restart rather than a fresh
start — without it `launch.mjs` deletes the scratch profile and phase 2 has nothing to
restore. Phase 2 briefly moves `predictions/SP-9000.json` aside to exercise the
`FILM UNAVAILABLE` card and restores it in a `finally`; if a phase-2 run is killed
mid-section, check for a leftover `predictions/SP-9000.json.bak` before re-running.

Since the 2026-10-01 Failed-status port (issue #39) phase 1 also adds `SP-9010`, an unsegmented
lumbar film with no file, carrying a `processingError` and a `processingErrorAt` seeded through the
store (this suite tests that the record persists; `smoke-studies.mjs` drives the real failure path).
Phase 2 expects both fields back and the film Failed on the list and on the Analysis header, with a
dated `Segmentation failed` tooltip, before section B; and it seeds a failure on `SP-9000` before
section E's re-run, which must clear both fields. `SP-9010` stays in the profile. Never run
`smoke-studies.mjs` on the profile smoke-persist leaves behind: the Failed `SP-9010` counts under
UNSEGMENTED and is offered by the batch button, so its summary and button counts would be off by
one; `smoke-studies.mjs` always needs a fresh launch.

### `--phase measurefail` is parked — do not try to run it

**There is currently no way to make `/measure` fail without wedging the app, so this phase
cannot be exercised. Do not kill the backend to try.** An earlier version of this file told
you to; that recipe leaves Electron alive but completely undriveable, and it was measured,
not theorised — the suite dies with `TypeError: fetch failed / HeadersTimeoutError` because
CDP stops answering.

The phase exists because `recordPrediction`'s third argument is observable only when a
`/measure` **fails** on a corrected, restored study: the argument reaches nothing but the
measure queue's `measured` map (via `replaceMeasured`), and that map is read in exactly one
place — `recalculate`'s failure branch. A *successful* `/measure` overwrites the map, and
the restore only re-seeds it on a fresh mount, so the failing call has to be the first one
after a restore, in its own app session.

Every lever into that state is blocked:

- **Stub the bridge in-page** — no. `contextBridge.exposeInMainWorld` under
  `contextIsolation` makes `window.spineContour` non-configurable: property assignment
  silently no-ops and redefinition throws `Cannot redefine property`. `renderer/api.js`'s
  module exports are live bindings that cannot be reassigned from outside either, and
  `createMeasureQueue`'s `measure` is a closure parameter.
- **Kill the backend after launch** — no, and this is the harmful one. `main.js:253-256`
  raises `dialog.showErrorBox('Spine-Contour backend stopped', …)` on the backend's `exit`
  event whenever the window is up and the app is not already quitting. `showErrorBox` is
  modal and blocking, so it wedges the main process and the CDP endpoint stops responding.
  The app is alive and undriveable — this README's own "a process staying alive is not
  evidence of a successful launch" warning, arriving from the other direction.
- **Launch with a bogus `SPINE_CONTOUR_PYTHON` so the backend never starts** — no.
  `startBackend()` throws out of `waitForBackend()` (`main.js:224`) *before* `createWindow()`
  runs, and `app.whenReady()`'s catch shows its own modal at `main.js:272-275` and quits. No
  page target ever appears, so `launch.mjs` just times out.

**The correction-vs-prediction restore semantics are therefore covered by code review and by
the manual gate, not by this suite.** The reviewer traced `recordPrediction` →
`replaceMeasured` → the `measured` map → `recalculate`'s failure branch and confirmed the
third argument reaches nothing else; the product code is correct.

The phase itself is kept as written and needs no changes the day a lever exists. It
self-gates: it calls `/measure` straight through the bridge first, and if that call
*succeeds* the precondition check FAILS and every dependent assertion is reported as `SKIP`,
never `PASS` — so it can never certify coverage it did not get.

## Running the plan-06 suite

`smoke-workspace.mjs` drives the Workspace screen, the clinical data drawer and the two-step
delete end to end on a launched app: the folder scan and CSV read through `renderer/api.js`
(display-ready rejections included), the screen seeded from a fixture, the mapping override,
`Load workspace` twice, `Import from CSV`, a chip, typing into a cell, collapse/expand, the
persisted store through the bridge, and deleting a study with its sidecar. It never segments.

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-workspace.mjs
node tools/smoke/cdp.mjs --quit
```

It writes its own fixture under `tools/smoke/out/workspace-fixture/` (git-ignored) on every
run — two 1×1 PNGs `a.png` and `b.PNG`, a nested `batch/c.jpg`, a `notes.txt` that is skipped —
and, beside that folder (not inside it, so the scan skips exactly one file), an Excel-style
`tools/smoke/out/workspace-fixture.csv` (BOM + CRLF) with two matching rows, one unmatched row
and one duplicate `study_id`.

Preconditions:

- **A fresh scratch profile.** `state.fields` after the Load is asserted to be exactly the three
  keys the fixture CSV wrote, and the drawer's count label `3 FIELDS · 1 STUDY`, which holds only
  while no persisted record carries clinical values at bootstrap. `smoke-studies.mjs`
  may run before it on the same profile (the plan's order: studies, then workspace) — every
  count is relative to the starting `n` and the fixture ids come from `nextId` at run time, so
  `SP-9000` being present is fine.
- **The backend up**, because `launch.mjs` does not report ready until the window exists, even
  though this suite runs nothing through it.
- **Never between `smoke-persist.mjs --phase run` and `--phase restart`.** It writes the store
  through the saver (three records added, one deleted); `--phase restart` compares against a
  store it did not expect to change.
- It ends on Studies with two fixture studies (`a.png`, `batch/c.jpg`) unsegmented and nothing
  mounted on Analysis.

**What it cannot drive — Gate 2 human steps.** The native folder and CSV pickers
(`chooseFolder`, `chooseCsv`) are dialogs, the same class as the dropzone click in
`smoke-studies.mjs`; the suite seeds `wsFolder/wsFiles/wsCsv…` from the fixture through the
store instead. Two consequences: the pickers themselves (including cancelling one, which must
change nothing) are human steps, and so is card 01's ` · N skipped (unsupported files, links, or
folders that could not be read)` clause — `screens/workspace.js` records the skipped count in
module scope only when its own folder handler ran the scan, so a state-seeded scan renders
`3 radiographs found` without the clause, and that is what the suite asserts.

**Known baseline** (fresh scratch profile, this branch tip): unit 505/505
(`node --test test/*.test.js`); `smoke-studies.mjs` 136/136 — section 16 gained two groups on 2026-09-10. The
first is spec 7.3, a rebuild mid-edit (forced through another row's tick, so nothing about the edited row
changes): the rebuild re-creates the editor with the draft, the focus and the caret, and the DESTROYED input's
deferred `blur` commit no longer fires one microtask later to write the half-typed draft to the record and close
the editor update() had just re-focused — the removal-blur guard (`!input.isConnected` in the editor's `onBlur`)
fixed that defect on 2026-09-10, and its two checks ("a rebuild while the editor is open keeps the editor, the
draft and the caret (spec 7.3)" and "the rebuild, and the Escape after it, leave the stored subject alone") pass.
The suite still writes the stored subject back afterwards — a no-op while the editor survives a rebuild, so a
regression of that fix cannot reach the checks below it. The second group is spec 8.2, a Reviewed row on the list: `badge badge-ok`/`Reviewed`, the
summary's TO REVIEW count following the mark, and the derived badge restored when it is cleared — all three
pass. Its stale diagnosis check was fixed 2026-09-08 (it
searches "meyerding", a word only SP-0042 carries); its `readProgress()` helper was fixed 2026-09-10 to strip the
nested `.study-processing-detail` span before reading `.studies-progress-text` (upstream commit `63b3484` nested
the live backend stage/detail inside that element), which is why the three progress checks ("the bar shows 0 of 2
done...", "after the first film the bar reads 1 of 2 done...", "Stop marks the batch stopping...") pass again — a
suite fix, not a product change; sections 10–14 run three real batches (two films, one
unreadable film, two films with a Stop), about three more real runs, so the suite takes roughly a minute longer;
sections 15–17, 2026-09-10, cover the sortable headers, the SUBJECT editor and Delete selected; it injects and
deletes SP-9002 and SP-9003; it must run on a FRESH launch, never after `smoke-workspace.mjs` on the same
instance, whose loaded films are still unsegmented (summary reads n+1 studies, 1 unsegmented then reads 3
UNSEGMENTED, 2026-09-08);
`smoke-workspace.mjs` 100/100 — measured 96/100 on 2026-09-10 (four FAILs, all null summary-parse reads) because
its `summaryParts()` regex (line 119) still expected the old two-clause summary against the studies-table spec's
third "· N TO REVIEW" clause (added by Task 4, already in this tip); the Task 7 addendum extended that regex
the same way `smoke-studies.mjs`'s own `summaryParts()` was fixed in this task, and a fresh run now reads 100/100
(see `tools/smoke/out/task7b-workspace.txt`); re-run 2026-09-10 on the merged `fork/main` v1.0.5 tree after the
shared-`addedAt` fix to `loadWorkspaceStudies` (a workspace load's records now stamp one timestamp instead of one
per record, so the Find tab's newest-first default sort keeps scan order), 100/100 again;
`smoke-parameters.mjs` 58/58; `smoke-seeding.mjs` 36/36 (re-run 2026-09-10 on the merged tree; the suite's own
`EXPORT_HEADER` constant gained the fifteen disc-height columns upstream's CSV export already carried; re-measured 2026-10-11 on the level-editor tree, 34/36 until the suite's
expectation followed the export's current columns and header line, then 36/36, see the seeding section); `smoke-persist.mjs` 40/40 then
47/47 — phase 1 marks SP-9000 reviewed and sets its subject after the last nudge; phase 2 asserts both survived
and that the re-run cleared the mark. Every check in the suite runs
unconditionally; there is no skip path.

**2026-10-01 (issue #39, the Failed-status port on 1.0.13):** `smoke-studies.mjs` goes from 136 to 151
checks (the header pills in sections 5, 7 and 12; the Failed pill with its dated tooltip and the
summary after section 11; the pills after the first batch turn and around Stop; section 14b's four
and section 18's four) and several are reworded; `smoke-persist.mjs` gains one check in phase 1 and
six in phase 2; `smoke-workspace.mjs` keeps its 100 checks, two of them updated (the hint and the
badges after Load). Measured 2026-10-02 against the real app on this branch, each suite on a fresh
scratch profile (unit 614/614): `smoke-studies.mjs` 151/151; `smoke-workspace.mjs` 100/100 (its first
run read 98/100: the two mapping-select checks still expected the option lists from before 1.0.12's
`Keep column name (<header>)` option, fixed in `97b7478`); `smoke-persist.mjs` 41/41 then 53/53. These
supersede the counts in the known baseline above, which predate 1.0.13.

2026-10-19 (header filters round): `smoke-workspace.mjs` keeps its 100 checks, one reworded and tightened to the new
truth: the loaded film's VIEW cell now reads the empty string with the placeholder `Unknown`, where it read the seeded
`Standing lateral` (a film whose folder and name name no view loads with the Unknown view, null). The load toast's
seeding counts did not move. Re-run 2026-10-19 on a fresh scratch launch after `smoke-parameters.mjs`,
`smoke-studies.mjs` and `smoke-reviewer.mjs`: 100/100.

## Running the Parameters suite

`smoke-parameters.mjs` drives the Studies screen's Parameters tab (pre-op/post-op spec task 1):
the tab strip, the grid over the demo library, the segmented-only and workspace filters, a
measurement sort, the export button's disabled state, ticking rows to export a chosen
subset, the paired export's button states and its file and toast text through the page's own
`pairStudies` and `toPairedCsv` (2026-09-08; the save dialog is the human's), and the tab and
sort surviving a trip to Analysis. DOM-only, no segmentation, no backend
call; a few seconds. It injects `SP-9100` (unsegmented) and `SP-9101`–`SP-9103` (segmented, subjects S001 Pre-op/Post-op and S002 Pre-op, workspace root
`C:\smoke-fixture\Fusion2025`) into the store and removes all four in `finally`. Run it first on a
fresh launch, before the suites that add real films (`smoke-studies.mjs`, `smoke-workspace.mjs`,
`smoke-persist.mjs`): its `Added by hand` check assumes only the demo studies lack a workspace
root.

```
node tools/smoke/smoke-parameters.mjs
```

Every selector is a `data-param-key` or `data-study-id`. Baseline: 58/58 (2026-09-07: the study columns, the timepoint, view, subject and paired-only filters, and the subject sort; 2026-09-08: the paired export).

## Running the seeding suite

`smoke-seeding.mjs` drives task 2 of the pre-op/post-op spec: the Workspace card's folder table over
a fixture with `pre-op/`, `post-op/` and `flexion/` subfolders and a CSV carrying `subject_id`,
`timepoint`, `film_date` and `view`; a row changed before Load; Load and its message; the four
study fields read back from the store and from disk; the Parameters grid under the timepoint,
paired-only and subject filters; the export's header and first row through the page's own
`toCsv`; and the drawer's Study group, including a typed timepoint, a date, a cleared view and
Import from CSV. DOM-only, nothing segments; about ten seconds.

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-seeding.mjs
node tools/smoke/cdp.mjs --quit
```

It writes its fixture under `tools/smoke/out/seeding-fixture/` (git-ignored) and the CSV beside it
on every run, adds five records through Load and removes them in `finally`. It may run before or
after the other suites on one instance, but never between `smoke-persist.mjs --phase run` and
`--phase restart`. Not driveable: the native pickers, the datalist and date-picker popups, and
the save dialog. A silent run has thrown — re-run it bare. Baseline: 36/36.

2026-10-11: the suite's `EXPORT_HEADER` and its first-row expectation follow the export's current shape: the Spine
region and Anterior image side columns after Note (the fixture films are region `auto`, so `csv.js` writes them and the
row reads `auto` then an empty side), the ten lumbar segmental columns from 1.0.11 before Age, and the header on line
[2] with the first row on [3] since 1.0.14 dropped the authors' line. The suite had read 34/36 against correct code
since those changes; it reads 36/36 again (re-run 2026-10-11, fresh `%TEMP%` profile, CPU).

2026-10-19 (header filters round, the Unknown view): six pins followed the app, none loosened, and the count stays
36. A folder that names no view now infers `null` (the Unknown view), not Standing lateral, so `ROWS_AT_SCAN` and the
rows read back after the table edits read `view: null` for the root, `post-op` and `pre-op` (before the pre-op row is
changed; `flexion` still reads Flexion lateral from its name); the table's VIEW select rests on Unknown, whose option
value is the empty string, so `tableRows()` reads `value || null`; `post-op/S001` loads with `view: null`; the export's
first row reads `S001,,S001,Post-op,,,Unknown` (an empty view cell, and the Spine region cell reads the label, so an
unrun film that names no region reads `Unknown` where the cell once wrote the requested `auto`); and a cleared drawer
VIEW cell stores `null`, the Unknown view, where it once stored an empty string. The load toast's counts did not move.
Re-run 2026-10-19 on a fresh `%TEMP%`-style scratch profile: 36/36.

## Running the landing suite

`smoke-landing.mjs` drives the landing gate: the panel's copy (no author names, the contact line,
the methods-paper title and its status tag), then the acknowledgement ticked and unticked by real
clicks, with the page and its hero logo checked to be the same nodes afterwards and the logo's
riseIn not running again (a remount replays it: the logo blinks out and fades back in). It ends
by entering the app, so it needs a FRESH launch still on the gate, and runs first or alone.
DOM-only, a few seconds.

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-landing.mjs
node tools/smoke/cdp.mjs --quit
```

Baseline: 16/16 (2026-10-01; 9/16 before the fix, the logo at opacity 0.07 40 ms after the click).

## Running the level editor suite

`smoke-levels.mjs` drives the vertebral level editor (plan `docs/superpowers/plans/2026-10-10-level-editor.md`,
Task 14; user doc `docs/level-editor.md`) against the real app: the Vertebral levels panel, placing a level,
unchecking one, Save edits and the label record on disk, Discard and the exit prompt, femoral rim points and FIT,
window / level (in edit mode, and since 2026-10-11 outside it, with the right-button drag and the double right-click),
the keyboard, the per-study stash, the main process's label-file name check, (since 2026-10-12, gate feedback G6)
the label record Mark reviewed writes for a film that has none, (since 2026-10-13, gate feedback G7) where the
level plates sit and their drag, and (since 2026-10-15, annotation editor round 2) the Hand-placed status on a failed
film placed by hand, REVERT per level and the comment box. Two phases:

```
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-levels-smoke SPINE_CONTOUR_PYTHON=<main checkout>/.venv/Scripts/python.exe node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<the same folder> node tools/smoke/smoke-levels.mjs                                  # phase dom
SPINE_CONTOUR_USER_DATA=<the same folder> SMOKE_PHASE=film node tools/smoke/smoke-levels.mjs <copy of a real film>
node tools/smoke/cdp.mjs --quit
```

- **The profile.** The suite reads the records it saves from `<userData>/labels/`, where userData is
  `SMOKE_USER_DATA`, else `SPINE_CONTOUR_USER_DATA` (pass the value you launched with), else launch.mjs's default.
  Always a scratch folder under `%TEMP%`, never the real `%APPDATA%\spine-contour`.
- **Section 11's delete scrolls first** (2026-10-19, header filters round). The Find row's Delete control and its
  Confirm sit at the table's right end, past the window's edge at the default 1166 px viewport (the table scrolls
  sideways; the REGION column made it 100 px wider), and a click at a rect outside the viewport lands on nothing, so the
  suite scrolls each into view (`scrollIntoView`, as `smoke-studies.mjs`'s `clickAt` does) before clicking. Without that
  the dom phase read 143/145 (the stash check and the disk check after the delete); with it, 145/145. Gate feedback G1
  then tightened the table's tracks (a 996 px sum inside the page column's 1088 px) and made the trash cell sticky at
  the right edge, so the control is in reach without the scroll on an ordinary window; the suite's scroll stays, harmless.
- **A hidden window stops animation frames** (2026-10-19, gate feedback G1). While the app sits behind another window,
  Chromium fires no `requestAnimationFrame` and throttles timers, so a suite that waits on a frame never sees it and
  every settle takes longer. The Studies screen's return-to-row scroll waits on a zero-delay timer for that reason.
  Suites still pass in a hidden window (`smoke-reviewer.mjs` 131/131, `smoke-levels.mjs` 145/145 on 2026-10-19), but
  slowly; bring the window to the front when nothing else is being driven on the machine.
- **Edit waits until it can take the click** (2026-10-19, the final review's fix wave). `enterEdit` waits until the
  Edit tool is enabled AND is the topmost element at its own centre. Until a film is on the stage, its run card covers
  the toolbar. Since ruling R15, an unsegmented film's preview or decode starts 150 ms after it opens, so section 12's
  click on Edit for `SP-9301` (an Auto detect film whose run failed) landed on the FAILED card at about +148 ms, and
  edit mode never started. The dom phase read 130/145: the level summary, the placement, the record and Mark reviewed
  all followed from that one missed click. A capture-phase pointer log showed the target as `DIV.run-card`, and with
  the settle switched off as a test the phase read 145/145. With the wait, 145/145.
- **Phase `dom`** (the default) runs no model and reads no real film: two canvas-drawn 600x800 films. `SP-9300` is a
  segmented fixture with the prototype's geometry (L1, L2, L4, L5, S1 and two heads; L3 missing; an all-zero mask),
  measured by the real `/measure`, with a sidecar and a prediction id so it restores like a model result. `SP-9301`
  is an unsegmented film written to `%TEMP%\spine-contour-levels-films\levels-hand-placed.png` and decoded by the real
  `/decode`; it is placed by hand. Since 2026-10-15 (annotation editor round 2) it is seeded as a film whose run failed:
  `processingError` `No spine was found on this film.`, `processingErrorAt` `2026-10-10T08:00:00.000Z`, which the first
  level placed by hand clears. Neither endpoint needs the model graphs. About 40 s.
- **Phase `film`** segments ONE real lateral lumbar film as `SP-9302` with the real models (region Lumbar), so the
  backend needs the ONNX graphs. A worktree's `backend/onnx/` holds only the tracked `crop_detector` and
  `view_classifier` pairs, so the other graphs are linked in from the main checkout (hard links on 2026-10-10, since
  the folder holds tracked files a directory junction would hide; `backend/onnx/` is gitignored, so they never reach a
  commit). Pass a COPY of the film, made under `%TEMP%`, never the original: the record names the copy. **A real film
  is on screen in this phase: the suite takes no screenshots, and none may be added; every check is a DOM, store or
  file read.** About a minute on the CPU.
- **Ids** `SP-9300`–`SP-9304`, reserved for this suite (`SP-9303`, a study with no film, only for section 17 to open
  and leave; `SP-9304`, a second copy of the segmented fixture with all five lumbar bodies, its own file name
  `levels-review-check.png`, sidecar and prediction id, for section 18). `finally` removes the studies, their sidecars,
  their label records (`levels-review-check.label.json` among them) and any stashed editor, deletes the
  synthetic film, and resets `editing`, `levelEditor`, `filmWindow`, `platePositions`, `selection`, `screen`, `openId`
  and `measurementDrafts`. The dom phase prepends its studies and leaves the rest alone, so it may
  follow other suites on one launch; never run it between `smoke-persist.mjs --phase run` and `--phase restart`.

What it checks (numbers as in the plan's Task 14 brief): (1) Edit opens the panel, hides the tabs and the run card, and
the eyebrow and the edit bar read `EDITING SEGMENTATION`; (2) the summary `7 PLACED · 1 TO PLACE · 8 NOT VISIBLE`, the
Lumbar count, the group boxes, L3 `Not placed`; (3) Place… on L3, `PLACING L3 · 1 OF 4`, four step chips, four clicks
to `Manual`, L3 in the study and `LL['L3-S1']` measured, and (gate feedback G2, 2026-10-11) the step chips choosing the
next point: the fourth chip reads `PLACING L3 · 4 OF 4` and is current, a film click marks it done and the label goes
back to the first empty step (`1 OF 4`), the first chip reads `1 OF 4` again before the full placement; (4) UNDO and
CANCEL mid-placement, and UNDO after the out-of-order IP clears it (`4 OF 4` again, the chip no longer done); (5)
unchecking S1, its note `LL, PI, PT, SS, PI–LL, L1PA and L5–S1 will show —`, `s1_superior` and PI null; (6) Save
edits, the toast
`Saved 2 edits to the label record.`, `labels/levels-ui-check.label.json` valid against the schema (through
`test/fixtures/schema-check.js`), no SP id in it, `labelFile` on the study, and (gate feedback G5, 2026-10-11, plan
D18) each level's `edited_points`: L3 (manual) `['sa','sp','ia','ip']`, S1 (not visible) and L1 (segmented) `[]`, every
level and both heads carrying a list (empty unless edited or manual), and the record's `edits` equal to the summary the
suite computes from the record's own entries (one manual level, 4 points placed, none moved); (7) the exit prompt, Keep editing, Discard
and `Discarded 1 change.`, the Measurements panel back with PI `—`; (8) Head 1 re-placed from two rim points, FIT, then
a rim-point drag refits it; (9) the W/L panel on a film whose source is gone says `The source film could not be
found.`; (10) Escape cancels a placement and stays, Escape with nothing open and nothing unsaved leaves with no prompt;
(11) the stash across opening another study from the list, brought back by Edit, dropped by deleting the study (the
delete also removes its label record and sidecar); (12) contours: `null` for every body level of a film with no mask
outline (the fixture and the hand-placed film), at least 3 points for every segmented body level of the real film and
`null` for its edited one; also the hand-placed film's own record, `isHandPlaced`, and its original kept on the stage
outside edit mode (R16); (13) `saveLabelRecord('..')` and `saveLabelRecord('a/b.label.json')` rejected by the main
process with `Invalid label file name.`; (14) `hasStashedEditor` read from the page's own `renderer/level-editor.js`;
(15) Re-run disabled while editing, titled `Finish editing before re-running segmentation` (R17); (16) window / level
`ready` on a decoded film with the chip `W … · L …`, a drag changing both numbers, RESET, the sliders and DONE (both
phases: the synthetic film's 8-bit window and the real film's), and the chip hidden while the source is unavailable;
(17, dom; gate feedback G3 and G4, 2026-10-11, plan D15–D17) window / level outside edit mode on the hand-placed film
just left: the window kept on leaving edit mode, the W/L button shown, enabled and not pressed, the chip, the panel
under the toolbar (top 64) with its hint, a left drag with the panel open windowing by (−80, −40) from inside L1 and
selecting nothing, Escape closing the panel first (then the same press selects L1 and Escape clears it), a right-button
drag with the panel closed lowering the width and the level by (−80, −40) with the chip following and the windowing
classes gone after the release, a double right-click restoring the default, entering edit mode keeping the window,
another study opened (`SP-9303`, no film: its W/L button disabled) resetting it, the film reopened with no window until
asked for and the panel at the default, and a right-button drag on a film with no window yet decoding it and windowing
from its first move after. The window is read as `window.__lv.filmWindow()` (the store's `filmWindow`; the level
editor has carried no window since G3). The right-button gestures use the raw `mouse` primitive with the held button
on every event (`rightDragVia`, `doubleRightClick`). The review of G3/G4 (2026-10-11, rulings R35–R37) adds seven
section-17 checks, each where its film is on the stage: on `SP-9300` before section 1, before any window was asked for,
a right press released without moving leaves `filmWindow` null, the chip without W/L and the stage without the
windowing classes, and a right-first chord (the left button joining before any move) pans and leaves it so (R37); in
section 9, with the panel closed over `SP-9300`'s unavailable film, a right drag toasts `Window / level is unavailable.
The source film could not be found.` exactly once (R31); on `SP-9301`, a right drag that starts on the black surround
(a point `document.elementFromPoint` says is `.viewer-host`) windows by (+80, +40), a right drag while placing L3 in edit
mode windows by (−80, −40) and leaves the placing's points as they were (then CANCEL ends it), with Pan pressed and the
panel open a left drag windows and does not pan (R36), and with Pan pressed and the panel closed a right drag windows
and does not pan (Pan unpressed after). The no-window right drag is now two checks: the drag decodes the film once it
moves and leaves it at its default window, then the next right drag windows from its press by (−80, −40). (The first
version asserted a window change within one drag whose start waits for the decode; under R37 the decode starts at the
first move, so that would depend on how many separate moves Chromium delivers.) (18, dom, last; gate feedback G6,
2026-10-12, plan D19, rulings R40 and R41) Mark reviewed writes the label record of a film that has none: `SP-9304`,
opened from the list and restored from its sidecar (the precondition reads the prediction snapshot through the page's
own `components/viewer.js` `getPrediction`), with no record and Mark reviewed enabled; outside edit mode a click on the
Analysis panel's `.analysis-review` stamps `reviewedAt`, and (review round 1 of G6, R42) `SP-9301` is opened from the
list straight after the click, without waiting for the write, its load decoding its original and taking the single
image cache (`SP-9300` was deleted in section 11); within 10 s the study names `levels-review-check.label.json` and
the file is under `<userData>/labels/`; the toast `Saved the label record.` and no `Marked reviewed. The label record
could not be written:` toast; the record valid against the schema; every level and head `segmented` or
`not_visible`, every `edited_points` empty, `edits.edited` and `edits.manual` 0 and `edits` equal to the summary
computed from the entries; still no edit mode and no level editor. (R42) Once `SP-9301`'s decoded original holds the
cache (the page's own `ensureFilm`), the page's own `screens/analysis.js` `imageInfo('SP-9304', { storedOnly: true })`
reads the sidecar: the record's `sha256`, width and height, a mask, and `sidecarGeometry` equal to the study's
geometry; a second such read comes from the sidecar too (so the first cached nothing), `SP-9301` still open and no
toast. (`SP-9304`'s original does not exist, so the suite cannot show the decode race itself; the wiring test pins
that the review write asks for the stored image only.) Then `SP-9304` is opened again and, once the toast has gone,
unmark and mark again leave one record of that name, not written again (the same `saved_at`), and no second toast.
Nothing else in the suite clicks Mark reviewed; `smoke-persist.mjs` phase 1 clicks it in 11b on a study whose record
section 11 has just saved, so that click writes nothing (unchanged, no check added).
(19, dom; gate feedback G7, 2026-10-13, plan D20, rulings R43 and R44) The level plates, on `SP-9300` in edit mode
straight after section 3 (L3 just placed by hand and selected). The plates are read as the stage last drew them, in
image px, through the page's own `components/viewer.js` `drawnPlates()`. Seven checks: every plate drawn (L1–L5 and
S1, none for a head) lies outside its level on the posterior side — the fixture faces left, so a body's plate meets
none of its quad (a separating-axis test) and starts right of its anchor, S1's right of SP; over a plate the stage
carries `is-over-plate` and a press on it `is-dragging-plate`; a left drag on L3's plate by (40, 20) client px sets
`platePositions.L3` to that travel in image px (the canvas's own ratio on each axis) and nothing else; the rect moves
by the same, its size unchanged, with L3's geometry and the unsaved count untouched and the drag class gone after the
release; with L3's plate dragged over its SA handle the handle wins (the hover is `is-over-handle`, and a press starts
the handle's drag with SA focused, the offsets unchanged); a double-click on the plate, clear of the handle's grab,
puts it back where it was first drawn (`platePositions` `{}`); and after L1's plate is dragged, opening `SP-9301` from
the list resets `platePositions` to `{}` (FRESH_VIEW), and back on `SP-9300` (Edit, its stash restoring L3) every plate
is where it was first drawn. Section 5 then goes on from section 3's state.
(Annotation editor round 2, 2026-10-15; spec `docs/superpowers/specs/2026-10-15-annotation-editor-round-2-design.md`)
Section 12 gains six dom checks on the failed `SP-9301`: its header pill (`.analysis-status .badge`) reads `Failed` before
Edit; after the four clicks that place L1 by hand the study's `processingError` and `processingErrorAt` are null and the
pill reads `Hand-placed` (§4.3: the measure queue's own write clears the failure). (The round's final review, I1; two
more checks, eight in all) Discard (`.lv-discard`) then takes L1 off: the pill reads `Failed` again, the study's
`processingError` and `processingErrorAt` are the fixture's again and its `measurements` and `geometry` are null (no
`/measure` for an empty hand-placed film; the screen's `clearResult` puts back the failure the film carried at Edit);
the same four clicks place L1 again and the pill reads `Hand-placed`, so Save edits still toasts `Saved 1 edit` and
the rest of the section runs as before. Outside edit mode, after section 17's
checks, Mark reviewed is enabled with its note hidden, a click makes the button read `Reviewed …` and the pill `Reviewed`
(the film has a record already, so the mark writes nothing), a second click returns the pill to `Hand-placed` (§4.4), and
the Find list's row reads `Hand-placed`; the film is then opened from the list again, so section 13 starts where it did.
(20, dom) REVERT, on `SP-9300` back in edit mode after section 7 with nothing unsaved: L4's geometry moved 5 px right
through the page's own `renderer/level-editor.js` `commitHandleMove` reads `Edited`, with `[data-level-key="revert:L4"]`
on its row and `1 UNSAVED CHANGE`; REVERT puts it back to `Segmented` with the button gone, focus on the row's select
button (spec §5.3) and `NOTHING TO SAVE`, the editor's L4 `source` `model` and the study's L4 superior endplate equal to
the model's after `/measure`; Head 1 moved 4 px reads `Edited` with its row's `.lv-actions.is-stacked` holding
`place:FH1` then `revert:FH1`, and its REVERT leaves it `Segmented` with `rim` null and `NOTHING TO SAVE`. Five checks;
the dashed model ghost is canvas-drawn and not asserted. (21, dom) The comment, straight after: typed into
`textarea.lv-comment-input` (`Input.insertText`, the harness's `typeText`) it is `1 UNSAVED CHANGE` with Save edits
enabled; a rebuild through the page (`toggleGroupOpen('thoracic')`) keeps the focus in the box, its text and its caret
at 16; Escape typed in the box leaves edit mode alone (still editing, no prompt, the box still focused); Save edits
toasts `Saved 1 edit to the label record.`, the record's `comment` and the study's `labelComment` read
`Hardware over L4` and the footer `NOTHING TO SAVE`; ` more` typed after it is one unsaved change, and Discard toasts
`Discarded 1 change.` with the box back to the saved text; Escape (focus first on L1's select button, since Discard is
disabled with nothing unsaved) leaves edit mode and the Analysis panel's `.analysis-comment` shows the text read-only;
Edit again reads it back into the box with the block hidden and `NOTHING TO SAVE`. Nine checks; section 21 leaves
`SP-9300` in edit mode, and section 8 enters edit mode only when it is not already in it. (The round's final review,
I2; two more checks, eleven in all) The first keystroke, `H`, reads `1 UNSAVED CHANGE` and rebuilds the panel (the
comment starts to differ from the saved text); Ctrl+Z (`cdp.key('z', { ctrl: true })`, the harness's key helper with
its new `ctrl` modifier) undoes it to an empty box and `NOTHING TO SAVE`, since the panel's foot is never detached by a
rebuild; and the thoracic rebuild leaves `.lv-foot` and `.lv-comment` the same nodes (a property set on each before it
survives) with a new `.lv-list`, the panel's children `lv-head`, `lv-list`, `lv-foot` and the foot's `lv-comment`,
`lv-status`, `lv-actions-row`. (Before the fix the Ctrl+Z step was an `info` line that read `"H" -> "H"`: the old
rebuild detached the box and lost its undo.)
The film phase also saves a record whose `image.sha256` is 64 hex characters and whose `model.version` is the run's,
and (G5, D18) whose edited level, moved by the SA handle drag and the ArrowRight nudge, lists `edited_points` `['sa']`,
exactly the corners whose value differs from its `model_corners`, with `edits.points_moved` the sum of the edited
entries' lists and the whole `edits` block equal to the summary computed from the entries.

**Known baseline** (2026-10-10, branch `worktree-level-editor`, a fresh scratch profile, Windows 11, CPU processor):
phase `dom` 75/75, phase `film` 23/23 (one copied OLIF lumbar film; L1, L2, L4 and L5 segmented with contours of 9 to
15 points, L3 edited by a handle drag and a nudge, contour null). (2026-10-11, gate feedback G2) The dom phase gains
four step-chip checks in sections 3 and 4, so it should read 79/79; not re-run when they were written. (2026-10-11,
gate feedback G3 and G4, `8cf213d`) Section 17 adds fifteen dom checks: dom **94/94** (79 before; G2's four pass among
them) and film **23/23**, measured on one fresh `%TEMP%` profile, with parity, gate1–3, chip and chord green after it
on the same launch. (2026-10-11, the review of G3/G4, `8332dfb`) Eight more dom checks (seven new, and the no-window
right drag split in two): dom **102/102**, measured on a fresh `%TEMP%` profile (DOM, store and file reads only, no
screenshots); the film phase and the other suites not re-run. (2026-10-11, gate feedback G5, plan D18) Section 6 gains
three dom checks and the film phase two. Measured on one fresh `%TEMP%` profile (DOM, store and file reads only, no
screenshots): dom **105/105** (102 + 3) and film **25/25** (23 + 2, one copied OLIF lumbar film). (2026-10-12, gate
feedback G6, plan D19) Section 18 adds seven dom checks: dom **112/112** (105 + 7), measured when it was written on a
fresh `%TEMP%` profile (CDP port 9333; DOM, store and file reads only, no screenshots); the film phase is unchanged
and was not re-run, nor were the other suites. (2026-10-12, review round 1 of G6, R42) Section 18 opens `SP-9301`
straight after the click and adds two dom checks for the stored-only read: dom **114/114** (112 + 2), on a fresh
`%TEMP%` profile (CDP port 9333; DOM, store and file reads only, no screenshots). (2026-10-12, after G6 and its review
round 1) Re-measured on fresh `%TEMP%` profiles, one app at a time, DOM, store and file reads only, no screenshots:
levels dom **114/114** and film **25/25** (one launch); persist **42/42** then **55/55** (the first run of the run phase
read 41/42, its 5 s wait for `studies.json` to hold the seeded SP-9010 timing out; the re-run on a fresh launch read
42/42); studies **151/151**. (2026-10-13, gate feedback G7, plan D20, branch `claude/level-plates`) Section 19 adds
seven dom checks: dom **121/121** (114 + 7), measured when it was written, twice on one launch, on a fresh `%TEMP%`
profile (CDP port 9341; DOM, store and file reads only, no screenshots). (2026-10-13, after G7, release commit
`27ae4b0`) Re-measured on fresh `%TEMP%` profiles, one app at a time, DOM, store and file reads only, no screenshots:
levels dom **121/121** and film **25/25** (one launch, one copied OLIF lumbar film); on a second fresh launch the
plan-04 chain in README order: parity **15/15**, gate1 **25/25**, gate2 **26/26** (handle drags still win over
plates), gate3 **26/26**, chip **20/20**, chord **28/28**; no FAIL line in any of the eight runs. (2026-10-15, annotation
editor round 2, branch `worktree-annotation-round-2`) Section 12 gains six dom checks, sections 20 and 21 five and nine:
dom **141/141** (121 + 20) and film **25/25** (one launch, a fresh `%TEMP%` profile, one copied OLIF lumbar film; DOM,
store and file reads only, no screenshots). Every other suite this workstation runs was re-measured the same day, one
app at a time on fresh `%TEMP%` profiles, no FAIL line in any: landing **16/16** and parameters **58/58** first on one
launch, then on it parity **15/15**, gate1 **25/25**, gate2 **26/26**, chip **20/20**, chord **28/28** and gate3
**26/26** (run last, after its own fresh inject + run: its first attempt threw before connecting, because a PowerShell
5.1 `>` redirect writes `out/last-run.json` with a UTF-8 BOM that `JSON.parse` refuses; write that file from a shell that
adds none, as Git Bash's `>` does); studies **151/151**, workspace **100/100** and seeding **36/36** on one
launch; persist **42/42** then **55/55**; femoral-confidence **16/16** then **5/5** (`SMOKE_PREDICTION` a copy of that
day's sample-film `predictions/SP-9000.json`); disc-heights **13/13**, partial-segmentation **8/8** and accuracy
**17/17** on one launch; global-sva **21/21** (its own app); onnx-localizer **10/10** (one copied lumbar film);
manual-calibration save **5/5**, batch **7/7**, verify **5/5**; processing **15/15** (two copied lumbar films).
`smoke-studies.mjs`'s own status rank follows `STATUS_RANK` with `hand` (`fail 0, proc 1, unseg 2, rev 3, hand 4,
seg 5, ok 6`; a `badge-hand` row ranked 9 before) and its TO REVIEW expectation in 16c treats a `badge-hand` row as it
treats `badge-rev` (spec §4.2: Hand-placed counts in TO REVIEW); its count is unchanged. Not run: cervical and
segmental (no lateral cervical film here, and both screenshot the film), and `smoke-calibration.mjs` (it needs ruler
films reading 27.1, 35.8 and 41.5 mm, and screenshots them). (2026-10-15, the round's final review fix wave, `7be532f`)
Section 12 gains two dom checks (Discard on the hand-placed failed film reads Failed again; L1 placed again reads
Hand-placed) and section 21 two (Ctrl+Z after the first keystroke, now a check; the foot and comment block kept as the
same nodes through a rebuild): dom **145/145** (141 + 4) and film **25/25**, each phase pair run on its own fresh
`%TEMP%` launch, twice (one copied OLIF lumbar film; DOM, store and file reads only, no screenshots); studies
**151/151** on a separate fresh launch. The other suites were not re-run.

## The landmark-editor suites after the level editor (2026-10-10)

The level editor (plan 2026-10-10) replaced the old edit mode: the Edit button is `Edit segmentation` (it was `Edit
landmarks`), the edit bar reads `EDITING SEGMENTATION`, and `state.selection` is always null in edit mode. Only the
SELECTED level has handles; a suite selects a level with `selectLevelRow(code)` and focuses a handle with
`setFocusedHandle({code, handle})`, both imported from the page's own `./renderer/level-editor.js`, and reads the
focused handle from `state.levelEditor.handle`. A femoral head has rim points (four synthesised ones while it is the
model's) and no centre or circumference handle; a rim-point drag refits it, and the panel's Place… on a head (2 to 4
rim points, FIT from 2) replaces RETRACE. Leaving edit mode with unsaved level edits shows the panel's exit prompt
(plan D7), so a suite that ends an edit session on a change saves it (Save edits) or discards it at the prompt.
Three more things the suites now meet:

- **Ruling R16.** A study with neither a prediction id nor `qc.models` reads as placed by hand and opens on its
  decoded original. A synthetic fixture that wants its sidecar restored carries a `prediction_id` on the sidecar and the
  same `predictionId` on the record (disc-heights, partial-segmentation, accuracy).
- **The edit bar is taller** (its help line). In a small window it covers the film's upper landmarks and a press there
  lands on the bar, so gate1, gate2, gate3, chord and accuracy set a 1600x1100 viewport as the synthetic suites do.
- **Escape takes one thing at a time** (the exit prompt, a placement, the W/L panel, then edit mode).

Per suite, what changed and which checks were retired, each with the check that replaces it:

- `smoke-gate1.mjs` (25 → 25). Handle colours are checked with the level selected first; two checks added (`no handle
  at L1 SA until a level is selected`, `only the selected level has handles: L1 SA has none while S1 is selected`).
  Retired: `hover paints a label plate above-right of the handle` (the level editor draws no hover state; the hover
  cursor checks stay); `left femoral centre handle is femoral green` and `right femoral rim handle at 3 o'clock is
  femoral green` (a head has rim handles only, in the trace yellow), replaced by `Head 1's first rim handle is the
  trace yellow`.
- `smoke-gate2.mjs` (32 → 26). Drags select their level first; `dragging L2 SP focuses that handle` reads the editor's
  focused handle. Retired: `left centre drag translates the circle`, `radius unchanged by a centre drag` (no centre
  handle) and `rim drag leaves the centre alone` (a rim drag refits through the rim, so the centre moves), replaced by
  `a rim-point drag refits Head 2: its radius grows` and `the refit head keeps its four rim points, the dragged one
  moved`; `grabbing the circumference at 9 o'clock resizes` (handles are the rim points); `dragging the rim onto the
  centre floors the radius at 1, never negative` and `a 1px radius is accepted by /measure (no toast)` (no radius floor
  in the level editor); `clicking the left centre selects it` (no centre handle), `RETRACE enabled with a femoral
  selection` and `RETRACE toggles on` (no RETRACE), replaced by `Place… on Head 1 starts a rim placement`. Rewritten to the Place… flow: FIT disabled with 1 point and enabled with
  2 (it was 2 and 3), `the placement ends after FIT`, `CANCEL clears the points and hides FIT`, `selecting another
  level's row cancels the placement` (was `a landmark selection disables RETRACE`), `Escape while placing cancels the
  placement and stays in edit mode` (was "exits edit mode": Escape now takes one thing at a time), `re-entering edit
  mode shows no leftover placement`; added `DONE with unsaved edits asks, and its Discard leaves edit mode`.
- `smoke-gate3.mjs` (25 → 26). The old fixed 24-stop `TAB_ORDER` walk is retired; its intent survives in the level
  editor's handle order (`viewer/level-handles.js` `handleOrder`: every handle of every visible, placed level in panel
  order, each head's four rim points included, 30 stops on the sample film), so `Tab walks all 30 handles in panel
  order, selecting each handle's level` and the two wrap checks follow it. Nudges focus L3 SA through
  `setFocusedHandle`; `ArrowLeft nudges while a levels-panel row has focus` (the Measurements panel is hidden while
  editing); Tab in the edit bar starts from RESET TO PREDICTION (RETRACE is gone); `reset clears the focused handle`.
  Retired: `Re-run enabled with a result` (in edit mode), replaced by `Re-run is disabled while editing (R17)` and
  `Re-run is enabled again once edit mode is left`; `re-run exits edit mode and clears the selection` became `re-run
  leaves edit mode off and no level editor`.
- `smoke-chord.mjs` (28 → 28). §2 enters edit mode by the button and selects L3 before the chord on its SA handle; §7
  uses the new label; §8 presses Pan after entering edit mode by the button. No check retired.
- `smoke-chip.mjs` (20 → 20). §6 enters edit mode by the button and selects L4; the handle-press check reads the
  editor's focused handle; it leaves through the exit prompt's Discard. No check retired.
- `smoke-persist.mjs` (phase 1 41 → 42, phase 2 53 → 55). `nudgeAndSettle` focuses L1 SA through `setFocusedHandle`
  (it pressed Tab from a cleared selection); `Tab selects L1 SA` became `the level editor focuses L1 SA`. Phase 1 adds
  `Save edits writes the label record and the corrected geometry stays` before DONE (a correction is an unsaved level
  edit, and the prompt's Discard would undo it); phase 2 adds `reopening after the restart reads the saved label
  record: nothing unsaved` and `Save edits after the reset leaves nothing unsaved`.
- `smoke-femoral-confidence.mjs` (edit 16 → 16, reload 5 → 5). The test circles are placed relative to the
  prediction's image size and the canvas width is read from its PNG header (it was fixed at 1906 px). Rewritten:
  `a rim-point drag refits Head 1 and recalculates the hip axis` (was the centre drag), `a second rim point dragged
  outward grows the head` (was `rim drag resizes without translating the centre`), `hiding a head shows pending
  assessment before the response`, `hiding a head keeps one circle and clears dependent angles` and `hiding a head
  preserves all calibrated disc heights` (DELETE CIRCLE became the head's checkbox), `adding a circle by tracing
  restores the bilateral measurements` (ADD CIRCLE and FIT became Place… and four rim clicks), `the Delete key leaves
  a selected head in place (the level editor has no delete)` (was `Delete key removes selected circle`), `both circles
  can be hidden without losing the spinal result` (the Femoral heads group box); the reload phase enters edit mode by
  the button. Run it with `SMOKE_PREDICTION` pointing at a sidecar from a real run (2026-10-10: a copy of the sample
  film's `predictions/SP-9000.json` from the gate chain).
- `smoke-disc-heights.mjs` (13 → 13). The fixture carries a prediction id (R16); the correction goes through the
  button and L2 selected; DONE after the reset. Also fixed, unrelated to the level editor: the paired-CSV check built
  `toPairedCsv`'s input by hand in its pre-2026-09-11 shape and threw; it now goes through `pairStudies`.
- `smoke-global-sva.mjs` (21 → 21). C7 is a body of four corners in the level editor (its centroid is derived), so
  `nudging the four C7 corners 1 px moves its centroid 1 px and recalculates through real backend` replaces `C7
  centroid is selectable for editing` / `C7 nudge recalculates through real backend` (the first became `C7 is
  selectable for editing: its corners are handles`); `both femoral heads are placeable from the levels panel for
  standing-film pelvic measures` replaces the edit-bar circle-button count; `S1 anterior corner is editable too`.
  `SPINE_CONTOUR_PYTHON` and `SMOKE_GLOBAL_SVA_PROFILE` now override its macOS defaults, and the compact-window check
  allows half a CSS pixel (a scaled Windows display measured the panel's edge at 1100.00003 in an 1100-px viewport).
- `smoke-cervical.mjs` (not run here). Its edit section enters by the button and focuses C2's CENTROID handle (C2 is
  an inferior endplate plus a centroid, plan D8), and leaves by DONE after the reset.
- `smoke-studies.mjs` (151 → 151): the Edit button's label only.
- `smoke-partial-segmentation.mjs` (8 → 8): a prediction id on the fixture (R16); Tab on the L1-only film comes back to
  L1 SA after five presses; an annotator's edit confirms the anterior side, so `anterior_confirmed` is no longer
  `false` after the nudge (the projection keeps the model's `false` only while the level is the model's, plan Task 2).
- `smoke-accuracy.mjs` (17 → 17): a prediction id on the fixture, the 1600x1100 viewport, the button and the selected
  level; DONE after the reset.
- `smoke-segmental.mjs` (not run here): enters by the button, focuses the level's SA handle, and saves before DONE.

**Known baseline after the level editor** (2026-10-10, each on a fresh scratch profile under `%TEMP%`, Windows 11, CPU
processor; these supersede the plan-04 counts above): parity 15/15, gate1 25/25, gate2 26/26, gate3 26/26 (with its
fresh inject + run), chip 20/20, chord 28/28 (the gate chain in the plan-04 order on one launch); studies 151/151;
persist 42/42 then 55/55; femoral-confidence 16/16 then 5/5; disc-heights 13/13, partial-segmentation 8/8 and accuracy
17/17 (one launch); global-sva 21/21 (its own app). Not run: `smoke-cervical.mjs` and `smoke-segmental.mjs` need a
lateral cervical film with anterior on image left, which this workstation does not have, and both screenshot the
film they run on.

## Running the manual calibration suite

`smoke-manual-calibration.mjs` runs in three phases on one scratch profile, each given two LOCAL lumbar film paths
and each needing its own launch: `save` draws and saves a manual scale for each film (it asserts the profile's
reference store is fresh, so launch without `SMOKE_KEEP_PROFILE`); `batch` loads the two films as a workspace after a
full restart and runs the real batch segmentation, checking each saved scale survives into the result, the disc
heights and the CSV; `verify` restarts again and checks the segmentation and the corrected scales, then clears one
scale. Quit and relaunch between phases keeping the profile (`SMOKE_KEEP_PROFILE=1` on the second and third launch,
the same `SPINE_CONTOUR_USER_DATA` on every launch and every suite command).

```
node tools/smoke/launch.mjs                      # fresh profile
node tools/smoke/smoke-manual-calibration.mjs save   <a.jpg> <b.jpg>
node tools/smoke/cdp.mjs --quit
SMOKE_KEEP_PROFILE=1 node tools/smoke/launch.mjs
node tools/smoke/smoke-manual-calibration.mjs batch  <a.jpg> <b.jpg>
node tools/smoke/cdp.mjs --quit
SMOKE_KEEP_PROFILE=1 node tools/smoke/launch.mjs
node tools/smoke/smoke-manual-calibration.mjs verify <a.jpg> <b.jpg>
node tools/smoke/cdp.mjs --quit
```

It runs real segmentations with the region left on Auto (the suite sets `cpuThreads` 2), which searches both
orientations per film, so the `batch` phase takes about 4 to 5 minutes for two films on this CPU (275 s on
2026-10-11); the suite waits up to 600 s for it. The two films must be ones the detection can read (the wait ends
only when every study has a geometry). A real film is on screen throughout, so take no screenshots; the suite reads the
DOM and the store only and writes nothing to git. Baseline (2026-10-11, level-editor tree, CPU, fresh `%TEMP%`
profile): save 5/5, batch 7/7, verify 5/5. The `batch` phase had timed out on its 240 s wait on every run since
1.0.10 made Auto the import default, so its later checks and the whole `verify` phase had not run on this tree before.

## Running the bundle suite

`smoke-bundle.mjs` drives the annotation bundle (spec
`docs/superpowers/specs/2026-10-15-annotation-bundle-export-import-design.md`; plan
`docs/superpowers/plans/2026-10-15-annotation-bundle-export-import.md`, Task 7) against the real app across two scratch
profiles: a library exported from profile A, imported into profile B, edited there, exported again and imported back
into A. The native folder pickers are bypassed (plan PB7): the suite calls the Find screen's own `exportBundleTo`,
`importBundleFrom` and `confirmImport`, and writes each label record through the level editor's own
`enterLevelEditor`, `setLevelComment`, `saveLevelEdits` and `exitNow` (`renderer/level-editor.js`). No model runs and
no real film is read (`/measure` needs no graphs); every check is a DOM, store or file read and no screenshot is taken.
Every selector is a `data-find-key`, a `data-study-id` or a class. Five phases, each on its own launch, in order (d and
e since 2026-12-12; see "The merged import: phases d and e" below):

```
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a SMOKE_PHASE=a node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-a.txt 2>&1
node tools/smoke/cdp.mjs --quit
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-b node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-b SMOKE_PHASE=b node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-b.txt 2>&1
node tools/smoke/cdp.mjs --quit
SMOKE_KEEP_PROFILE=1 SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-a SMOKE_PHASE=c node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-c.txt 2>&1
node tools/smoke/cdp.mjs --quit
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-d node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-d SMOKE_PHASE=d node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-d.txt 2>&1
node tools/smoke/cdp.mjs --quit
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-e node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-bundle-e SMOKE_PHASE=e node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-e.txt 2>&1
node tools/smoke/cdp.mjs --quit
```

- **The environment.** Every launch also needs `SPINE_CONTOUR_PYTHON` (the main checkout's
  `.venv/Scripts/python.exe`) and, on this workstation, `TESSERACT_CMD` (the installed app's
  `resources/backend-runtime/_internal/ocr/tesseract.exe`); unset `ELECTRON_RUN_AS_NODE` if the shell exports it.
  The suite reads its profile from `SMOKE_USER_DATA`, else `SPINE_CONTOUR_USER_DATA`, else the phase's own folder
  (`spine-contour-bundle-a` for a and c, `-b` for b, `-d` for d, `-e` for e, under `%TEMP%`). Run the suite lines from Git Bash, whose `>`
  writes the file as the suite prints it (PowerShell 5.1's re-encodes it; see the level editor suite's note).
- **The profiles.** A is fresh for phase a and KEPT for phase c (`SMOKE_KEEP_PROFILE=1`: phase c reads the
  library phase a left in A's `studies.json`); B is fresh for phase b; D and E are fresh for phases d and e (neither
  reuses A: phase c's cleanup empties it). Phases a, b, d and e each first check that their profile holds no real
  study, so a launch without the wipe fails at once.
- **The films and the bundles, all under `%TEMP%`.** `spine-contour-bundle-films\` holds the two canvas-drawn 600x800
  films (ruling S35: both are on disk, so the export streams and hashes both and every match in phases b and c is by
  `film_sha256` against a hashed local film): `bundle-segmented.png`, a grey film whose bytes are its sidecar's
  `image_png`, and `bundle-unsegmented.png`, a gradient. A's bundle is written under `spine-contour-bundle-out\` and
  B's under `spine-contour-bundle-out-b\`, each as `spine-contour-export-<YYYY-MM-DD>-<HHMM>`; the suite reads the
  folder actually created from the export's toast and hands it on in `tools/smoke/out/bundle-path.txt` (a → b) and
  `tools/smoke/out/bundle-path-b.txt` (b → c). Phases d and e draw their own films (each its own grey and caption, so
  each hashes apart) into `spine-contour-bundle-films-d\`, and phase d exports each film alone (its row ticked) into
  `spine-contour-bundle-out-d\`, reading each bundle's folder from its `Exported 1 study to …` toast.
- **What each phase leaves for the next** (ruling S34; each phase's cleanup runs in `finally`, so a failing phase still
  does its own). Phase a leaves everything: its two studies, the sidecar, the record, the films and its bundle (it
  only resets the store keys it touched). Phase b removes profile B's studies, sidecars and records and keeps its
  bundle and its path file. Phase c removes profile A's studies, sidecars and records, the films folder, both bundle
  folders and both path files. Phases d and e each remove their own studies, sidecars (and any `.import-backup` copy),
  records, films and bundles; neither leaves anything for another phase. The profile folders stay (the next fresh
  launch wipes them). A phase among a–c that fails means a rerun from phase a: phase a wipes the films folder and its
  bundle parent before it starts, phase b its own; d and e can be rerun alone.
- **Ids** `SP-9400` (the segmented fixture) and `SP-9401` (the unsegmented film); `SP-9402`–`SP-9406` are phase d's
  films and `SP-9407` phase e's (2026-12-12). B's imported studies take whatever `nextId` gives on B's library and are found by file
  name. The page-side helper is `window.__bundle` (`study(idOrName)`, `editor()`, a toast log fed by a read-only store
  subscription, `unsub`), installed by the suite as `smoke-levels.mjs` installs `window.__lv`.

What it checks. **Phase a** (17): profile A fresh; `SP-9400`, measured by the real `/measure` on the level editor
suite's prototype geometry (Region Lumbar, a sidecar with a prediction id), opens on its film restored from the
sidecar (the 600x800 dynamic canvas, the run card hidden, `hasStoredImage`, the viewer's prediction snapshot); Edit,
the comment `from A` (one unsaved change), Save edits toasting `Saved 1 edit to the label record.` and out of edit
mode; the study naming `bundle-segmented.label.json` with `labelComment` `from A`, and that record on disk with
`comment` `from A`; the Analysis screen's Mark reviewed (`.analysis-review`, a trusted click) stamping `reviewedAt`
with nothing toasted (the film has a record, so the mark writes none); Export all toasting exactly `Exported 2
studies to <%TEMP%>\spine-contour-bundle-out\spine-contour-export-<date>-<time>`; `manifest.json` with `schema`
`spinecontour.bundle/1` and two entries, `SP-9400` and `SP-9401`; each `study.json` with `filePath` null and its
`fileName`; each `film/<name>` hashing to its manifest `film_sha256`, which is the source film's own digest; SP-9400's
folder holding `prediction.json` (its sidecar) and `bundle-segmented.label.json` with `comment` `from A`, both named
in the manifest; the manifest's `prediction` and `label` null for SP-9401; A's `studies.json` holding both studies (the
record, the comment and the mark) for phase c; the path file written. **Phase b** (18): profile B fresh and phase a's
bundle on disk; `importBundleFrom` showing exactly `Import from <bundle>: 2 to add. The films stay in this folder, so
keep it where it is.` (the 2026-12-12 form; before it, `2 to add, 0 to update, 0 to skip. …`) with the focus on
`[data-find-key="import-cancel"]`; `confirmImport` toasting exactly `Imported 2 studies, merged 0, skipped 0` (before
2026-12-12, `updated 0`); two real studies, each with its `.studies-row` and its
`filePath` inside the bundle, on disk; the segmented one's row badge reading `Reviewed` and its `labelComment` `from
A`; its sidecar at `<B>/predictions/<new id>.json` with `predictionMatchesStudy` holding against `api.loadPrediction`;
opened from its row, its film restored from that sidecar (as in phase a); the store's `query` `from A` leaving exactly
its row; the same bundle again toasting exactly `Nothing to import: already in the library: <both names in manifest
order>` with no prompt; Edit reading the imported record's comment `from A` back, `from B` saved (`Saved 1 edit to the
label record.`), the study and B's record reading `from B`; Export all into `spine-contour-bundle-out-b` (the same exact
toast), B's bundle holding both films' digests and the record with `comment` `from B`; the path file written.
**Phase c** (9; 30 since the study-flags work, see "Study flags sections" below, which also changes the two lines that
follow: SP-9401 is now a film to flag, `… 0 to add, 1 to update, 1 to flag, 0 to skip. …` and `Imported 0 studies,
updated 1, flagged 1, skipped 0`; since 2026-12-12 the import is a merge, `… 1 to merge · 1 flags only.` and `Imported
0 studies, merged 1, flagged 1, skipped 0`, see the next section): profile A reloaded with SP-9400 (its record, `from A`, reviewed) and SP-9401; B's
bundle on disk;
`importBundleFrom` showing `… 0 to add, 1 to update, 1 to skip. …` with the focus on Cancel; `confirmImport` toasting
exactly `Imported 0 studies, updated 1, skipped 1 (already in the library: bundle-unsegmented.png)` (the unsegmented
film has no record on either side); SP-9400's `labelComment` `from B` under its own, unchanged `labelFile`
`bundle-segmented.label.json`, whose record on disk reads `comment` `from B`; SP-9400 still reviewed and the sidecar
under its id still matching it (`predictionMatchesStudy`); SP-9401 untouched (the same record object, `labelFile` null) and the library still
exactly the two films. Each phase ends with the harness's no-console-errors check.

**Known baseline** (2026-10-15, branch `worktree-annotation-round-2` at `50d6311` plus this suite; Windows 11, CPU
processor; the three phases in order on fresh `%TEMP%` profiles as above, one app at a time; DOM, store and file reads
only, no screenshots): phase a **17/17**, phase b **18/18**, phase c **9/9**.

### The merged import: phases d and e (2026-12-12)

Hand work through re-runs and imports (spec `docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md`; plan
`docs/superpowers/plans/2026-12-12-hand-work-reruns-import.md`, Task 11) made an import merge a film the library
already holds instead of replacing it, and changed the texts the suite pins:

- **The prompt** (ruling P8): `Import from <bundle>: `, then each count above 0, in this order and joined with ` · `:
  `<m> to merge` (with ` (<c> conflict|conflicts)` when a level was edited on both sides), `<f> flags only`, `<a> to
  add`, `<s> to skip`; then `.`, and the keep-the-folder sentence only when films are added. `promptText(dir, { merge,
  conflicts, flags, add, skip })` builds it. Phase b's two prompts read `2 to add. …` and `1 flags only · 1 to add. …`;
  phase c's `1 to merge · 1 flags only.`, `2 flags only.` and `1 flags only · 1 to skip.`
- **The toast** reads `merged N` where it read `updated N`: phase b `Imported 2 studies, merged 0, skipped 0` and
  `Imported 1 study, merged 0, flagged 1 …`; phase c `Imported 0 studies, merged 1, flagged 1, skipped 0` and
  `Imported 0 studies, merged 0, flagged 2, skipped 0`.
- **Phase c's first import is a merge (its comment only).** SP-9400's record is rebuilt, never copied: it holds B's
  comment, A's levels (each level's state, source and corners, and the heads, as A's record had them) and `saved_at`
  the later of the two records' (B's). Its flags check is now a check of its own, one check more.

**Phase d** (50): profile D fresh; five synthetic films, each measured by the real `/measure`, exported alone and
changed in this library before it is imported back.

- `SP-9402`, a conflict (d1, d2): L4 and L2 moved 6 px and saved, exported; here L2 reverted and L4 moved 6 px
  further, saved later. The prompt reads `1 to merge (1 conflict).` with the focus on Cancel; its five option boxes
  (`Hand-edited levels from the bundle`, `Review marks`, `Comments`, `Flags` ticked, `Model results from the bundle
  (replace this library's)` not) and the choice `Same level edited on both sides:` with `keep the newer` pressed (P21).
  `keep this library's` pressed alone, Import, a MutationObserver over the bar catching every count it drew (`Merging
  N of 1…` then `Writing N of 1…`, nothing else), the toast `Imported 0 studies, merged 1, skipped 0 · 1 conflict
  settled: kept this library's`, the study and its record holding this library's L4 and the bundle's L2. L2 reverted
  again, a fresh import settled by `keep the bundle's` (`… kept the bundle's`, both levels the bundle's). The same
  bundle again: `Nothing to import: already in the library: merge-conflict.png`, no prompt (HW15).
- `SP-9403`, a review mark (d3): marked reviewed (its zero-change record) and exported; here a newer result whose L3
  sits 5 px right, not reviewed, with no annotation file. `1 to merge.`; in one evaluate the confirm is started and a
  `beforeunload` dispatched (refused: `defaultPrevented`, the toast `Wait for the import to finish.`), the import
  completes with `Imported 0 studies, merged 1, skipped 0 · 1 back in To Review`, and a second dispatch after it is
  not refused. The film is not reviewed, carries `review_moved` `{ by: 'import', codes: ['L3'] }`, its Measurements
  panel reads `L3 differs from the reviewed film — check it` and its row `Needs review`. The real window close stays
  with the owner's check: a CDP `Page.close` has no user activation.
- `SP-9404`, a bundle-base film whose record is not written (d4): a comment and a flag saved, exported; here the flag
  gone and the stored result re-saved under a new id. `1 flags only.`; ticking Model results re-plans it as `1 to
  merge.` (focus kept on the box); the annotation file rewritten on disk with a later `saved_at`; Import toasts
  `Imported 0 studies, merged 0, skipped 0 · 1 not merged: merge-restored.png (changed during the import)`. The sidecar
  on disk carries its old `prediction_id`, the study's `predictionId` is unchanged, no `.import-backup` is left, and the
  annotation file is the one written meanwhile.
- `SP-9405`, a failed local run (d5): exported with its stored result and no annotation file; here its run failed
  (Failed, no stored result). It is opened first, so its decoded original is the cached film; `1 to merge.`; the
  import is confirmed and, in the same tick, the film opened again on the Analysis screen, which hands the viewer that
  cached original at once and starts no load, so it is on the stage when the import's state change lands; `Imported 0
  studies, merged 1, skipped 0`, and the open viewer is handed the bundle's stored result in place (its prediction
  snapshot recorded, the run card hidden, the 600 px stored image; final review FW-9; without the fix the snapshot
  stays absent and the check fails). The row reads the bundle's
  status, not Failed, the sidecar's `prediction_id` equals the study's `predictionId`, no `.import-backup`, and it
  opens on its film restored from that sidecar.
- `SP-9406`, a merge with no base (d6): placed by hand and marked reviewed (every placed level `manual`), exported
  with no stored result; here a failed run over an older model result, opened on it (the viewer's prediction snapshot
  recorded), and then its stored result deleted from disk (a failed film that still holds its result merges over it,
  final review FW-7, pinned in `test/bundle.test.js`). `1 to merge.`, `Imported 0 studies, merged 1, skipped 0`; placed by hand again, reviewed, no failure, and
  in edit mode RESET TO PREDICTION is disabled: the old snapshot was dropped.

**Phase e** (9, P19): profile E fresh; `SP-9407` open on the Analysis screen. Idle, the toolbar's Re-run (`Re-run
segmentation`) and Mark reviewed are enabled. With `setFlagsBusy('import')` called from the page: Re-run disabled and
titled `Wait for the import to finish` (a title, no period: final review FW-11); Mark reviewed disabled with its note
(`.analysis-review-note`) reading the same; Edit refused with that toast; both buttons clicked with their disabled flags lifted (Mark reviewed leaves the
film unreviewed with no record, Re-run starts no run and toasts the sentence). `setFlagsBusy(null)` gives both back.

**Known baseline** (2026-12-13, branch `claude/hand-work-reruns`, the five phases in order on fresh `%TEMP%` profiles as
above, one app at a time; DOM, store and file reads only, no screenshots): phase a **19/19**, phase b **24/24**, phase c
**38/38**, phase d **50/50**, phase e **9/9**. After the final review's fix wave (2026-12-13, `043691b`): a 19/19, b 24/24,
c 38/38, d **51/51** (FW-9's check in d5), e 9/9.

## Running the Re-segment suite

`smoke-resegment.mjs` (2026-12-12, hand work through re-runs and imports, plan Task 11) drives re-runs that keep hand
work against the real app and the real models (the ONNX graphs in `backend/onnx`, copied from an installed build when
the checkout has none). Two studies, `SP-9350` and `SP-9351` (ids `SP-9350`–`SP-9359` are this suite's), both the
`inject-study.js` sample film parked as the session's payload (no file on disk). One fresh launch:

```
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-resegment node tools/smoke/launch.mjs
SPINE_CONTOUR_USER_DATA=<%TEMP%>/spine-contour-resegment node tools/smoke/smoke-resegment.mjs > tools/smoke/out/smoke-resegment.txt 2>&1
node tools/smoke/cdp.mjs --quit
```

It needs `SPINE_CONTOUR_PYTHON`, on this workstation `TESSERACT_CMD`, and `ELECTRON_RUN_AS_NODE` unset, as the bundle
suite. The page-side helper is `window.__rs`. What it checks, in order: both films segmented by the Find tab's Segment
button; A's L4 moved 5 px through the level editor's wiring and saved; both marked reviewed with Mark reviewed (B gets
its zero-change record); with both ticked, `[data-find-key="resegment"]` reading `Re-segment 2 selected`, its prompt
reading `Counting hand-edited films…` at once and then `Re-segment 2 films with the current models? Your hand-edited
levels on 1 film are kept. Films stay reviewed unless the model moves a level you didn't edit.`, Cancel giving the
button back with the focus, the button disabled and titled `Wait for the export to finish` while an export holds the
flags lock and `Wait for the import to finish` while an import does (final review FW-10), B unticked withdrawing the
prompt and the prompt back once it is ticked again; the
re-segment run, during which Import bundle… is disabled and `importBundleFrom` refused (no prompt, no toast, no lock),
and the row Delete of the film still queued refused with `Wait for the segmentation to finish before deleting this
study.`, its stored result and annotation file left on disk (final review FW-8),
A's hand L4 kept on the study and in its record (`saved_at` byte-identical, L4 `edited`), both films still reviewed and
the toast `Re-segmented 2 of 2 films. · 2 kept their review mark`; A's editor stashed with an unsaved change (the
toolbar's Re-run disabled, titled `Save or discard this film's edits before re-running`) and a Re-segment of A alone
asking `… 1 film with unsaved edits will be skipped.` and ending `Re-segmented 0 of 1 film. · 1 skipped with unsaved
edits: reseg-a`; `{` written into B's record, the toolbar's Re-run toasting `Could not re-run: its annotation file is
damaged.` with B's result untouched; a seeded `review_moved` line shown as `Re-run moved L3 since the review — check
it` and cleared by Mark reviewed; while a bundle import reads, the Re-segment button disabled and a forced click
opening no prompt, enabled again once the import ends; no console errors. Cleanup in `finally` removes both studies,
their stashed editor, sidecars and records, and the empty folder the refused import read.

**Known baseline** (2026-12-13, branch `claude/hand-work-reruns`, a fresh launch, the CPU processor): **33/33**; after
the final review's fix wave (FW-8's and FW-10's checks), **35/35**.

**`smoke-persist.mjs` (2026-12-12, HW2).** Phase restart's section E re-runs SP-9000, the same film with the same model,
so the re-run now keeps the review mark: the store patch that seeds the failure also seeds `reviewedAt:
SEEDED_REVIEW` (`2026-09-29T12:05:00.000Z`; the nudge before it settles through measure-queue's `writeStudy`, which
writes `reviewedAt: null`, so the mark has to be seeded), and the check `the re-run cleared the review mark` became `the
re-run kept the review mark (HW2: same film, same model)`, asserting the seeded mark. The counts stay 46 then 60.

## Running the reviewer navigation suite

`smoke-reviewer.mjs` (2026-10-19) drives the reviewer navigation work and the header filters round against the real app:
the Studies list's scroll fix, its header filter menus, the Analysis screen's previous / next (the arrow keys and the
header group) over the list's filtered order, an unsegmented film's X-ray on the stage with the UNSEGMENTED strip, the
REGION column after a run, and the import table's Unknown view default. Section 4 decodes the sample film through the
real `/decode`, and section 5 runs ONE real segmentation of it (`run-and-wait.js`, a few tens of seconds on CPU), so the
backend and the models must be up. Reads the DOM and the store only; no screenshots.

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-reviewer.mjs
node tools/smoke/cdp.mjs --quit
```

- **Ids** `SP-9500`–`SP-9539`, forty unsegmented records injected at the start with paths that point nowhere (the scroll
  and navigation sections need rows, not films), newest first by `addedAt` under the default sort, removed in
  `finally`. Section 4 injects `SP-9000` through `inject-study.js`, as the other suites do, and section 5 segments it,
  so it ends segmented, as `smoke-studies.mjs` leaves it (the other suites' `inject-study.js` + `run-and-wait.js`
  pairs replace it). The first three films carry the subjects `RVW-NAV-0..2` for the SUBJECT menu; section 2 makes one
  demo study Needs review in the store (demo studies are never saved) and restores it; section 6 seeds the Workspace
  screen's folder table with synthetic paths and clears it.
- **Any profile, any screen.** Section 3 reads the list's own row order under the Unsegmented tick as its
  expectation, so unsegmented films earlier suites left (`SP-9004`, `SP-9010`) only lengthen the list. It may follow
  `smoke-studies.mjs` on one launch; never between `smoke-persist.mjs --phase run` and `--phase restart` (it writes
  the store).
- **Menus are driven as a person drives them:** the `tick(column, value)` helper opens a column's menu through its
  funnel (`data-find-key` `filter-<column>`, unless `aria-expanded` already says it is open) and clicks the value's row
  (the label round its box, `filter-<column>-<value key>`); a click on a menu control scrolls it into view first, since
  the header row scrolls with the list. The other suites reuse the idiom (`smoke-studies.mjs` section 10).
- **What it checks** (131 since the final review's fix wave; 119 before it). (1) The document never grows past the
  window while the list holds forty rows (the hidden tick inputs used to escape the list's clipping,
  `styles/components.css` `.checkbox-row`), ticking the last row leaves the app shell in place, and Back from a row
  near the bottom lands with that row in view. (2) The header menus: a funnel on every header but STUDY and DATE and
  no select left in the bar; the STATUS funnel's names, its menu opening with focus on All and drawn whole (inside the
  window, below the header row, nothing over it); the options read all seven pills in workflow order, Processing
  included, whatever the library holds (R13; they read the pills present before it); ticking Unsegmented, then
  Segmented, keeps the rows whose pill reads those (count and title on the funnel, the store holding the ticks, the
  menu staying open behind each tick); None clears; Escape, the close button, a click outside and the sort items close
  the menu with focus on the funnel; **Escape from anywhere (R11)**: Shift+Tab from All takes focus out of the open
  menu, which stays open, and Escape then closes it with focus on the funnel, as does Escape with focus in the search
  box (focus moved there without a press, since a click on it would close the menu itself); **a row click with a menu
  open (R10)** closes the menu and `screen` stays `studies`; **a header click with a menu open (R16)**: a click on
  DATE's sort button closes the menu and sorts on that one click; one menu at a time; REGION's four regions (R13),
  `Unknown` under the `__unknown__` key, its tick, All and sort items (Z to A with Unknown last); SUBJECT's text box
  (focused, keeps its caret through each rebuild, a dot on its funnel, empty filters nothing); with a demo study made
  Needs review, ticking Needs review and Segmented and arrowing through exactly those rows in the list's order; the
  filters empty copy under an impossible combination; the summary still counting the whole library. (3) Under
  Unsegmented: `1 / n` with Previous disabled, the titles naming the neighbours, ArrowRight/Down and ArrowLeft/Up,
  nothing past either end, Shift+arrow and arrows inside the name field ignored, the header buttons (Next keeps focus
  across the remount), **the Region select yielding the arrows (R14)**: with focus put on it, ArrowRight opens the
  next row and the film left keeps its region (the select had a next option to pick), the position following a filter
  change, an en dash for a hidden film whose ArrowLeft still opens the previous shown row, review-then-ArrowRight
  under the three ticks Segmented, Needs review and Hand-placed, edit mode disabling both buttons and refusing the
  keys, **the queue reviewed to its end (R13)**: every film those three ticks keep marked reviewed in the store, the
  header reads `– / 0` with both arrows disabled and the keys going nowhere, the store keeps the three ticks, and Back
  shows no rows, the filters empty copy and the funnel's `3` (the marks then put back as they were, the ticks cleared,
  the film reopened), and Back after twenty arrows landing on the film last open with the STATUS funnel still reading
  the tick. (4) `SP-9000` decodes onto the static canvas (157x280), the card becomes the strip along the bottom of the
  stage, under 70 px, the footer above it, the header pill Unsegmented, the note clear, window / level enabled; a film
  whose path points nowhere keeps the full card with `Original preview unavailable: The source film could not be
  found.` in the note, its header meta line reads `UNKNOWN · UNKNOWN · —` (an Auto detect film no run placed, no
  view), and `Unknown` typed in its drawer's VIEW cell (over a view set first) stores `null`; reopened from the list,
  `SP-9000` shows the strip at once from the cache. (5) The REGION column after a run: `SP-9000` reads `Unknown`,
  muted, before; one real run of the sample film through `run-and-wait.js`; it reads `Lumbar` after, the REGION menu
  offers `Lumbar` under `filter-region-lumbar`, ticking it keeps only rows reading Lumbar (SP-9000 among them, the
  unsegmented films gone) and the funnel reads `Filtered: Lumbar`. (6) The import table's Unknown default: seeded
  folder rows over synthetic paths (`pre-op/`, `post-op/`, `flexion/`), the pre-op and post-op VIEW selects read
  `Unknown` (the empty option value), `flexion` still reads `Flexion lateral` from its name, every VIEW select offers
  Unknown first and then the five suggestions, the Set all select too, and the store holds `null` for the folders that
  name no view.

Run on 2026-10-19 (worktree `reviewer-navigation`, the header filters round): 119/119 on a fresh scratch profile after
`smoke-parameters.mjs` (58/58) and `smoke-studies.mjs` (155/155) on one launch, the documented order; then
`smoke-workspace.mjs` 100/100 on the same launch; `smoke-seeding.mjs` 36/36 on its own launch, `smoke-persist.mjs`
42/42 then 55/55 across its restart, `smoke-levels.mjs` phase dom 145/145 and `smoke-bundle.mjs` 17/17, 18/18 and 9/9
on the same tree, each on a fresh scratch profile. Not run that day, because they need real films or model runs:
`smoke-global-sva.mjs` (its `Spine region` pin now reads `Full spine`; a real full-spine run), `smoke-cervical.mjs` (its
CSV pin now reads `Cervical,<side>`; a real cervical film), `smoke-accuracy.mjs`, `smoke-onnx-localizer.mjs`,
`smoke-processing.mjs` and `smoke-partial-segmentation.mjs` (model runs on real films or the ONNX localizer; their edit is
the reset of `findFilters` in place of `paramFilters`, syntax-checked only) and `smoke-levels.mjs` phase film (a real
film). The earlier reviewer round's own runs were 64/64 (twice) with the
status dropdown, and the header filters round's section 2 read 97/97 when it was rewritten (Task 6) before sections 5
and 6 and the two Escape / row-click checks (Task 7) brought it to 119. The final review's fix wave (2026-10-19)
brought it to 131: 131/131 on a fresh scratch profile after `smoke-studies.mjs` (157/157) on one launch, with
`smoke-levels.mjs` phase dom 145/145 on its own fresh launch; the other suites were not re-run, since the wave touched
nothing they read (HANDOFF's first section says why for each). One lesson from the reviewer round, now also in
the persistence section's spirit: `smoke-persist.mjs` reads `SPINE_CONTOUR_USER_DATA` itself for the
label file it checks after Save edits, so pass the launcher's folder to the suite too, or its phase-1 check 11 reads a
file in the wrong profile and reports 41/42. And `smoke-studies.mjs` straight after `smoke-parameters.mjs` on one
launch (the documented order) is what found `9dbb63c`: the Studies screen's return-to-row scroll (2026-10-19) must
leave a row already in view alone, or a short list scrolls its own search box off the top.

## Running the region-change suite

`smoke-region-change.mjs` (2026-10-20, issue #68; 2026-10-21, the strip for every film) drives the Analysis
screen's Region select on a film whose Auto detect run found the wrong region: a synthetic 600x800 film (SP-9400)
written to `%TEMP%` with a lumbar result measured by the real `/measure` and a record reading Auto detect, plus an
unsegmented SP-9401 whose path points nowhere. It picks Cervical when the app is idle (the result clears, the
cervical parameters list, the backend's preview-only `/calibrate` puts the film on the stage and the UNSEGMENTED
strip carries an enabled Run segmentation while the bar offers View original only), under a batch simulated in the
store over SP-9401 (the pick still works; the strip's Run segmentation waits with its tooltip), with the film next up
in that batch, done, later in the queue and under a stopping batch, with its own and another film's run in flight,
and in edit mode. Nothing calls the batch driver, so no run starts. Store and DOM reads only; the injected studies
and the `%TEMP%` film are removed at the end.

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-region-change.mjs
node tools/smoke/cdp.mjs --quit
```

**Known baseline:** 16/16 on a fresh scratch launch (2026-10-21; 15/15 before the strip check).

## Library

`cdp-lib.mjs` exports `connect()`, whose returned object provides trusted-input helpers
(`click`, `drag`, `move`, `wheel`, `key`, `typeText`), state access (`state`, `setState`),
DOM helpers (`rect`, `toClient`, `evaluate`), and `screenshot(path)`. Suite authors write
screenshots under `tools/smoke/out/` (git-ignored). `cdp.mjs` is a small CLI wrapper over
the same library for one-off calls.

### Low-memory processing and live progress

Launch with a scratch `SPINE_CONTOUR_USER_DATA` and `CDP_PORT`, then run:

```sh
CDP_PORT=9339 node tools/smoke/smoke-processing.mjs /absolute/example1.webp /absolute/example2.webp
```

This suite writes only to the scratch profile. It runs real models, cancels and
restarts a batch, checks progress/cancellation and persisted results, and verifies
low-memory settings across reload. Pass de-identified local examples; no images or
screenshots are written into the repository. Results are ignored under
`tools/smoke/out/processing/`. The CPU resource comparison is separately reproducible
with `tools/benchmark_processing.py`; see `docs/low-memory-processing.md`.

## Study flags sections (2026-11-16)

The study-flags work (spec `docs/superpowers/specs/2026-11-16-study-flags-design.md`; branch `claude/study-flags`) added a
section to six suites. Every check is a DOM, store or file read; no screenshot is taken. The ids and hooks: the Find list's
`data-find-key` (`flags-<id>`, `flags-<id>-input`, `flag-selected`, `bulk-flag-input`, `bulk-flag-<flag key>`,
`filter-flags`, `import-bundle`, `import-confirm`, `import-cancel`, `export-bundle`), the Analysis screen's
`data-flags-key` (`analysis-flags-add`, `analysis-flags-input`) and the Parameters tab's `data-param-key`.

- **`smoke-studies.mjs`** sections 19 and 20: the FLAGS column, its in-place editor and its menu; flagging the ticked
  films. Run it on a fresh launch like the rest of the suite.
- **`smoke-reviewer.mjs`** section 7: the FLAGS block on the Analysis screen (the chips, `+ Add flag`, the editor, and the
  position / Next buttons while the flags filter is on).
- **`smoke-parameters.mjs`** section 14: the Parameters tab's FLAGS column, its dropdown, the kept choice, and `Flags` in
  both exported CSV files (the paired file has a `<visit> flags` column per visit after the film dates).
- **`smoke-levels.mjs`** (dom phase, 195 checks before, 202 after): section 6 flags SP-9300 before Save edits (a film with
  no record: the flagging creates none), then reads the written record's `flags` after `comment`, changes the flags
  afterwards through `setStudyFlags` (the same call the Find list and Analysis screen make) and reads the record again
  (`flags` rewritten, `saved_at` byte-identical, every other field equal), and a call with the flags the film already
  has writes nothing; section 18 injects SP-9304 already flagged, so Mark reviewed on a film with no record writes the
  flags into the new record, then adds a flag after the mark (flags only, `saved_at` byte-identical) and flags SP-9303,
  which has no record, to prove none is created.
- **`smoke-persist.mjs`** (42 then 55 before, 46 then 60 after): phase 1 flags SP-9000 through `setStudyFlags` (studies.json
  and the label record hold the flags, record `saved_at` unchanged) and flags SP-9010, then deletes SP-9010's `flags` key
  from `studies.json` on disk (the file written with `fs`, after the saver has caught up; the app is quit next and
  writes nothing more), so phase 2 meets a library file written without flags; phase 2 reads the flags back from the
  store, the bridge and the record, and SP-9010 loads with an empty list. `out/persist-state.json` carries the flags and
  the label file's `saved_at` between the phases.
- **`smoke-bundle.mjs`** (17, 18, 9 before; 19, 21, 30 after): phase a flags both films (SP-9400 has a record: only its
  `flags` are rewritten, `saved_at` untouched; SP-9401 has none and none is created) and reads the flags in both exported
  `study.json` files and in the bundled record. Phase b reads A's flags on the imported studies and in the placed
  record, then gives B's copies other ones (SP-9400's first flag respelled, its second dropped, one added; SP-9401 one
  added) and exports again. Phase c: the first import is now one update and one **flag** (SP-9401 used to be a skip: no
  record either side), so the prompt reads `0 to add, 1 to update, 1 to flag, 0 to skip` and the toast `Imported 0
  studies, updated 1, flagged 1, skipped 0`; SP-9401 is no longer the same record object, only its `flags` differ; the
  merge is local order and spelling first, never removes a local flag, then the bundle's new ones; the update leaves the
  record's `flags` equal to the study's. Then an export of A's merged library is imported back after A's flags are
  changed locally: a bundle with nothing to add or update, offered (`0 to add, 0 to update, 2 to flag, 0 to skip`),
  confirmed (`Imported 0 studies, updated 0, flagged 2, skipped 0`), merged, the record's `saved_at` byte-identical and
  its other fields equal, the sidecar byte-identical, no record created for the unsegmented film, and the same bundle
  again is Nothing to import. The lock is read at the instant an import (reading), a confirm (placing) and an export
  (writing) has started: the call is not awaited and the page reads, in the same turn and before its first await can
  resolve, `flagsRefusal()`, the Flag button's `disabled` and `title`, a click on a FLAGS cell (no editor opens, the
  toast is the sentence) and a direct `setStudyFlags` (changes nothing). After each operation the button, a cell and a
  flag edit work again; the Analysis screen's `+ Add flag` is read the same way (the screen opened in the same turn an
  export starts). Two harness changes: the export toast pattern accepts the `-2` suffix a second export in the same
  minute takes, and `promptText` names `to flag` only when above 0. The lock is store state (`flagsBusy`, `null | 'import' |
  'export'`, commit d2700b3), so the suite also reads it: `'import'` while an import reads or places, `'export'` while an
  export writes, `null` after each, after a prompt is cancelled and after a "nothing to import" result; the Analysis
  `+ Add flag` is disabled with the import (or export) sentence when the screen opens in the same turn the operation starts,
  and is enabled again when it ends with no other store change; and `flagsBusy` set through the store hook disables it at
  once and clearing it enables it. Phase c is 36 checks (19, 21, 36 in all).

Order and focus (2026-11-16): the documented single launch is `smoke-parameters.mjs`, `smoke-studies.mjs`, `smoke-reviewer.mjs`,
in that order; each also passes alone on a fresh launch. Sections 19 and 20 of `smoke-studies.mjs` now put back the search, sort,
filters, ticks, tab and screen they found (`listBefore19`), and section 7 of `smoke-reviewer.mjs` starts by resetting the list and
turning on `Emulation.setFocusEmulationEnabled`: its flag editors close on blur, and two long runs in the documented order read
5 and 3 failures (the editor did not stay open) when the operating system's focus moved away from the Electron window mid-run,
while the same section passed alone and in later runs. No store state left by sections 19 and 20 explained it (the list was
default but for the sort), so it was a focus flake, not a product fault.

What the harness cannot see: `confirmImport` of a flags-only plan sends nothing to the main process (`plan.actions.length
=== 0`), but `window.spineContour` is non-configurable, so the missing `importBundle` call is not observed; the suite asserts
the files it would have written are untouched and the toast carries no error. The native save dialog of the CSV exports and
the narrow-window layout (checked at 1180px by a device-metrics override, not a real resize) are not driven by any suite.

**The final fix wave (2026-11-16, the whole-branch review's findings).** New checks, each marked in its name with the
finding it answers:

- `smoke-studies.mjs` 19.10b (M1): at the 1180 px layout, scrolled to the right-hand end, a tick, a click on a FLAGS cell,
  a commit and a tick in the FLAGS menu keep the table's `scrollLeft`, and the list and the menu open from their cells.
  The menu is checked to open over its header cell, not to the pixel: opening it can add or remove the page's vertical
  scrollbar after it is placed, which moves the table by the scrollbar's width (15 px seen once). 19.11 (I2, M3, M2): the
  hint `40 CHARACTERS AT MOST` for 41 characters, a refused piece kept in the box, Enter with nothing highlighted adding
  the typed text, Enter on a held flag doing nothing, and ArrowDown through twelve suggestions keeping the last inside the
  list's visible box with nothing else scrolled. 20.14 (I2, T8): the bulk box's refusal line and Enter on a flag in use;
  20.15 (T8): one popup at a time by keyboard; 20.16 (M4): Delete pressed while the list is open, a store notification
  written between mousedown and mouseup, the click still opens the Delete prompt; 20.17 (I1): 150 throwaway films with
  seeded label records, a bulk change through the list (trusted Enter) then an export at once (every bundled record carries
  the flag), and a single-row delete: the trash pressed (trusted), then in one page call a second change through
  `setStudyFlags` and the prompt's confirm button clicked, on the film whose record the updates reach first (no label file
  left for it); each start probed for record writes still in flight (`recordWritesSettled` not yet resolved). A trusted
  click on the confirm button came after the writes for 150 films had ended in one of two runs, hence the page call.
- `smoke-reviewer.mjs` 7.10: the same hint, refused piece, Enter rule and arrow walk in the Analysis block.
- `smoke-bundle.mjs` phase b's tail (ruling 18): the unsegmented film leaves B's library and A's bundle adds it back with
  B's spelling of its flag; phase c (I1): a flag change and an import started in the same turn, the record written before
  the import's plan.

## The flags scale probe (2026-11-16)

`smoke-flags-scale.mjs` measures the study flags at 100 and 400 invented films (75% of them with a label record on disk in the
scratch profile, the rest without; ten flags in use, a few films with none). Run it on a FRESH launch (it checks that no `SP-8xxx`
study exists), with `SPINE_CONTOUR_USER_DATA` as the launcher printed it (it reads the labels folder):

```
node tools/smoke/launch.mjs
node tools/smoke/smoke-flags-scale.mjs
node tools/smoke/cdp.mjs --quit
```

Each figure is a median of repeated samples, from a trusted input event's arrival in the page to the second animation frame
after it (repaint included), so nothing under one or two frames (16-33 ms) can show. It prints every number, then asserts
generous ceilings at 400 films: the FLAGS cell keystroke is at most 3 times the search-box keystroke and under 150 ms; opening
the FLAGS menu, ticking and unticking a flag, opening the Flag list over 300 ticked films and one keystroke in it are each under
300 ms; the store part of a 300-film bulk add is under 500 ms and the 300-record sync under 60 s. It also asserts that a bulk
add and a bulk remove leave every record's `saved_at` byte-identical, create no record for a film that had none, and hold
`flagsBusy` and `deletingStudies` null throughout. Measured 2026-11-16 at becf790 (two fresh launches): at 400 films the
search-box keystroke 59 ms, the FLAGS cell keystroke 60-61 ms, the bulk add 74 ms to the store and about 1.1 s to the
300 records on disk. Not observable: the main process's own time inside `saveLabelRecord` (only the end-to-end sync is timed).
It cleans up its studies and records in `finally`.
