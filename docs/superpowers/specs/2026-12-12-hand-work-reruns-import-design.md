# Hand work survives re-runs and imports — design

**Date:** 2026-12-12
**Branch:** `claude/hand-work-reruns` (worktree `.claude/worktrees/hand-work-reruns`), off `origin/main` @ `34b2ffa` (v1.9.1).
**Status:** design agreed in chat with the owner on 2026-12-12. This file is the written form for review before the
plan. Nothing is built.

## 1. Why

On 2026-12-12 the owner updated the model and re-segmented 2300 films in a fresh library. About 340 of those films
carry hand work: levels moved, placed or hidden by hand. That work is in a bundle exported on 2026-12-04
(`478 annotated or flagged for delete_CJW_12-4-26.zip` on G:).

Today's import would replace each matched film whole. A read-only dry run of the released planner gave 384 to update,
94 to flag and 0 to skip. On those films:
- levels the owner never touched go back to the old model's positions;
- the 45 films that were only marked reviewed revert to the old model's result;
- the 122 films placed by hand lose the result the new model produced.

The owner will also re-run films **in place** on every future model update. Today a re-run:
- replaces the hand levels on the film, so the hand work survives only in the label record (the "annotation file"),
  which nothing shows;
- clears the review mark;
- leaves the editor reopening with phantom unsaved changes. Discard then restores the old model on every untouched
  level; Save writes the model's positions over the hand work.

There is also no way to re-segment films that already have a result: the Find tab's Segment button runs only
unsegmented or failed films.

Hand work is the owner's review effort and the training data for the next model. It must survive every model update
by one rule, whichever way the new result arrives: a single re-run, a bulk re-segment, or an import.

## 2. Decisions

The owner's (HW1–HW6 and HW26), then the designer's (HW7–HW25), each with its reason, so nobody re-asks them.
Three independent builder reads of the first draft raised 16 questions. The one only the owner could answer is HW26.
Those that changed the rest of the design are settled in HW8 (small edits), HW10, HW11, HW12, HW13, HW14, HW15, HW19
and HW25.

**The owner's**

- **HW1 Hand work wins.** A level the owner moved, placed or hid keeps its position and visibility. Every other level
  takes the current model result. The measurements are recalculated from the merged film. (Proposed by the designer
  and accepted by the owner on 2026-12-12, worked example: L4 moved and L5 hidden on a lumbar film give L4 at the hand
  position, L5 hidden, and L1–L3 and S1 from the new model.)
