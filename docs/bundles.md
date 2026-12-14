# Moving films and annotations between computers: bundles

An annotation bundle (2026-10-15) is a folder holding films from one Spine Contour library together with everything the
app knows about them: the model's result, your edits and comment, the review mark and the manual image scale. **Export**
writes one from the Studies list; **Import bundle…** reads one into another library, or into the same library after an
edit on the other side. It is how you carry films and their annotations to a second computer, or bring a colleague's
annotations of films you already hold into your own list. Spec
`docs/superpowers/specs/2026-10-15-annotation-bundle-export-import-design.md` (decisions B1–B9); plan
`docs/superpowers/plans/2026-10-15-annotation-bundle-export-import.md` (rulings PB1–PB10, and S1–S44 in its Ledger).
Since 2026-12-12 a film the library already holds is **merged** level by level, never replaced whole: spec
`docs/superpowers/specs/2026-12-12-hand-work-reruns-import-design.md` (decisions HW1–HW26); plan
`docs/superpowers/plans/2026-12-12-hand-work-reruns-import.md` (rulings P1–P24, and its Ledger).

Both buttons only read and write files on this computer. Nothing is uploaded, and the app makes no network call for
either one (B9).

A bundle is not the measurements CSV. The CSV export stays its own file for spreadsheets and cannot be imported back
(see the roadmap); a bundle carries the films and their annotations and nothing else reads it.

## What a bundle holds

A bundle is a plain folder (B2), not an archive. You can open it, copy it to a stick or a share, and delete it like any
other folder.

```
spine-contour-export-2026-10-15-1432/
  manifest.json
  lateral_lumbar_001/
    study.json                       the study's record, with its film path cleared
    prediction.json                  the model's result and the stored 8-bit image, when the film was segmented
    lateral_lumbar_001.label.json    the label record, when you have saved edits or marked the film reviewed
    calibration.json                 the manual image-scale reference, when you applied one
    film/lateral_lumbar_001.dcm      the original film, as it was added
  lateral_lumbar_001-2/              a second film with the same name
```

- **The folder's name** is `spine-contour-export-` and the date and time of the export on your clock. If the folder you
  chose already holds one of that name, the new one takes `-2`, `-3` (S1).
- **A film's folder** is its file name without the extension, made safe for every file system, with `-2`, `-3` for a
  second film of the same name. Names never end in a dot or a space (S10).
- **`study.json`** is the study as the library holds it: its name, view, region, subject, timepoint, film date, note,
  clinical fields, measurements, geometry, review mark, flags (2026-11-16) and the comment on its label record. Only the
  film's location is left out.
- **`prediction.json`** is the model's result for the film (the same sidecar the app keeps in its data folder). A film
  with no model run, a film placed by hand included, has none.
