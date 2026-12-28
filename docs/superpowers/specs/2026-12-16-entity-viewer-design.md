# Entity Viewer

**Status:** Built on 2026-12-23. Approved by Paul on 2026-12-17. Plan: `../plans/2026-12-17-entity-viewer.md`
**Date:** 2026-12-16
**Target:** cyoda-go 0.9.0 and later, checked against 0.9.1

Each decision is marked **[Paul]** (stated or confirmed by Paul) or **[call]** (the author's, open to
change). Facts about cyoda-go come from `cyoda help`, its OpenAPI document and calls to a local 0.9.1.

The clickable mockup is `2026-12-16-entity-viewer-mockup.html` next to this file. Paul approved it
**[Paul]**; its data is made up and its code is throwaway. It shows layout, wording and behaviour. Where it
and this document differ, this document wins.

## 1. Why

People open an entity to understand it: what it holds, how it is built, what changed and when. Sometimes
they correct it. Today's page shows the JSON in a text editor and spreads the rest over four tabs. It gives
no help with deep structures, does not show what the model allows, cannot say when a value changed, and can
damage data: numbers with many digits are rounded on save, and another person's change is overwritten
without notice.

## 2. What it has to do

All **[Paul]**:

- show an entity's data, structure and values, comfortably even when deep and complex
- navigate it, and search for fields and values
- copy the JSON or any part of it
- show the whole model on request, with unset fields visible as unset
- show the types a field **may have**, all of them when there are several. Not which one the present value
  happens to match
- select fields and find entities with the same values
- show the past values of a selected field
- open any earlier version
- show the entity's timeline: horizontal while the versions fit, vertical when there are many
- correct the entity's data and fire its transitions

## 3. What it does not do

- **Edit workflows or models.** They are configuration and decide how the business logic runs. Correcting
  an entity is something else, and stays. **[Paul]** The one way a correction can touch a model is
  described in section 9.
- **Add or remove list elements in the tree.** That is done in the JSON. **[Paul]**
- **Create or delete entities.** Nothing in the dashboard does today. **[call]**
- **Search numbers as text.** Numbers are sent as JSON numbers; cyoda-go 0.10.0 will insist on it. **[Paul]**
- **A designed phone layout.** It must not break on a phone; it is made for a desk. **[call]**

## 4. What would make it a failure

- It states something untrue: a change that is not listed, a version shown as unchanged that was not
  checked, a type the model does not have.
- It saves something the person did not see in the review.
- It changes a model without the person having agreed to that.
- It becomes slow or unreadable with exactly the deep or long entities it is made for.

## 5. Where it lives