- **HW2 The review mark (the owner's choice, "2").** A film stays Reviewed only if the model's levels the person did
  not edit are still where they were reviewed. Otherwise it becomes unreviewed and lands in To Review. Re-running the
  same model therefore keeps the mark. The other options offered were "always stay reviewed" and "take each film
  whole".
- **HW3 Re-runs keep hand work by the same rule as import.** ("re-run in place, so make re-runs keep hand work too.")
- **HW4 A Studies-screen button re-segments every ticked film, already-segmented ones included.** ("On the studies
  screen there should be a button that lets you re-segment all the selected even the ones that are already
  segmented.")
- **HW5 The import lets the person choose what it takes.** This was the owner's own suggestion ("let users choose").
  The designer proposed the choices and the owner accepted them: hand-edited levels, review marks, comments, flags,
  and model results from the bundle (off by default), plus a choice for a level edited on both sides: keep newer,
  mine or the bundle's.
- **HW6 The details of the playbacks**, proposed by the designer and accepted by the owner on 2026-12-12 ("Looks
  good"):
  - films the current model failed on come in whole from a bundle, as today;
  - a comment comes in when the local film has none; when both have one, the newer wins;
  - flags merge as today;
  - the annotation file is rewritten to describe the merged film;
  - films the library does not hold come in whole;
  - the model's own result stays stored behind the hand levels, so the level editor's per-level Revert gives the new
    model's position;
  - films placed entirely by hand are re-run too: levels never placed come from the model, which unreviews the film;
  - films with unsaved edits are skipped and named;
  - the annotation file keeps its saved date through a re-run;
  - Stop works as for today's batches;
  - the new button is separate from today's Segment button and asks first;
  - "moved" means more than about 2 pixels;
  - there is no undo.
- **HW26 Both halves ship in one release.** ("Both halves together.") The import merge and the re-run, Re-segment
  work are built, tested and released together, after one owner test. The designer had offered shipping the import
  first, so the 2026-12-04 bundle could be imported sooner.

**The designer's**

- **HW7 The annotation file stays the only home of hand work (approach 1, §7).** Nothing new is stored on the study.
  Every re-run and import reads the file, merges, recalculates and rewrites it. The owner was told this pick and its
  trade-offs before this file was written.
- **HW8 What counts as hand work.** A record level is hand work when:
  - its `state` is `edited` or `manual`, whatever its `source`; or
  - its `state` is `not_visible` and its `source` is `annotator` (hidden by hand).

  Not hand work:
  - `annotator` + `segmented`. The level was only switched off and on again, or swept up by a group checkbox:
    `toggleVisible` and `toggleGroup` stamp `annotator` on levels whose geometry is still the model's
    (`renderer/data/levels.js:586`, `:596`). Counting these would freeze them at the old model's position for good.
  - `annotator` + `not_placed`: shown but never placed. The model fills it.
  - A head whose only change was its rim. The record compares centre and radius only (`label-record.js:107-118`).

  This is the owner's own wording ("moved, placed or hid"). It also catches corrections saved through Mark reviewed,
  which the record writes with `source: model` but `state: edited` (`level-editor.js:511` opens the editor with
  `saved: null`; `label-record.js:79` derives the state against the model).

  An `edited` level counts even when it moved 2 px or less from the model. The person was looking at that level and
  confirmed that spot, and a deliberate arrow-key refinement looks the same in the record. In the 2026-12-04 bundle
  that is 70 of 549 edited levels (19 within 1 px), in 51 films, 9 of which have no larger edit.
- **HW9 The 2 px rule, exactly.**
  - It covers every level code except the hand codes.
  - Points are compared by Euclidean distance (at most 2.0 px each), using the editor's per-kind point table
    (`levels.js:228-239`).
  - A head's radius may change by at most 2 px.
  - Heads are compared as a set (the best of the two pairings), never by slot.
  - A level or a part present on one side only counts as appeared or disappeared; that includes a partial endplate
    gaining or losing a part. So does a change of resolved region.
  - The baseline is the film as it was shown just before the change.
- **HW10 Review marks from two sides at import.** Each mark is tested against what its own reviewer saw:
  - The local mark is tested against the local film. The bundle's mark is tested too, against the bundle's film,
    when "review marks" is ticked.
  - A side's test leaves out only the codes where the merged film shows **that side's own** hand level. A side's hand
    level that is not shown counts like any other level, so it fails when it differs by more than 2 px. That covers a
    conflict settled for the other side, "my hand-edited levels" unticked, and the frame guard refusing the bundle's
    levels (HW25).
  - A bundle hand level landing on a level the local person never edited counts as a move, so the local mark goes.
  - The film ends Reviewed if either mark survives, dated by the later one.
  - When a reviewed side's mark fails and no mark survives, the film gets HW11's reason and lands in To Review. It
    counts as merged and unreviewed, even when its levels do not change.

  This is HW2 applied to both people. With the owner's bundle it puts the 45 films that were only marked reviewed in
  To Review: "the rest appear in your To Review list, so you check only what moved."
- **HW11 A film that loses its mark gets a reason, so it lands in To Review.** Films with hand levels already carry
  the manual-edits reason. A film with model levels only would otherwise read Segmented, so the run or import stores
  the moved codes in qc and the Status reasons gain one line:
  - after a run: "Re-run moved L3, L4 since the review — check them";
  - after an import: "L3, L4 differ from the reviewed film — check them".

  Mark reviewed clears the line, and so does the next run's result. Today a Reviewed film keeps showing every qc
  reason, and the measure queue copies the whole qc into each edit, so without the clearing a re-reviewed film would
  keep a stale "check them".
- **HW12 Unsaved edits.** A film has unsaved edits when its editor is open or stashed with unsaved changes, or when
  edits were committed to the film after its last save (§4.6). Re-runs **and imports** skip such films and name
  them. The viewer's Re-run button is disabled for them, with the title "Save or discard this film's edits before
  re-running". Today a run silently drops a stashed editor (`analysis.js:517`, `level-editor.js:315-318`). Today's
  import checks only open and stashed editors (`studies.js:1131-1134`), so a committed but unsaved local edit would be
  replaced by a bundle hand level with no conflict.
- **HW13 The base at import.** The merge base is a model result:
  1. the bundle's, when "model results from the bundle" is ticked and the bundle film has one;
  2. else this library's, when the local film has one;
  3. else the bundle's, when it has one. This covers local films that failed, were never segmented, or were placed by
     hand;
  4. else none: the film is hand levels only.

  (2026-12-14, the owner's gate) "The bundle film has one" means its study names that result: the bundle's
  `prediction.json` has the prediction id the bundle's study names (absent read as absent on both sides, as P16 reads
  this library's). A film placed by hand in the bundle has none, even when its folder carries an older run's file.

  Hand work from both sides is then merged over that base by one rule, and the mark, comment and flags follow their
  boxes. There is no newer-wins gate for a film the library already has. For a local film the new model failed on,
  this gives the agreed "comes in whole" result: the bundle's model result, the bundle's hand levels, and the bundle's
  mark, which survives because its base is unchanged. Unlike today's whole update, any local hand levels are kept.
- **HW14 What a merge import places.** It places the bundle's stored model result only when the bundle's is the base
  (HW13). It places the bundle's calibration reference only when the local film has no reviewed calibration. A manual
  scale is hand work too, and it changes every mm value. The local thumbnail, region and view stay unless the base
  came from the bundle, in which case they come with it as today. The 2026-12-04 bundle carries no calibration
  references.
- **HW15 Importing the same bundle twice in a row is a no-op.** A merge that would change nothing (levels,
  visibility, comment, mark, qc reason and flags) is "already in the library", as today (`docs/bundles.md:225-233`).
  A hand level on either side always wins. So if the person undoes a hand edit after an import (Revert, or un-hide)
  and later imports the same or an older bundle, the bundle's edit comes back (§8). Gating one-sided hand levels by
  record date instead would bring back the trap this design removes: a Save edits or Mark reviewed made after the
  bundle would block its hand work.
- **HW16 Films with no hand level in their region come out exactly as a plain run does today.** There is no extra
  measuring call, and the geometry and numbers are byte-identical. That is about 1,960 of the 2,300 films.
- **HW17 Full-spine anchors stay the model's.** When C7 or L1 is not hand work, the model's own `c7_centroid` and
  `l1_center` are carried into the merged geometry. The level projection would otherwise swap in quad means
  (`level-projection.js:165`, `:204`), and full-spine measuring honours an incoming `l1_center`
  (`global_sva_measurements.py:140`, `:149-150`).
- **HW18 The L1 pelvic angle on a merged lumbar film is computed the way an edit computes it today**: from L1's four
  corners, not the model's L1 outline. The lumbar measuring call ignores an incoming `l1_center`
  (`backend/server.py:464-470`). Keeping the model's figure needs a small change to the measuring engine, left as a
  follow-up (§8).
- **HW19 A damaged annotation file stops that film; a missing one does not.** The model must never run over hand work
  nobody can see.
  - **Damaged** (the read is refused, the file does not parse, or what parses is not a label record): the film does
    not run, gets no failure mark, and the closing message or toast names it with "its annotation file is damaged".
    At import such a film is skipped and named.
  - **Missing** (the study names a file that is not on disk): the film has no hand work. It runs as a plain run, and
    HW20 creates no file.

  Today `loadLabelRecord` resolves null for both missing and unparsable files (`store-io.js` `readJsonOrNull`), so
  the main process needs a read that tells the two apart. The editor's, Mark reviewed's and the flag sync's existing
  reads are unchanged.
- **HW20 Only existing annotation files are rewritten.** A re-run creates none, by the same rule as the flag rewrite
  (`level-editor.js:558`). A film whose rewrite fails still takes its merged result, and the outcome carries a warning.
- **HW21 The Re-segment confirm reads the ticked films' annotation files to count the hand-edited ones and the unsaved
  ones.** It says "Counting hand-edited films…" while it reads.
- **HW22 The interactive Re-run says what happened**: "Re-ran segmentation. Your 2 hand-edited levels were kept; the
  film stays reviewed." or "…; L3 moved, so the film is back in To Review."
- **HW23 The merged record's saved date.** A re-run keeps the old `saved_at` (and `app_version`). An import uses the
  later of the two records' `saved_at` when the bundle contributed anything, else the local one.
- **HW24 Every run anywhere keeps hand work**: the viewer's Re-run, the run card, FILM UNAVAILABLE's Re-run, Mark
  crops' RUN WITH MARKS, today's Segment batch and the new Re-segment batch. They all go through the one run core
  (`segmentStudy`, `renderer/screens/analysis.js:289`).
- **HW25 The frame guard, on both paths.** Hand points are laid over a stored image only when they belong to it:
  - the width must equal the image width the hand levels were recorded on;
  - the height may be smaller only when every hand point falls inside the image. Toolbar removal cuts only a bottom
    strip and keeps the x/y origin (`docs/toolbar-removal.md`), so the points still line up.

  At import a refused film takes none of the bundle's levels but still takes its comment and flags, and it is named.
  At a re-run a refused film keeps its previous result untouched, with nothing written, and is named ("its hand levels
  fall outside the new image"). Otherwise a lumbar film would be measured with points off the image, and cervical and
  full-spine ones would fail.

  In the owner's data every matched record has the same size as the new stored image (checked on 2026-12-12).

## 3. What it looks like

**Find tab action bar, films ticked.** Today's button and its note are unchanged; the new one sits next to it.

```
[Segment 12 selected]  [Re-segment 40 selected]    28 already segmented
```

With nothing ticked, the new button reads "Re-segment selected", disabled, titled "Tick the studies to re-segment".

**Re-segment confirm**, in the bar like the region-change confirm. First:

```
Counting hand-edited films…                                        [Cancel]
```

then:

```
Re-segment 40 films with the current models?
  Your hand-edited levels on 15 films are kept.
  Films stay reviewed unless the model moves a level you didn't edit.
  2 films with unsaved edits will be skipped.
                                                  [Re-segment]  [Cancel]
```

The last line appears only when there are such films. The prompt is withdrawn when the ticked set changes.

**While it runs:** the bar shows today's progress ("12 of 40 done") and Stop.

**Closing message:**

```
Re-segmented 38 of 40 films. · 29 kept their review mark · 9 back in To Review · 2 skipped with unsaved edits: a.dcm, b.dcm
```

It is followed by today's clauses for failures, missing images and cancellations.

**Status reasons** for a film whose untouched levels moved:

```
Re-run moved L3, L4 since the review — check them
```

**Import prompt**, for a bundle with matched films:

```
Import from 478 annotated…: 384 to merge (0 conflicts) · 94 flags only
  [x] My hand-edited levels      [x] Review marks      [x] Comments      [x] Flags
  [ ] Model results from the bundle (replace this library's)
  Same level edited on both sides:  (•) keep newer  ( ) keep mine  ( ) keep the bundle's
                                                               [Import]  [Cancel]
```

These are the counts the owner's 2026-12-04 bundle should give against the re-segmented library: 339 films with hand
levels and 45 films that were only marked reviewed merge, and the 94 films without an annotation file bring flags
only. "To add", "conflicts", "skipped" and "already in the library" appear when nonzero. Each toggle re-plans and
redraws the counts. While the import runs, the bar reads "Merging 120 of 384…".

## 4. Behaviour in detail

### 4.1 The merge

A merge has three inputs:
- a **base**: a model result's study geometry;
- the **hand levels**: HW8, read from an annotation file, or at import from both files combined (§4.7);
- the film's **region**: the resolved region of the study that carries the base, never `auto`.

It builds editor-shaped levels for all 16 codes:
- **A hand level wins as it is.** A level hidden by hand stays hidden even when the model finds it.
- **Any other level** takes the base's level: visible when the base has it or the film type shows it by default,
  with source `model` when the base has it and `film_type` otherwise. This is the level editor's own fallback, with
  hand-first precedence. A level the model dropped is not brought back from the old file.
- **Femoral heads are paired, never taken by slot.**
  1. A hand head keeps its record circle, rim included.
  2. Each other head takes the leftover base circle nearest its previous position.
  3. A head hidden by hand drops whatever remains.

  The backend sorts circles by (y, x), while the study reads them by slot.

The merged levels are projected to a study geometry by the level editor's own projection. That projection keeps the
base's image size, source hash, coordinate space and anterior side, so the stored model result still matches the
study.

Hand levels outside the film's region (C levels on a lumbar film) are not projected. They stay in the annotation file,
which always carries all 16 codes.

### 4.2 Measurements

If the projected film equals the base's levels (no hand level in the region), the study takes the base's geometry,
numbers and qc unchanged (HW16).

Otherwise there is one direct measuring call (`api.measure`), shaped exactly as the measure queue shapes an edit's,
with the study's calibration. The result is stored the way an edit's is:
- the echo, plus the lumbar region fix;
- qc = the base's qc, plus coverage, plus `manual_edits` (`landmarks: true`, and `femoral` when a hand head is
  projected);
- HW17's anchors carried over.

It does **not** clear the review mark: §4.3 decides that. The run's `qc.models` and model versions stay, so the film
does not read as placed by hand.

### 4.3 The review mark

The film keeps its mark only if it was reviewed and the 2 px test (HW9) passes. The mark is written in the same
state change that writes the result. A film that loses its mark and has no hand level in its region gets HW11's
reason.

- **Re-run baseline:** the study geometry just before the write, which is the film as last shown. It includes
  committed edits, so nothing has to be captured before the stored model result is overwritten.
- **Import baseline:** HW10.

### 4.4 The annotation file rewrite

The file is rebuilt with the record builder already used by Save edits. The editor's levels are the merged levels,
the model is the new model result, the comment is the old record's and the flags are the study's. Rebuilding against
the new model re-derives:
- each hand level's state (`edited`/`manual`), with `model_corners` describing the new model;
- each untouched level as `segmented`, with the new mask's outlines;
- each hidden-by-hand level as `not_visible`/`annotator`.

| Field | Value |
|---|---|
| `saved_at` | HW23 |
| `app_version` | kept from the old record |
| model name and version | from the new run's qc |
| image facts | from the run's own decoded images (re-run) or the stored result (import) |

The write takes the record-write latch with its own kind. It re-reads the file first, and skips with a warning unless
the study, its addedAt, its labelFile and the read `saved_at` are all unchanged. The deleted-meanwhile cleanup is
applied afterwards.

Afterwards the study and the file agree. The editor then opens with no phantom unsaved changes, and Revert on a hand
level moves it to the new model's position.

### 4.5 A single run, step by step

These steps are new in the run core. Today's steps are kept in their places.

1. After today's identity and view checks, if the film has a labelFile: wait for the record-write latch (the latch
   only, not a whole bulk flag sync), then read the file.
   - If it is damaged, stop (HW19). If it is missing, carry on with no hand work.
   - Re-check the run revision and addedAt.
   - The frame guard (HW25) runs once the new image is known (step 4). A refused film stops there, before anything
     is written.
2. Synchronously, just before the run is marked as running: if the film has unsaved edits (HW12), stop with "skipped:
   unsaved".
3. Predict and check for Cancel, unchanged.
4. After the images are decoded and the study is still there:
   - merge over the response's geometry (§4.1);
   - measure if needed (§4.2). A failed measure lands in today's failure path: the film reads Failed and keeps its old
     result;
   - run the review test (§4.3);
   - take the image facts from the decoded images when a file will be rewritten.

   All of this happens before the stored model result is written, so a failure leaves the old result consistent.
5. Write the stored model result (the raw response), cache or dispose the images, and record the prediction snapshot
   (raw), with the merged geometry as its measured geometry. All three are today's steps.
6. One state change writes the merged geometry and numbers, the qc and the review decision. The run stays marked
   running, and the card reads "Updating the annotation file" when a rewrite follows.
7. Forget the film's editor and film window, as today.
8. Rewrite the annotation file (§4.4). An error becomes the outcome's warning.
9. Clear running.

The outcome gains `kept` (hand levels kept) and `unreviewed`. The interactive toast is HW22's.

Cancel still works until the end of prediction. The merge, measure and rewrite take milliseconds and run in the
"saving" stage.

### 4.6 Unsaved edits

A film has unsaved edits when any of these holds:
- its editor is stashed (`hasStashedEditor`) with unsaved changes;
- its editor is open with edit mode on (import's existing rule, `studies.js:1131-1134`);
- edits were committed after its last save. This check runs only on films whose qc says manual edits were committed.
  A projected level counts as an unsaved edit when the study's level differs both from the old model (the snapshot,
  else the stored result) and from the annotation file's level. This catches edits committed after the last Save that
  survived a restart. It does not flag films whose study shows a model left there by an old-code re-run.

The check runs at each batch turn as well as in the confirm, because a queued film can be opened for editing
mid-batch.

### 4.7 The Re-segment button and batch

**The planner**, a sibling of today's: ticked, visible, real rows only (no all-visible fallback), supported views,
with no "already segmented" filter.

**The batch driver** gains a re-segment mode:
- the "already has measurements" skip is dropped; the deleted or reused-id skip stays;
- each turn checks for unsaved edits;
- turns fold `unsaved` (with names) and `unreviewed` into the batch;
- it has its own closing message (§3).

Today's Segment planner, driver mode, texts and tests do not change. The planner's mismatch with the driver for
failed films that still have numbers (`data/batch.js:32` vs `:145`) is not copied into the new mode.

**The confirm** is built like the region-change confirm. It is:
- reset on render and on navigation;
- withdrawn when the ticked set changes;
- closed with the bulk-flags panel;
- part of the repaint key.

Confirming re-checks for a run, a batch, an import or a deletion, then starts the batch.

### 4.8 Import

**What a matched film does.** Every film the library already has goes through the same merge; there is no
whole-film path and no newer-wins gate for it. Planning is pure and happens at plan time, so the prompt can show the
counts. The local records are read whole (today they are stripped to the date and image hash).

- **Skipped and named:** the local film has unsaved edits (HW12), or its annotation file is damaged (HW19).
- **Base:** HW13. When this library's model result is the base, that is the local study geometry. When the bundle's
  is the base, it is the bundle study's geometry, and its stored result is placed (HW14).
- **Hand levels:** the local hand levels combined with the bundle's (when "my hand-edited levels" is ticked).
  - A code that is hand work on one side only takes that side's level (HW15).
  - A code that is hand work on both sides and differs in visibility or geometry is a conflict. It is settled by the
    choice: newer (by whole-record `saved_at`), mine, or the bundle's.
- **Frame guard:** HW25, against the base's stored image. A refused bundle contributes no levels.
- **Calibration:** HW14. The merge's measuring call uses the calibration the film ends up with.
- **Comment** (when "comments" is ticked): the bundle's if the local one is empty, else the newer one's.
- **Flags** (when ticked): merged as today.
- **Review mark:** HW10, including the To Review reason.
- **Date:** HW23.
- **Nothing would change:** "already in the library" (HW15).

**Confirm order.** The planner keeps today's single state change after the files are on disk (PB4):
1. Place the adds as today, plus the stored results and calibration references that HW14 places for merge films.
2. Run one measuring call per changed merge film, in sequence, with progress in the bar. A failure leaves that film
   untouched and names it.
3. Write each merged film's annotation file. A film without one gets a fresh name, set on the study only after the
   file is written.
4. Make ONE state change over the films whose file was written; a film whose write failed keeps its old study and is
   named. The file is the authority for hand work, so the study must never claim bundle levels that no file holds.
5. Forget the merged films' editors and replace their measured snapshots.
6. Sync flags for the rest, as today.
7. The toast counts merged, unreviewed, conflicts and failures.

When the backend is not ready, the merge films whose levels change are refused, with a toast. Adds, flag-only films,
and merge films whose levels do not change (no measuring call needed) still import.

### 4.9 What must not change

- Films with no hand work get exactly today's run (HW16), apart from the review decision: a same-model re-run now
  keeps the mark.
- Today's Segment button, its planner and its pinned texts.
- The label record schema: no new fields, and no version bump.
- The study store schema: no new level fields. The one addition is a free-form qc key for HW11, which the validator
  already keeps.
- The backend.
- Adds in import (films the library does not hold come in whole, as today).
- Bundle export.

One import behaviour changes on purpose. A film the library already holds is never again replaced whole behind the
newer-wins gate: today's rule B4 ("the newer annotation wins") gives way to the merge (§4.8). Its documented
rulings in `docs/bundles.md` are rewritten.

## 5. Goals, non-goals, anti-goals

**Goals**
- Hand work survives every model update by one rule, whether the new result comes from a single re-run, a bulk
  re-segment or an import.
- Already-segmented films can be re-segmented in bulk from the Find tab.
- The review mark means what it says: the levels shown are the ones someone checked.
- The annotation files stay correct training data: they describe the film on screen, against the model it now
  carries.

**Non-goals**
- An undo for a re-run.
- Keeping more than one model result per film, or comparing models side by side.
- Per-level dates of hand work.
- Changing the measuring engine (HW18's L1 figure is a follow-up).
- Re-segmenting with a model other than the current one.

**Anti-goals** (failures even if it otherwise works)
- Any path that silently drops hand work: a run, an import, a Discard after a run, or unsaved edits.
- A film left Reviewed while showing levels nobody reviewed.
- A study claiming hand levels that no annotation file holds.
- A hand level frozen at an old model's position because it was merely toggled.

## 6. Constraints

- Build on a worktree off `origin/main`. The main checkout holds unrelated uncommitted work and must not be touched.
- Every new await in the run core needs the revision and addedAt checks. Every early return after running is set
  must clear it, or the card reads RUNNING forever (`analysis.js:294-296`, `:420-434`).
- PB4 at import: one state change after the files are written (`studies.js:1199`).
- The record-write latch serializes every annotation-file write (`level-editor.js:332-344`).
- Pinned texts change only on purpose, with a recorded ruling: the import prompt (`test/bundle.test.js:970-980`,
  `tools/smoke/smoke-bundle.mjs:252`).
- Testing uses synthetic films only, checked through DOM, store and file reads, never screenshots of real films.
- The owner tests before anything is pushed or released. There is one release and one owner test for the whole
  design (HW26).

## 7. Approaches

1. **Rebuild from the annotation file each time (chosen).** The file stays the one home of hand work. Each run and
   import reads it, merges (§4.1), measures, and rewrites it with its date kept.
   - **For:** nothing new to fall out of step; films without hand edits are unchanged; one pure merge serves every
     entry point.
   - **Against:** the Re-segment confirm must read files to count; import does more work and shows progress; the run
     core that every caller uses is touched.
2. **Also keep a copy of the hand levels on each film.** The same merge and rules, plus a stored per-film copy so the
   confirm counts instantly.
   - **Against:** a second copy can lag the file (after a crash or an import placing a file) and needs its own
     validation and migration. Its drift check would wrongly skip films that an old-code re-run left inconsistent.
     It is the largest of the three.
3. **Merge in the backend.** Prediction takes the hand levels as locks and returns the merged film; import uses a new
   endpoint.
   - **Dropped:** it saves one millisecond-scale measuring call per film next to seconds of prediction. Level
     ownership (C2/C7 centroids, partial endplates, head identity, region gating) would be written in Python and in
     the renderer, and any disagreement shows up as phantom unsaved changes and an unreview on the next Edit. It also
     widens the prediction API and needs a backend rebuild for every test.

Five read-only readers mapped the code, three designers drafted one approach each, and a judge checked their claims
against `origin/main` and scored them (1: 18/25, 2: 13, 3: 11). The judge's three fixes to approach 1 are part of
this design:
- project against the study carrying the new result (§10, trap 1);
- write the files before the import's state change (§4.8);
- use a precise unsaved-edit check (§4.6).

## 8. Known limits

- **Old-code re-runs.** Every re-run since 1.1 left the annotation files untouched. On the first new re-run, hand
  levels already wiped from the film come back from the file. That is the point, but the numbers change while the
  mark is kept, because the hand levels are not part of the 2 px test.
- **Same-model re-runs may not be bit-identical.** GPU argmax near-ties and the full-spine consensus crop can move a
  point more than 2 px and unreview a film. This workstation runs on CPU.
- **"Keep newer" compares whole files.** A file re-saved for an unrelated level reads as newer for every level.
- **An undone hand edit can come back.** If the person reverts or un-hides a level after an import and later imports
  the same or an older bundle, that bundle's hand level wins again (HW15). The annotation file does not record that
  a level was deliberately returned to the model. Remembering that would need a schema change, so it is left as a
  follow-up.
- **Hand points placed on the decoded original.** If the stored model image is cropped at the bottom, cervical and
  full-spine measuring refuses points outside it. Such a film reads Failed and keeps its old result.
- **Head pairing by nearest previous position is a heuristic.** A wrong pairing unreviews a film it should not.
- **Queued films read Processing.** During a long Re-segment every queued film counts as unsegmented in the status
  filters, as in today's batches.
- **Follow-up: the model's own L1 figure.** Keeping it on merged lumbar films (HW18) needs `/measure` to honour an
  incoming `l1_center`.

## 9. Checking it

**Unit tests (node, no Electron):**
- **The merge:**
  - the hand-work predicate over every state/source pair;
  - precedence: hidden by hand stays hidden; a dropped level is not resurrected; T1/T4 are kept;
  - head pairing with the circle order swapped;
  - region and anterior side from the base, with the stored-result match asserted;
  - the no-hand fast path returning the base untouched;
  - the anchor carry-over;
  - the 2 px test at 1.9 / 2.1 px, a 1.5/1.5 diagonal (2.12 px, lost), appear/disappear, a head swap, a region change.
- **The annotation file:** a rewrite keeps `saved_at` and `app_version` byte-identical and still validates.
- **The measure request:** parity with today's queue payloads after the shaping is shared.
- **Batch:** every existing pin still passes; the re-segment planner and texts; the driver does not skip segmented
  films, skips unsaved ones by name, and Stop works.
- **Import:**
  - the base choice (HW13) per option and per local state: has a result, failed, unsegmented, hand-placed;
  - one-sided hand levels and the three conflict choices;
  - the comment rule;
  - the two-mark rule (HW10), including the codes a side actually contributed, and the To Review reason for a
    reviewed-only bundle film whose mark fails;
  - the frame guard (HW25), including a shorter local image with every hand point inside;
  - calibration placement (HW14);
  - skips for unsaved edits and damaged files;
  - the same bundle twice in a row gives a skip;
  - the new prompt text, as a ruling.
- **Reading the annotation file:** missing versus damaged versus a record (HW19), through the new main-process read.
- **The HW11 reason:** set by a run and by an import, cleared by Mark reviewed and by the next run.
- **The run core with the stubbed bridge:**
  - no file gives today's patch except the review decision;
  - a hand file gives merged geometry, one measure call, the raw stored result, and the file rewritten with the old
    date;
  - a failed measure leaves the old result;
  - an unreadable file means no run;
  - a stashed editor means a skip.

**Smoke:** synthetic films with the real backend. Cover a re-segment over hand levels, a repeated import being a
no-op, and a conflict choice.

**The owner's test:** a test build on a scratch profile against a copy of the library. Check:
- importing the 2026-12-04 bundle into the re-segmented library: the prompt reads 384 to merge and 94 flags only;
  - the 339 hand-edited films keep their hand levels, with every untouched level the new model's;
  - the 45 reviewed-only films land in To Review with the "differ from the reviewed film" reason;
  - the films the new model failed on (about 18) come in with the bundle's result;
- a Re-segment of a ticked set: the counts kept, unreviewed and skipped.

## 10. Left to the builder

The design fixes the behaviour above. The following are the builder's, within it:
- module and function names (the judge's sketch: a pure `renderer/data/hand-merge.js` with `handLevels`,
  `combineHand`, `mergeLevels`, a changed test and `reviewSurvives`; the measure request shaping moved out of
  `viewer/measure-queue.js` into a shared pure helper; a Euclidean `pointsWithin` exported from `levels.js`);
- an `imageFacts(images)` helper split out of `imageInfo`'s pixel and hash body;
- the exact wording of messages, within §3's sense;
- how the prompt's checkboxes are laid out.

**Traps the code check found**, each verified against `origin/main`:
1. Don't rely on a non-`auto` editor region alone. For a hand-placed Auto film `regionFollowsLevels` still returns
   true (`level-projection.js:49-53`, `predictions.js:23-25`). Project against a study already carrying the new
   predictionId and qc. Otherwise the region can differ from the stored result's, and the film reads FILM
   UNAVAILABLE.
2. Don't build the merge with `openEditor` over the new geometry and the old file. It takes the study's geometry
   first (`levels.js:535`), so the model overwrites moved levels, and its fallback resurrects levels the model dropped.
3. Don't test hand work by `source === 'annotator'` alone (HW8).
4. Don't use `sameGeometry(a, b, 2)` for the 2 px rule. Its tolerance is per axis (`levels.js:198-207`), and its
   circles ignore the rim.
5. Never pair femoral heads by slot (`levels.js:447-448` vs `backend/utils.py:236`).
6. Never push merged geometry through `commitGeometry`. It always clears the mark (`measure-queue.js:75`) and flushes
   another study's pending call. Call `api.measure` directly (`api.js:68-70`).
7. Never use `writeRecord` for the rewrite. It stamps the date as now (`level-editor.js:376`). Use `toLabelRecord`
   with the old `saved_at` (`label-record.js:209`, `:225`), under the latch.
8. Check unsaved edits before running is set, and again at each batch turn (`analysis.js:517`, `viewer.js:1639`).
9. Take the image facts from the decoded response images before a batch disposes them (`analysis.js:480-481`).
   - Never call `imageInfo` without `storedOnly` from a batch or an import: it replaces the single image cache
     (`analysis.js:752`).
   - With `storedOnly`, the result's `sidecarGeometry` is null when the film is cached; fall back to the prediction
     snapshot, as `writeReviewRecord` does (`level-editor.js:508`).
10. Writing the stored result (`analysis.js:450`) and recording the snapshot (`:494`) overwrite the old model.
    Anything the unsaved check needs from the old model must be read first.
11. The lumbar validator requires `l1_center` to be a point exactly when L1 has a quadrilateral, and `hip_midpoint` to
    match the circle count (`persistence.js:134-136`). Use the measuring echo as-is for those keys.
12. Put HW11's reason in `reviewReasons` (`status.js:74-84`), not in `landmarkReviewReasons`, which returns early for
    full spine and cervical (`status.js:39`, `:46`).
13. At import, don't reuse the copy-the-bundle-file placement for a merge film's annotation file
    (`bundle-io.js:444-448`): the merged file is built, not copied. The stored-result and calibration placements are
    reused where HW14 places them.
14. Fix the stale docs on the way: `CLAUDE.md:399-402` (T1 and T4 are projected now) and `:782` (`/measure` also
    returns qc). Update `docs/bundles.md` (rule B4, "the newer annotation wins", and the S38 resume text) and
    `docs/level-editor.md`.

## 11. For the owner, outside the code

- Once this ships, importing the 2026-12-04 bundle into the re-segmented library keeps the new model on every level
  you didn't touch. Today's trap goes away: pressing Save edits or Mark reviewed before the import would make today's
  import skip a film, but it does not stop the merge.
- Until then, don't import that bundle into the re-segmented library with the released app. Every matched film would
  come in whole (§1).