- **The label record** is the file Save edits writes (see [the level editor](level-editor.md#the-label-record)), under the
  name the study already gave it. Its `comment` and its `flags` travel with it.
- **`calibration.json`** is the manual image-scale reference you applied to the film, so a re-run on the other computer
  keeps your correction (B7).
- **The original film** is the DICOM or image file you added, copied byte for byte (B3), so the other computer can
  re-run it, window it on its full bit depth and move it like any film. The manifest records the film's SHA-256, which
  is how an import recognises a film it already holds.
- **`manifest.json`** lists the films and is written last. A folder cut off mid-export has no manifest, and Import
  refuses it with `This folder is not a Spine Contour bundle.` Delete such a folder and export again.

Demo studies are never exported.

## Exporting

On the **Find** tab, beside Delete, the button reads **Export all**, or **Export N selected** when you have ticked rows.
It follows the same rule as the CSV export (B6): the ticked rows that are visible, or every visible row when none is
ticked, so the search box and the workspace and folder filters decide what goes in. Choose the folder to put the bundle
in; cancelling does nothing. The button reads `Exporting…` until the toast.

The button is disabled, with the reason in its tooltip, while a run or a batch is in flight, while studies are not being
saved (the tooltip names why), while another export or an import is running, and when no study is visible. It asks for no
confirmation: the folder you pick is the commitment. A hundred DICOM films take as long as copying them; there is no
progress bar.

The toast reads `Exported 12 studies to <the folder>`. When it can say more it adds:

- `· 2 films were not found and were left out (a.png, b.png)`. The film's file had moved, could not be opened, or has a
  name that cannot be a file name in a bundle (S4). The study is still in the bundle with its result, record and scale,
  and imports without a film (see below).
- `· 1 file could not be read (a.png sidecar)`. A model result (named `<film> sidecar`), a label record (named by its
  own file name) or a scale reference (named `<film> calibration`) exists in the library but could not be read, so that
  one piece is left out and the rest of the study is written (S37, S40). A study with no file name is named by its
  folder in the bundle.

If the folder you chose cannot take the files, because the stick is full or the folder is read-only, the export stops
instead with a sentence such as `The film a.png could not be written to the bundle. Is the folder full or read-only?`
(or the same for a sidecar, a label record or a calibration reference) (S39). A film is reported as not found only when
it was not there to copy, never because the bundle's folder refused it. The half-written bundle has no manifest, so
Import refuses it: delete it, free some space or choose another folder, and export again.

## Importing

**Bringing hand edits into a library you re-segmented.** In short:

1. If the bundle came as a `.zip`, unzip it into its own folder, and keep that folder where it is: the films added from
   it are read from there (see "Keep the folder where it is").
2. Import before you press **Save edits** or **Mark reviewed** on those films. A film with edits not yet saved is
   skipped as `being edited`; a file saved first is the newer one, so where both sides edited a level this library's
   wins; and a film marked first can lose its mark when the bundle's levels arrive.
3. Leave **Model results from the bundle** unticked. Each film keeps this library's re-segmented result, with the
   bundle's hand-edited levels laid over it.
4. When it ends, read the toast's `not merged` and `without the bundle's levels` lists: those films did not take the
   bundle's levels, each with its reason.

On the **Studies** screen, in the drop area beside **Choose radiograph**, **Import bundle…** asks for a bundle folder
(the one that holds `manifest.json`). The app reads it, works out what each film would do, and shows a prompt in the
Find bar instead of the usual buttons (ruling P8):

> Import from spine-contour-export-2026-10-15-1432: 2 to merge (1 conflict) · 2 flags only · 10 to add · 3 to skip.
> The films stay in this folder, so keep it where it is.
>
> [x] Hand-edited levels from the bundle   [x] Review marks   [x] Comments   [x] Flags
> [ ] Model results from the bundle (replace this library's)
>
> Same level edited on both sides:  (keep the newer)  (keep this library's)  (keep the bundle's)
>
> [Import]  [Cancel]

Each count shows only when it is above 0, in that order and joined with ` · `; ` (1 conflict)` (or `(N conflicts)`)
shows only when there are conflicts, and the last sentence only when there are films to add. The four boxes start ticked
and the fifth unticked, and `keep the newer` starts pressed (P21 pins these labels). Ticking a box or pressing a choice
plans the import again over what was already read and redraws the counts; nothing is read again. A choice that leaves
nothing to import shows the nothing-to-import sentence below in place of the counts, and Import stays disabled until a
box brings something back. Focus starts on Cancel, and Escape cancels too. Nothing has been changed yet. If there is
nothing to add, merge or flag the prompt does not appear and a toast says why instead: `Nothing to import: already in the
library: a.dcm, b.dcm`. A folder with no manifest is refused with `This folder is not a Spine Contour bundle.`, and a
bundle written by a newer Spine Contour than the one importing it with `This bundle was written by a newer Spine Contour
(schema …). Update the app to import it.`

- **A film the library does not hold** is added as a new study, ready to open, review and edit. It takes the subject,
  timepoint, note and clinical fields the bundle recorded, and its model result, label record, comment, flags, review
  mark and image scale come with it.
- **A film the library already holds** is matched by the film's content, never by its file name (B4): the bundle's
  SHA-256 against the library's. A bundle that names a film the library holds under another name still matches; two
  different films that share a name do not. It is **merged** (see "A film the library already holds" below): the
  count `to merge`.
- **A film the library already holds, where only the flags differ,** is *flags only* (2026-11-16, FL22). It gains the
  bundle's flags and nothing else; see "Flags" below.
- **Anything else is skipped and named**, with its reason: `already in the library` (the merge would change nothing),
  `being edited` (the film has unsaved edits), `annotation file damaged`, `hand levels outside the image`, `its saved
  segmentation is missing` or `malformed`. A damaged file in the bundle (a `study.json`, label record, model result or
  scale reference that cannot be read) makes that one film `malformed` and never stops the others (S38).

The import button is disabled, like Export, while a run, a batch (Segment or Re-segment), an export or another import
is in flight, and while studies are not being saved. While an import reads files it reads `Importing…`, and the bar's
other actions wait for it (S25, S30): Segment and Re-segment among them. The prompt is withdrawn if the library changes
before you answer (a run ending, a subject typed in the list, a film added) because its plan was made against the list
as it was (S26); press **Import bundle…** again. If the library changed while the bundle was being read, a toast says so
and no prompt appears (S29).

**While the confirmed import runs** (P7, P19), the bar reads `Merging 3 of 12…` while it measures the merged films, then
`Writing 3 of 12…` while it writes their annotation files. There is no Stop: the import runs to its one state change
(PB4). Closing the window is refused with the toast `Wait for the import to finish.`, and so are, on the Analysis screen,
Re-run segmentation (the toolbar's is disabled with that title), the run card's buttons, RUN WITH MARKS, Edit, Save
edits, Mark reviewed (disabled, its note reading the same sentence) and the Region and Orientation selects, and on the
Calibration screen remembering a scale for the study. The import goes in this order:

1. Each film to merge is measured (one `/measure` call for a film that shows a hand level, none otherwise). Nothing on
   disk changes yet. A film whose measuring call fails is named and goes no further.
2. Each film whose base is the bundle's result (below) has its own stored result copied aside.
3. The adds' files are placed, and for the merged films the bundle's stored results and scale references the merge
   places.
4. Each merged film's annotation file is written. A film whose file could not be written is named and keeps its old
   study.
5. ONE state change applies every merged film whose file was written and every add. Just before it, each merged film is
   checked again: one that was changed meanwhile is named `changed during the import` and left as it was.
6. A film whose bundle result was placed but which did not merge gets its own stored result back (or the placed one
   removed, when it had none), so its study and its stored result still match. Every other copy set aside is dropped.
7. The label records' flags are brought in line with the studies, as below.

When the import ends, the toast reads like `Imported 10 studies, merged 2, flagged 2, skipped 3 (already in the
library: a, b; being edited: c)`; `flagged N` shows only when films gained flags. A film to add whose file in the
bundle was damaged or gone by the time it was placed, or whose scale reference was refused, is counted there too, under
`malformed`: nothing of it was written and the import went on with the others (S38). A film to merge in the same case
is named under `not merged` with the reason `its files could not be placed` (below): nothing of it was written, so it
keeps its own stored result. After the counts, when they apply:

- `· 1 back in To Review`: merged films that lost their review mark (see "Review marks" below).
- `· 1 conflict settled: kept the newer level` (or `kept this library's`, `kept the bundle's`, as chosen): levels edited
  on both sides.
- `· 1 not merged: d.dcm (changed during the import)`: merged films left as they were, each with its reason, five
  named and then `, …`. The reasons: the measuring call's own sentence (`The bundled backend is not ready.`), `its
  saved segmentation could not be read` (its stored result could not be copied aside), `its files could not be
  placed`, `its stored result could not be read`, `its annotation file could not be written`, `changed during the
  import`, `it could not be merged`, and `its own stored result could not be put back` (see "Limits" below).
- `· 1 without the bundle's levels: e.dcm (outside the image)`: matched films that took none of the bundle's levels,
  because they fall outside the base image or because the bundle's annotation file is damaged (`its annotation file is
  damaged`); every one is named, as the skips are. Such a film still takes the bundle's comment, mark and flags as the boxes say,
  and is named whatever it ended as, `already in the library` included (the nothing-to-import toast names it too).
- `· 2 without film (x.dcm, y.dcm)`: those studies came in without a film (see below).
- `· 1 not added because the library changed (z.dcm); import the bundle again`: a film was added by another route while
  the import ran and took the id the plan had set aside for this one (S28). Nothing is lost; import the bundle again.
- `· the annotation file could not be updated for 1 film`: that film's flags are in the library but its annotation
  file could not be rewritten to match (see "Flags"). It is corrected the next time that film's flags change or its
  record is saved.
- `· stopped at q.dcm: <reason> Import the bundle again to continue.`: a file could not be written into this
  computer's data folder (the disk was full, a file was held open by another program). The films placed before it are
  added or merged; a merged film whose files came after it is named under `not merged` (`its files could not be
  placed`) and gets its own stored result back. Importing the bundle again continues: the films already added or merged
  are `already in the library`, because the merge would change nothing, and q.dcm and the films not merged are offered
  again, as new films if they were (they were never added) and as merges if the library held them (S38).

Anything that stops the import between placing its files and its state change ends it with the toast `The import
stopped part-way. Import the bundle again to finish it.`: nothing is applied, and the stored results placed for merged
films are put back as in step 6.

## The identifiers warning

**A bundle is for your own machines** (B3). A DICOM header can hold patient identifiers (a name, a medical record
number, a birth date, institution and exam dates), and the bundle carries the original file untouched. `study.json`
carries the file's name and whatever you typed in the study drawer: the subject, the note, the clinical fields. Do not
email a bundle, put it on a shared drive or hand it to a collaborator unless the films have been de-identified and the
study names and notes checked, in the way your approval for the data requires. The app does not remove identifiers and
does not warn about them in the file; this page is the warning.

## Keep the folder where it is

Imported films stay in the bundle folder (B5). The app keeps no copy of a film's bytes anywhere: a study's `filePath`
points at the film, as it does for every film you add, and an imported study's points into the bundle. Moving, renaming
or deleting that folder, or pulling out the stick it is on, breaks the path:

- A **re-run** and **window / level** need the original film. When a run finds it missing the app says
  `<file> was not found. Choose its new location.` and you point it at the film's new place, as for any film you have
  moved; once chosen, the study remembers the new place.
- A film **placed by hand** shows its original on the stage, so its stage reads `The source film could not be found.`
  until the film is found again.
- A film segmented by a model keeps opening on its stored image, which lives in the library and not in the bundle.

So copy a bundle to a permanent place on the computer first (not a stick you will take back), and import from there.

## A film the library already holds

Since 2026-12-12 the rule is **the merge** (HW1, HW13; it replaces B4's "the newer annotation wins"). Hand work wins
level by level, from both sides, and every level nobody touched takes one model result, the base. There is no
newer-wins gate for the film as a whole.

| The bundle's film | What happens |
|---|---|
| the library does not hold it | added, whole, as before |
| held; the merge would change its levels, visibility, comment, mark, review reason, stored result or image scale | merged |
| held; only the flags differ | flags only |
| held; the merge would change nothing (HW15) | skipped, `already in the library` |
| held; that study has unsaved edits: open in edit mode, its editor left unsaved by opening another study, or edits committed after its last Save edits (HW12) | skipped, `being edited` |
| held; its annotation file on this computer cannot be read (another program holds it open), does not parse, or is not a record this app reads (HW19, P14) | skipped, `annotation file damaged` |
| held; its own hand levels on this computer fall outside the base image (P3) | skipped, `hand levels outside the image` |
| held; it has a model result whose stored result is missing or not its own, the bundle has none, and either side has a hand level it would show or an annotation file the merge would rewrite (P16; final review FW-4) | skipped, `its saved segmentation is missing` |
| held; its own stored result is there but could not be read (another program holds it open, or the file is not a stored result), and it would have been the base (final review FW-5) | skipped, `its saved segmentation could not be read` |
| `study.json` or a named label record missing or damaged, a model result or scale reference damaged, or a path outside its folder | skipped, `malformed` |

**The base** (HW13) is a model result:

1. the bundle's, when `Model results from the bundle` is ticked and the bundle's film has one;
2. else this library's, when the film here has one (not failed, not placed by hand) whose stored result can be read and
   is the study's own;
3. else the bundle's, when it has one: a film whose run failed here, one never segmented, one placed by hand, or one
   whose stored result is missing or not its own takes the bundle's result;
4. else this library's earlier result, for a film whose last run failed but which still holds the result an earlier
   run left, when that stored result is the study's own: the film keeps its levels and its failure mark (final review
   FW-7);
5. else none: the film is hand levels only, and reads Hand-placed afterwards.

The bundle's model result is the one its film shows: its study names that stored result (the same prediction id). A
film placed by hand in the bundle has none, even when its folder still carries the `prediction.json` of an older run
it never used, and neither does a film whose `prediction.json` is another run's (2026-12-14, the owner's gate).
This library's base is its stored result, never the study's geometry, which already shows the film's own edits (P16).
When the bundle's result is the base, its stored result is placed for the film (HW14), and the study takes the bundle's
prediction id, region, anterior side, thumbnail and, when the bundle names one, view; a failure mark goes (P18). A film
with no base drops its model record, so it reads as placed by hand.

**Hand levels.** A level is hand work when it was moved, placed or hidden by hand (HW8, see [the level
editor](level-editor.md#the-label-record)): `edited` or `manual` in the annotation file, or `not_visible` from the
annotator. A level the model found that the file records with no geometry (`not_placed` or `not_visible` with source
`model`) is hidden by hand too: that is how Mark reviewed wrote a hide committed before the film had a file (final
review FW-2). This library's come from its annotation file; the bundle's from its own, when `Hand-edited levels from the
bundle` is ticked.

- A level that is hand work on one side only takes that side's level, whichever record is newer.
- A level that is hand work on both sides and differs, in visibility or by any amount, is a **conflict**, settled by the
  choice: `keep the newer` (the record with the later `saved_at`; a tie, or a date that cannot be read, keeps this
  library's), `keep this library's` or `keep the bundle's`. "Newer" compares whole records, so a record re-saved for an
  unrelated level reads as newer for every level.
- The femoral heads are paired by the femur each belongs to, never by their numbers (P13); a head's number can change,
  its place never does.
- Every other level takes the base's.

**The frame guard** (HW25). A side's hand levels are laid over the base image only when they belong to it: the image
width the record names must equal the base image's, and its height may be smaller only when every hand point falls
inside. The bundle's levels refused this way, or a bundle annotation file that is damaged, bring none of their levels
(the toast's `without the bundle's levels`), while the comment, mark and flags still follow their boxes. This library's
levels refused this way skip the film.

**Measurements.** A merged film that shows a hand level is measured once, with the image scale it ends up with; one
that shows none takes the base's numbers unchanged.

**The image scale** (HW14). The bundle's manual scale reference is placed only when this library's film has no
reviewed one (none corrected or cleared by hand). A corrected reference in the bundle over the film's automatic one is
a merge even when nothing else differs (ruling I9-B2).

**Review marks** (HW10). Each mark is tested against what its own reviewer saw: this library's mark against the film
here, and the bundle's (when `Review marks` is ticked) against the bundle's film. A side's test leaves out only the
levels where the merged film shows that side's own hand level; any other level that moved more than 2 px, appeared or
disappeared fails it, a bundle hand level landing on a level this library never edited included. The film ends
Reviewed if either mark survives, dated by the later. When a mark fails and none survives, the film lands in To Review
with the reason `L3 differs from the reviewed film — check it` (or `L3, L4 differ … — check them`) in its status
reasons and the Measurements panel, and counts in the toast's `back in To Review`, even when its levels do not change.
Mark reviewed clears the line. Importing the same bundle again keeps the line the film already carries (ruling I9-B1).

**The comment**, when `Comments` is ticked: the bundle's when this library's is empty, else the newer record's. This
library's comment is the one in its annotation file, as the editor reads it; the study's copy counts only for a film
with no annotation file (final review FW-6).
**Flags**, when `Flags` is ticked: merged as below.

**The annotation file** is rebuilt to describe the merged film (never copied from the bundle): under the study's own
`labelFile`, or under a new name when the film had none and either side has a record. Its `saved_at` is the later of the
two records' when the bundle contributed anything (a hand level, its comment, its surviving mark or its stored result),
else this library's; a film with no record here takes the bundle record's `saved_at` and `app_version` (HW23, P17).

A merge keeps what is yours on this computer: where its film lives, its name, workspace folder, subject, timepoint,
film date, note, clinical fields and when it was added. The merged study is treated as re-run for the screen: its editor
state goes, and for a base other than this library's its prediction snapshot and cached images go too, so the next time
you open it the new files are read.

If a bundle holds two entries for one film, only one of them is merged: an entry with a label record outranks one
without, then the later-saved record, then the first in the bundle (S18). The other is skipped as `already in the
library`.

A label record on this computer that exists but cannot be read at the moment (another program holds it open) is never
written over: the film is skipped as `annotation file damaged` until it can be read (P14, superseding S42's `already in
the library`). One that is missing counts as no record: the merge creates one when the bundle has a record.

## Flags

Since 2026-11-16 (spec `docs/superpowers/specs/2026-11-16-study-flags-design.md`, FL22 and section 4.7) a film carries
**flags**, short labels of your own (1 to 40 characters, at most 20 per film). They travel in two places: the study's
`flags` in `study.json` and, as a copy, `flags` in the label record. `manifest.json` and the schema id of the bundle
(`spinecontour.bundle/1`) are unchanged. A bundle entry's flags are its study's, or the label record's when the study has
none; both are cleaned by the same rules the app applies when you type one.

On import the flags are **merged, never replaced**, when `Flags` is ticked (the default), for every film the bundle
matches, whatever happens to its levels: a flag change leaves a record's `saved_at` alone, so nothing else would carry
flags to a film both computers hold:

- **A film the import adds** takes the bundle's flags.
- **A film the library already holds** keeps its own flags, in their order, and gains the bundle's new ones after them.
  A match is by case-insensitive text, and the local spelling wins. No local flag is ever removed. This holds whether the
  import merges the film or would otherwise skip it as `already in the library`.
- **Not merged:** an entry skipped for any reason other than `already in the library` (`malformed`, `being edited`,
  `annotation file damaged` and the rest). Where several entries match one film, the entry S18 picks is the one whose
  flags are used.
- **The library's spelling** (2026-11-16, the final review, ruling 18): a bundle's flag that matches one already in use
  in the library, ignoring case, comes in under the library's spelling, for a film the import adds as for one it merges
  or flags, so one flag never ends up with two spellings. A flag the library does not use yet keeps the bundle's
  spelling, and a film's own spelling of a flag it already holds is kept.
- A film that only gained flags counts as *flags only* in the prompt and *flagged* in the toast; a bundle whose only
  effect is flags is still offered.
- Afterwards each film the import touched has its label record's `flags` set to match its study. Nothing else in that
  record changes, and its `saved_at` is not touched. A film with no label record gets none. If a record cannot be
  rewritten the toast says so (above); the study's flags stand, because the library is the truth and the record the copy.

While an import is reading or placing, and while an export is writing, a flag edit anywhere is refused with `Wait for the
import to finish.` or `Wait for the export to finish.` (the Find list's Flag button is disabled with that title). The
other way round (2026-11-16, the final review): an export or an import started while a bulk flag change is still writing
its label records waits for those writes to end before it copies, reads or replaces any record, so an export started
straight after flagging many films carries the new flags in every record.

An older Spine Contour (before this change) ignores `flags` on import and drops them from a library the next time it
saves.

## Importing the same bundle twice

Adds nothing and merges nothing, with one exception (HW15). The second import matches every film by its content, finds
that merging it again would change nothing (its levels, visibility, comment, mark, review reason and flags are already
the merge's, and its stored result is already the bundle's when that was the base), and ends with `Nothing to import:
already in the library: …` and no prompt, whether or not `Model results from the bundle` was ticked the first time.
Every import starts with the default boxes, so a box left unticked the first time brings its part in now: the second
import shows a prompt (for example `1 to merge.` or `1 flags only.`) rather than `Nothing to import`. The same holds for
a bundle exported from the library you are importing into. The exception is a study that came with no film, no model result, no
image scale and no label record (an unsegmented film whose file had moved when the bundle was written): nothing in the
bundle identifies it, and a file name alone never matches (B4), so it is added again each time the bundle is imported.
To bring a later edit across, export again from the computer where you made it; the merge above brings its hand levels
and decides its comment and mark.

A hand level on either side always wins. So if you undo a hand edit after an import (REVERT, or showing a hidden level
again) and later import the same or an older bundle, the bundle's edit comes back: the annotation file does not record
that a level was deliberately returned to the model.

## Limits

These are known and left as they are (P20, and the reviews of plan 2026-12-12 Task 10):

- **A film left `not merged` keeps the bundle's image scale reference when the merge placed one.** The scale reference
  is placed with the stored result, before the annotation file is written, and only stored results are put back. A
  film reaches this when its annotation file could not be written, when the last check names it `changed during the
  import`, or when the import stopped part-way (as a stopped update did before the merge, S38). The film's next run,
  or the next import, uses that reference.
- **An import cut off between placing its files and its state change** (the app killed, the computer switched off;
  closing the window is refused while it runs) leaves each film whose bundle result was placed reading FILM UNAVAILABLE,
  because its stored result is no longer its own, until the bundle is imported again. The re-import repairs it: a
  stored result that is not the study's own is never merged over, so the bundle's result is taken as the base.
- **A film named `its own stored result could not be put back`** reads FILM UNAVAILABLE until the bundle is imported
  again (the re-import takes the bundle's result as base, for the same reason) or the film is re-run.
- **A film whose annotation file was written but whose study was then left as it was** keeps the rewritten annotation
  file. That happens when the last check names it `changed during the import`, or when the import stops part-way
  before its one state change: only stored results are put back. Importing the bundle again repairs it. The refusals
  that hold while an import runs (above) make this nearly unreachable.

## A study that arrives without its film

If the film was not found when the bundle was written, or has since been taken out of the bundle folder, the study is
added with no film location and the toast names it under `without film`. A segmented study still opens on its stored
image and shows its measurements, but cannot be re-run or windowed until a film is chosen for it (Run segmentation asks
for its new location). A study placed by hand has no stored image and shows `The source film could not be found.`

A study that arrives with nothing but its record (no film, no result, no scale, no label record) cannot be recognised on
a later import and is added again if the bundle is imported twice; Delete removes the extra copy.

## What does not travel

View state: window / level, zoom and where you dragged the level plates. The library never saved them.

## Verification

`tools/smoke/smoke-bundle.mjs` (phases `a`, `b` and `c`, on two scratch profiles; see `tools/smoke/README.md`) exports
two synthetic films from one profile, imports them into a second, imports them again, edits a comment on the second,
exports from it and imports into the first (a merge since 2026-12-12), by DOM, store and file reads. `smoke-bundle.mjs`
also covers flags (2026-11-16): the exported `study.json` and record carry them, an import merges them, names the film
as flagged, leaves `saved_at` byte-identical, and the lock is seen in flight. Since 2026-12-12 its phase `d`, on its own
profile, covers the merge itself (a conflict settled each way, the same bundle twice, a reviewed-only bundle film back
in To Review, a bundle-base film whose record is not written getting its own stored result back, a failed local film
taking the bundle's result, a film with no base, the prompt's boxes and progress, the window refusing to close), and
phase `e` the Analysis screen's refusals while an import runs. The pure planner has unit tests in `test/bundle.test.js`
and `test/hand-merge.test.js`, the confirm's passes in `test/import-merge.test.js`, the main-process module in
`test/bundle-io.test.js`, and the channels in `test/api.test.js` and `test/api-persistence.test.js`. The human gate
(plan 2026-12-12 Task 12) is the owner's, on a copy of the real library.