- The viewer takes over `/instances/:instanceId`, with the present query parameters. The tabs Details,
  Audit and Data Lineage go away. **[call]** Replaced on 2026-12-26: the page is under the entity's model, at
  `/models/:name/:version/entities/:entityId`; see section 6 of the [model-first design](./2026-12-26-model-first-design.md#6-addresses).
- **Workflow** becomes a button at the top, leading to what the Workflow tab shows today. **[call]** Replaced on
  2026-12-26 by the switch Data / Workflow on the page itself: see section 11 of the
  [model-first design](./2026-12-26-model-first-design.md#11-the-workflow-view).
- What the Audit tab offered stays: versions and who made them are the timeline; the state machine audit
  opens from **Workflow events** next to the shown version, in the present dialog, with a switch from this
  version to the whole entity. cyoda-go discards the events of most failed attempts, so the dialog must not
  promise a list of failures. **[call]** Replaced on 2026-12-26: the audit is in the Workflow view, next to the
  diagram, and the dialog is gone.
- **Compare** replaces the side-by-side editor of Data Lineage. **[call]**
- The code goes to its own folder under `apps/saas-app/src/features/`. Features do not import each other;
  what Instances (now the list of entities) and the viewer share moves to `api/` or `components/`.

## 6. The screen

From top to bottom: header, notice (only when needed), timeline, then the main area with the data on the
left and the side panel on the right, and at the bottom the search tray once a field is ticked.

**Header.** Model and version, entity id with copy, the state of the shown version. On the right
Transitions, Edit. While editing: Cancel and Review changes.

**Notice.** On an earlier version: which one, and a way back to the latest. On a deleted entity: that it was
deleted, when and by whom. Edit and Transitions work on the latest version only and are off in both cases.

**Toolbar.** Search; Show unset fields, Compare, Expand all; on the right Copy JSON and Tree | JSON. A second
line appears only while comparing, editing or searching, and holds the counts, the arrows to step through
them, Only changes and Only matches. In the JSON view the buttons that act on the tree are not shown.

### 6.1 Tree

Three columns: name, value, types.

- **Values** look as cyoda-go sent them; see section 10 for numbers. A closed object or list shows a short
  preview.
- **`null`** is shown as `null`. **Not set** is shown as "not set", and only with Show unset fields on, which
  adds every field the model has and the entity lacks. A list without elements shows its element structure
  once, as "each element". A type of `NULL` in the model means the model has only ever seen `null` there: the
  side panel says so.
- **Types** come from the model export: every declared type, joined with `|`, for lists `ARRAY of …`. A field
  the model does not know says "not in the model".
- **Order** is alphabetical. cyoda-go returns both the data and the model that way; the order in which the data
  was written is lost. (The mockup shows a hand-made order.) List elements keep theirs.
- **Deep data.** The indent shrinks past six levels, the name column widens with the depth on show, and it can
  be dragged. When scrolled, one line at the top names the parents of the first visible row; each part leads
  to it.
- **Open alone** shows one object or list by itself, with a path back.
- **Row actions** on hover: Copy, Path, Open alone. All of them are in the side panel too.

### 6.2 JSON view

The shown version (or the part opened alone) as formatted JSON with line numbers. Search highlights and
steps through it.

### 6.3 Side panel

With nothing selected, the entity as a whole: how many values are set, how many more the model has, unique
keys, keyboard shortcuts. With a field selected: path, full value, copy actions, types, unique key
membership, history, and for a field inside a list the same field in every element (five, then all on
request). The panel can be hidden; the data then has the whole width, and the toolbar has the button that
brings the panel back.

### 6.4 Search in the entity

Matches field names and values. Text containing `.` or `[`, or starting with `$`, also matches paths, with or
without list positions, so a copied path finds its field. Matches in unset fields are counted and offered,
and so are matches outside a part that is open alone. Search opens what it needs to, but a person's "Collapse
all" afterwards wins.

### 6.5 Timeline

Its button **Workflow events** was replaced on 2026-12-26 by the audit in the Workflow view, which follows the version
chosen here: see section 11 of the [model-first design](./2026-12-26-model-first-design.md#11-the-workflow-view).

- One entry per version: number, transition, state, time and person, and its transaction. A deletion is a
  last entry that cannot be opened. It has no transaction.
- The transition is the one the save named, then those that ran by themselves after it. A save that named
  none reads `loopback`, as cyoda-go calls it. When it ran automatic transitions, it reads `loopback, then`
  and their names.
- cyoda-go says what a save used in the version's `meta.transitionForLatestSave`. Where that version is
  loaded, the latest at least, the reading takes it. Elsewhere it is inferred from the entity's workflow:
  none of the transitions is `manual` there. The inference misnames a save that named an automatic
  transition. Without the workflow, or with a transition it does not hold, the names stand alone.
- A processor with the mode `COMMIT_BEFORE_DISPATCH` saves the entity in the middle of a run. The versions after it read
  `<transition>, continued`, then what followed: see section 11.3 of the
  [model-first design](./2026-12-26-model-first-design.md#113-runs-and-versions-are-not-always-one-to-one).
- A creation reads Created, or the automatic transitions it ran. A scheduled firing reads its transition,
  then those that followed.
- Time and person share one line. When someone else made the change on the person's behalf, the tooltip
  names who.
- The line shows the transaction's first 8 characters, the list the whole id. A button beside it copies the
  whole id; on the line, hover or focus shows it. A copy opens nothing and keeps the focus.
- **Horizontal** while every version fits at about 104 px each, otherwise a **vertical** list grouped by day
  with a filter by person, transition, state or date. Line | List switches by hand; the choice holds until
  the page is left.
- The list has the columns #, Transition, State, When, By and Transaction. Where they do not fit in one line,
  the transaction goes on a second line.
- With a field selected, each version is marked: changed the field, did not, or **not compared yet**. The last
  must never look like "did not". A legend explains the marks.
- Times are in the browser's time zone, which is named; UTC is in the tooltip. The year appears when it is not
  this year.

### 6.6 Compare

Compares the shown version with the one before, or with any other, chosen from a list with number
and time. The tree marks rows as changed, only in this version, or only in the other, and
names the version: "version 5: 240". Never "was", since the other version may be the newer one. It shows the
number of changes and steps through them; a closed parent shows how many are inside. A version is never
compared with itself.

List elements are matched by content before they are compared, so an inserted element is one addition and
not a change to every element after it. The same comparison serves the review before saving.

### 6.7 Field history

The versions in which the selected field changed, newest first, with value, time, person and transition. For
an object or list: the versions that changed something inside. A click opens that version.

It follows the **path**. If an element is inserted at the front of `legs`, `legs[0]` is from then on another
leg. The panel says so for fields inside a list. **[call]**

## 7. Finding entities with the same values

- Tick leaf fields, in any version. The tray shows each as a condition, the number of matching entities, and
  adds the state on request. A value taken from another version than the one shown says so.
- A field inside a list matches **in any element** by default; "at this position" is the alternative. With two
  such conditions on one list the tray says that they may be met by different elements, which cyoda-go cannot
  prevent.
- A `null` value becomes "is null or not set": cyoda-go does not tell the two apart in a search.
- Objects and lists cannot be ticked, and neither can fields whose name cyoda-go does not accept in a search
  path.
- The count uses `POST /entity/stats/{name}/{version}/query`. If it fails or takes long, the tray says so and
  the search can still be opened.
- **Show them** opens Instances with these conditions as removable chips and the ticked fields as columns.
- Instances gets the results of every search with conditions through the asynchronous search, page by page.
  That also ends the present refusal of advanced searches with more than 1,000 matches. The page cancels a
  search that is left, says when a result has expired and offers to run it again. cyoda-go reports no progress, only that it is
  running, so the page shows that and the time taken. The plain list without conditions stays as it is today.
  **[call]**

## 8. Editing

Only on the latest version.

- Values are edited in the tree. A field with several types gets a list to choose which to save, including
  the switch between a value and an object or list where the model allows both.
- A value that does not match the chosen type is marked in its row with the reason, is not taken over, and
  blocks the review until corrected or undone.
- **Set to null** and **Remove field** are actions of their own. Emptying a number does neither. Set to null is
  offered on simple values only: an object or list takes `null` only if the model has seen one there, and
  the export does not say so.
- A changed row shows the old value and Undo.
- The JSON view becomes an editor for anything larger, list elements included. A syntax error, or a name used
  twice in one object, is reported with its line and stays until corrected. Going back to the tree keeps the
  changes; invalid JSON has to be corrected first.
- **Cancel** asks first if there is anything to lose. So does leaving the page in any way.

**Review.** Built by comparing the loaded version with exactly what will be sent. It lists every addition,
removal and change with both values in full, warns when a unique key changes, and lets the person choose:
keep the state, or fire one of the manual transitions. "Keep the state" is cyoda-go's save without a
transition, after which automated transitions may still run; the wording must not promise otherwise.

**Saving** sends `If-Match` with the transaction id of the loaded version. `412 ENTITY_MODIFIED` and
`409 CONFLICT` both mean that somebody else saved, before or during this save. The person keeps their changes,
is told who saved and when, and can load the new version and review their changes against it. Changes to the
same path are pointed out; neither side is applied silently. The viewer looks at the versions before it says
that nothing was saved: with a processor that commits before it is called (`COMMIT_BEFORE_DISPATCH`), part of
the save can stay although the answer is 412.

**Transitions** without an edit send the loaded data unchanged, also with `If-Match`, after a confirmation
naming both states ("Fire Cancel" / "Keep as BOOKED").

**Which transitions are offered. [call]** A model can have several workflows, and cyoda-go chooses one on every
call by the data it is sent. Today's page takes the first active one and can offer the wrong transitions. The
viewer asks `GET /entity/{id}/transitions` for the names, and the workflow export for what they lead to. It
leaves out those that are automatic, and names no target state if the workflows disagree on it. An edit can
move the entity to another workflow, so that a transition offered before no longer exists; cyoda-go then
refuses, and the review says so and keeps the changes. cyoda-go issue #763 asks for an answer that names the
workflow and the target states. The viewer does not wait for it.

**After saving** the viewer shows the new version, compared with the one before, since a processor may have
changed more than the person did.

## 9. When the data does not fit the model

cyoda-go may react to such a save in two ways. Depending on the model's `changeLevel` it refuses, or it
**extends the model** for every entity of it. For example, saving `"garbage"` in a date field can make that
field accept any text from then on. Three facts shape this section, all checked on 0.9.1:

- No call returns a model's `changeLevel`, so the viewer cannot know which of the two will happen.
- `POST /model/validate/{name}/{version}` names every misfit with its path and changes nothing.
- The model is extended **before** the entity is saved. A save refused with `412`, or for an unknown
  transition, had still extended the model.

Such a save is allowed after a clear warning and a confirmation. **[Paul]** So:

1. The tree holds each field to its declared types. A misfit can therefore come only from the JSON editor, or
   from data that did not fit before. **[call]**
2. The review always sends the new data to validate. If it fits, the review says so.
3. If not, the review marks each misfit at its change and warns (validate answers with one text that lists them;
   what cannot be matched to a change is shown as cyoda-go wrote it): either cyoda-go refuses, or it changes the
   model for every entity of this model, and that change stays even if the save fails. Save is off until the
   person ticks "Save anyway, and let it change the model".
4. Directly before such a save the viewer checks that the loaded version is still the latest, and that the
   transition is still offered. If not, it does not send. This makes the third fact unlikely, not
   impossible. **[call]**
5. Afterwards the model is loaded again, whether the save worked or not, and the viewer says what changed in
   it.
6. If validate cannot be reached, Save stays off, with a way to try again. **[call]**

Data that already did not fit when loaded is listed apart from what the person changed.

## 10. Numbers

Every number is shown, copied, compared, searched and saved digit for digit as cyoda-go sent it:
`12345678901234567890` and `532.50` stay that. Today's page saves the first as `12345678901234567000`. The
workflow screens already have the means (`api/workflows/exactJson.ts`); it moves to a shared place. A browser
that cannot do this can view but not edit, and is told why. **[call]**

## 11. Data behind it

| Need | Call |
| --- | --- |
| Latest version | `GET /entity/{id}` |
| A version | `GET /entity/{id}?transactionId=` |
| Versions | `GET /entity/{id}/changes` |
| State and transition of each version | `GET /audit/entity/{id}`, state machine events |
| Who made each version, for whom, its transaction | `GET /entity/{id}/changes` (`user`, `executedBy`, `transactionId`) |
| Whether a save named its transition | `meta.transitionForLatestSave` of a loaded version, else `GET /model/{name}/{version}/workflow/export` (`manual`) |
| Types, unique keys | `GET /model/export/SIMPLE_VIEW/{name}/{version}` **new** |
| Check before saving | `POST /model/validate/{name}/{version}` **new** |
| Transitions | `GET /entity/{id}/transitions` **new**, `GET /model/{name}/{version}/workflow/export` |
| Save, transition | `PUT /entity/JSON/{id}`, `PUT /entity/JSON/{id}/{transition}` |
| Number of matches | `POST /entity/stats/{name}/{version}/query` |
| Results | `POST /search/async/{name}/{version}`, `GET /search/async/{id}`, `GET /search/async/{id}/status`, `PUT /search/async/{id}/cancel` **new** |

- The new calls go on the backend's allow-list with tests. Only `SIMPLE_VIEW` is let through; since the
  [Schema view](./2026-12-26-model-first-design.md#7-schema), `JSON_SCHEMA` too. None of them
  changes an entity or a model, so none counts as a write. Everything else stays shut.
- A version never changes once written, so it is loaded once and kept for the visit.
- cyoda-go has no history per field and no list of changed fields. The viewer loads versions and compares
  them: the newest 50, a few at a time, when a field is first selected or a comparison needs them, and the
  rest on request. If the entity is larger than 1 MB it asks before loading many. **[call]** (Measured
  locally: 500 versions of 111 KB each take about 3 seconds.)
- The audit is a help, not a source of truth. Without it a version shows its time and person, and no state
  until it is loaded.
- A deleted entity answers 404, but its versions can still be loaded. The viewer opens it at its last version.

**Address.** The shown version, the selected field, the comparison and the view are in the address, so that a
colleague can be sent a link and Back works. Entity values never are, since addresses end up in logs and
histories. Search conditions therefore travel within the tab only. **[call]** Added on 2026-12-26: the entity's model is in the
path, and an address that names no model or another one is corrected; see the
[model-first design](./2026-12-26-model-first-design.md#6-addresses).

## 12. When something is missing or fails

| Situation | What the person sees |
| --- | --- |
| Entity loading | The frame of the page at once, the tree as soon as the entity is there |
| Model not available | The tree without types; Show unset fields and Edit off, with the reason |
| Versions or audit not available | The data as usual; the timeline says what failed and offers to try again |
| A version fails to load | Its mark stays "not compared yet", with a way to try again |
| Entity not found, no access | One plain sentence and the way back to Instances |
| Save refused | cyoda-go's reason in the review, at the change it concerns when it names a path; nothing is lost |
| Connection lost while saving | That it is unknown whether it was saved, and a way to check; it never sends again by itself |
| Session ended while editing | The changes survive signing in again in the same tab |

## 13. Requirements the mockup does not show

- **Speed.** With 10,000 rows open, scrolling is smooth, and selecting, opening and typing in search respond
  within 100 ms. Only the visible rows are drawn. Comparing long lists must not freeze the page.
- **Keyboard.** Everything works without a mouse, with the shortcuts listed in the mockup's side panel. The
  tree is one Tab stop, with arrow keys inside. The timeline has two: the versions, with arrow keys inside,
  then the copy button of the version the arrows are on (the shown version until they move). Using a control
  never loses the focus.
  Tab goes from one edited field to the next.
- **Screen readers.** The tree follows the ARIA tree pattern and works when only part of it is drawn.
  Versions, marks and toggles expose their state; changed counts, errors and saves are announced.
- **Contrast.** WCAG 2.2 AA in light and dark, including field borders and placeholders.
- **Width.** Usable from 1100 px with the vertical timeline and the side panel open. Nothing scrolls sideways
  at 390 px; the types are then in the side panel only.

## 14. Technology

- Monaco is removed from the app. At about 1 MB compressed it serves three JSON views, all replaced here.
  CodeMirror with its JSON support is about 140 KB and does the JSON view and the editor. The workflow
  screen's JSON view moves to it if it uses Monaco too. **[call]**
- `@tanstack/react-virtual` (12 KB) draws the visible rows. **[call]**
- The tree is our own component: no library found combines types, unset fields, comparison and editing.
  **[call]**
- antd and the app's theme stay. No new visual style.

## 15. Testing

- Unit tests for what decides whether the viewer tells the truth: comparing (lists included), paths, reading
  the model export, checking a value against a type, building search conditions, exact numbers.
- Component tests for editing, review, the model warning, the conflict and section 12.
- The existing Playwright tests for the replaced tabs are rewritten for the viewer, and cover each point of
  section 2 and one path by keyboard alone.
- Against a real cyoda-go: a long number survives a save, a conflicting save overwrites nothing, a misfit
  warns and, at each `changeLevel`, ends as section 9 says, a deleted entity opens.

## 16. Order of work

1. **A small fix first, as its own pull request:** exact numbers and `If-Match` on the present page. It stops
   damage to data now and does not wait for the viewer. **[call]**
2. The viewer for reading: tree, types, search, timeline, versions, history, compare. Until step 3 it is the
   first tab of the present page, and the other tabs stay, so that nothing is missing meanwhile. **[call]**
3. Editing and transitions. The viewer becomes the page, and the old tabs go.
4. Finding entities, with the paged results in Instances.

`docs/feature-matrix.md` is updated with the screens and calls. The first commit also takes the pending
`.gitignore` line.

## 17. Left to the builder

Component structure, state handling, the comparison algorithm, exact spacing, icons, and the wording of
messages not quoted here.
