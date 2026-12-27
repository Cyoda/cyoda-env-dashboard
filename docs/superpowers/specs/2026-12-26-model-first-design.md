# Model First: navigation around the entity model

**Status:** Approved by Paul on 2026-12-26. Built in three parts: #51, #53, and the Schema view
**Date:** 2026-12-26
**Target:** cyoda-go 0.9.0 and later, checked against 0.9.1
**Builds on:** the workflow diagram of PR #50 (`@cyoda/workflow-react` 0.8.0) and the
[entity viewer](./2026-12-16-entity-viewer-design.md)

Each decision is marked **[Paul]** (stated or confirmed by Paul) or **[call]** (the author's, open to
change). Facts about cyoda-go come from `cyoda help` and from answers recorded from a local 0.9.1.

The pictures in [`2026-12-26-model-first/`](./2026-12-26-model-first/) are from a clickable mockup that Paul
approved for the entity page and its Workflow view **[Paul]**. It ran the real entity page and the real
editor in a sketched frame. Where a picture and this document differ, this document wins.

## 1. Why

The dashboard helps a developer or operator understand an entity model, its workflows and the data there is
for it: for debugging, analysis and investigation. It complements an observability tool such as Grafana.
**[Paul]**

People are normally interested in one model. Today the top level is Workflows and Instances, each with its own
model picker, so the model is chosen twice, and the model itself is not shown anywhere. An entity's workflow
is on a separate page, and what the state machine did is behind a link in the timeline that is easy to miss.

## 2. What it has to do

- The entity model is what one chooses first. Its schema, workflows and entities are equal ways in: none has
  to come before another. **[Paul]**
- Show what a model looks like: its fields, its Simple Schema and its JSON Schema. **[Paul]**
- Show a model's workflows in the Cyoda workflow editor, with the number of entities per state, and let people
  view, copy and download the workflow's JSON. **[Paul]**
- Open an entity by pasting its id. **[Paul]**
- Keep the entity page as it was built. **[Paul]**
- Show an entity's workflow within its page, next to the state machine audit. **[Paul]**

## 3. What it does not do

- **Edit workflows or models.** Import, activate, deactivate, copy and rename stay, checked as today. **[Paul]**
- **Import a model from JSON Schema.** cyoda-go does not support it yet (cyoda-go #639).
- **Change the search.** Today's Instances page moves into the Entities tab with its functions unchanged. **[call]**
- **Compare models or versions of a model.** **[call]**
- **Watch the system.** No live updates, charts or alerts; that is the observability tool's. **[call]**
- **A designed phone layout.** It must work at 390 px without scrolling sideways; it is made for a desk. **[call]**

## 4. What would make it a failure

- Something the entity page does today is gone or harder to reach.
- An old link or bookmark no longer leads to its page.
- The audit states something that did not happen: a wrong order, a wrong state, or completeness it cannot know.
- Someone has to choose the model again when moving between its schema, workflows and entities.

## 5. The frame

One bar at the top replaces the left menu, so that the page has the full width. From left to right:
**[Paul]** for the picker, the tabs and the id box; the rest **[call]**

1. **Logo**, a link to the start page.
2. **Model picker**: a button with the model's name and version. It opens a list with a filter. Each name is
   one row with its versions, newest first; "All models" leads to the start page. The filter finds a part of the
   name, in upper or lower case. The keyboard works as in a listbox.
3. **Tabs**: Schema, Workflows, Entities. They are links, and show only when a model is chosen.
4. **Id box**, "Paste an entity ID". See 5.2.
5. **Environment name.**
6. **The person**, a menu with the theme, the app's version and Log out. Log out keeps its question about
   unsaved work and its choice to clear local data.

Choosing another model keeps the tab: from Schema to Schema, from any workflow to the new model's Workflows, from
an entity or a search to the new model's Entities, without the search. **[call]**

Below 768 px the bar takes two rows: logo, picker and person first; tabs and id box second. There is no
menu button any more. **[call]**

The states of `AppLayout` before a session is known, without one, and when it cannot be confirmed stay as they are.

### 5.1 Start page

`/models` lists the models of the environment: name, versions, number of entities, and links to Schema,
Workflows and Entities. **[Paul]** for the page, from the mockup. It has the picker's filter and sorts by name.

The numbers come from one call, `GET /entity/stats`, which answers for all models. If it fails, the list shows
without numbers and says so. A model it leaves out has 0. **[call]**

With no models it says that the environment has none. After signing in, a person without a return address comes
here. **[call]**

### 5.2 Opening an entity by its id

The box takes an id with blanks around it. Something that is not a UUID is not sent: the box says "That is not an
entity ID" and keeps the text. Otherwise it goes to `/entities/<id>`, which finds the model (section 6). **[call]**

### 5.3 A model that is not there

An address with a model or version the environment does not have says so under the bar and links to the start
page. If the list of models cannot be loaded, the page still tries to show its content. **[call]**

## 6. Addresses

| Address | Page |
| --- | --- |
| `/models` | Start page |
| `/models/:name/:version/schema` | Schema |
| `/models/:name/:version/workflows` | The model's workflows |
| `/models/:name/:version/workflows/:workflow` | One workflow |
| `/models/:name/:version/entities` | Search and list |
| `/models/:name/:version/entities/:id` | One entity |
| `/entities/:id` | Finds the entity's model and goes on to the address above |

`/models/:name/:version` leads to its Entities. **[call]**

Every old address keeps working and is replaced, not added, in the history. **[call]**

| Old | New |
| --- | --- |
| `/`, and anything unknown | `/models` |
| `/workflows?entityName=&modelVersion=` | that model's workflows; without a model, `/models` |
| `/workflow/:name/:version/:workflow` | that workflow |
| `/workflow/:name/:version/new` | a workflow named `new` if the model has one, otherwise the model's workflows, as today |
| `/instances?entityName=&modelVersion=` | that model's entities, with `page`; without a model, `/models` |
| `/instances/:id` | `/entities/:id` |
| `/instances/:id/workflow` | `/entities/:id?show=workflow` |

Rules:

- A redirect keeps all other query parameters and the history state. Searches travel in the history state
  (`writeFindRequest`), and so do the ticked values and the way back to a search.
- Names are encoded in addresses. A model or workflow may be named anything the backend lets through.
- The entity decides its model (`meta.modelKey`). If the address names another, the address is corrected in place
  and the page does not load twice.
- An entity that does not exist, or cannot be loaded, stays at `/entities/:id` and shows today's message. A
  deleted entity opens at its last version, under its model.
- Values of entities never go into an address, as today.

## 7. Schema

Three views, chosen by a switch and kept in the address as `view=fields` (the default), `simple` or `json`:
**[Paul]** for the views

- **Fields**: a tree of the model's fields with all types each may have, from the same reading of
  `SIMPLE_VIEW` that the entity page uses. It opens and closes, has a filter by name or path, and marks the
  fields of unique keys. It says when the model is not locked, as it may then still change.
- **Simple Schema**: what cyoda-go exports as `SIMPLE_VIEW`.
- **JSON Schema**: what cyoda-go exports as `JSON_SCHEMA`.

Both exports are shown indented but otherwise as sent, every digit kept, with Copy and Download. Download saves
`<name>.<version>.simple.json` or `<name>.<version>.schema.json`. **[call]**

A field with simple types offers **Search by this**. It goes to Entities and opens Advanced with a condition for that
field, for the person to fill in the value; nothing runs until they press Search. **[call]**

An export that fails is said in its own view, with Try again; the other views keep working. If cyoda-go's answer
cannot be read as fields, Fields says so and Simple Schema still shows it.

## 8. Workflows

![One workflow](./2026-12-26-model-first/workflow.png)

- **The list** is today's table with its actions and Import, without the model picker. The import dialog keeps its
  own choice of model, starting with the present one.
- **One workflow** is the page of PR #50. It gets a way to change to the model's other workflows without going back
  to the list, and **Copy** next to Export for the JSON. **[Paul]** for copying
- The number on each state, the sentence that the numbers count all entities of the model whichever workflow they
  are in, and the link from a state to its entities stay. The link leads to the Entities tab.

## 9. Entities

Today's Instances page without its model picker, called Entities. The columns, sorting, search by id,
conditions, Advanced and background searches stay as they are. Rows link to the new addresses.

The dashboard says "entity" and "entities" everywhere; "instance" goes from its texts. **[call]**

## 10. The entity page

![The entity page in the new frame](./2026-12-26-model-first/entity-data.png)

Everything of the [entity viewer](./2026-12-16-entity-viewer-design.md) stays: tree, JSON, side panel, search in the
entity, timeline, earlier versions, compare, field history, editing with its review, transitions, search tray and
keys. **[Paul]** What changes:

- The id is the page's heading. The model's name goes, as the bar shows it. "Back to Instances" becomes "Back to
  entities".
- A switch **Data | Workflow** sits below the timeline and above the toolbar. **[Paul]** The header, the notices and
  the timeline stay in place for both.
- The button Workflow, the link Workflow events, its window and the separate workflow page go. The switch replaces
  them.

The choice is in the address as `show=workflow`; Data has no parameter. `v` names the version for both. The other
parameters of Data (`view`, `field`, `with`, `alone`) stay while Workflow shows, so that going back finds everything as it
was. Ticked values stay too; the tray shows in Data only. The keys of the tree do nothing in Workflow; `[` and `]` change
the version in both. **[call]**

While editing, Workflow is off and gives the reason, as Compare does. **[call]**

## 11. The Workflow view

![The Workflow view of an entity](./2026-12-26-model-first/entity-workflow.png)

The diagram is on the left and the **State machine audit** on the right, 400 px wide. Below 1100 px the audit comes
under the diagram. Both follow the version chosen in the timeline. **[Paul]** for the layout, the widths **[call]**

The audit can be hidden. The diagram then has the whole width and shows the version chosen in the timeline, whatever was
chosen in the audit; **Show audit** next to Data / Workflow brings it back as it was. **[Paul]**

### 11.1 The diagram

- The workflow editor in its `inspect` mode, as in PR #50: nothing in the workflow can be changed.
- It draws the workflow that the events of the chosen version name. Without such events, it is found as today's
  workflow page finds it, with the same notices when it is a guess.
- cyoda-go keeps no earlier definitions, so this is the workflow **as it is now**. The view says so when the audit names a
  state or transition that the workflow no longer has. **[call]**
- If the model has no workflow of that name any more, which a rename also causes, there is no diagram. It says
  "The workflow `<name>` is no longer in this model. It may have been renamed or replaced." and links to the model's
  workflows. It does not draw another one as a guess. The audit works as always. **[call]**
- **The path.** For one version, the state it started from is labelled `start`, and each state reached is numbered
  in order: 1, 2, 3. A state reached more than once has all its numbers, up to three and then `…`. Each label has a
  description for screen readers, such as "Reached by transition 2 of this version". A version that made no
  transition has no labels.
- **The mark** is on the state the version left the entity in: `meta.state` of that version, and only if that is not
  loaded, what its events say. When a step is chosen in the audit, it moves to that
  step's state, and its description says which of the two it is.
- A click on a state or transition opens the editor's own details. It does not change the audit.

### 11.2 The audit

- **Scope:** "This version" (the default) or "All versions". With all versions, each has its own heading, oldest
  first, and its number is a link that chooses it in the timeline. The diagram then has the mark but no path.
- **Heading of a version:** number, time to the second, person, and transaction (8 characters, the whole id in
  the tooltip and to copy). The time is not repeated for each step, since the events of a run usually share it. A step
  whose time differs from the version's shows its own. **[call]**
- **Steps** are listed oldest first. Each says what happened, in words, and why where cyoda-go says it. Transitions
  that were made stand out. A severity other than INFO is shown as a tag.
- **Choosing a step** opens it and marks its state: for a made transition the state it led to, otherwise the event's
  own `state`. A step without a state leaves the mark where it was. The open step shows the event's data as JSON, every
  digit kept, with Copy, and its event type and actor. Choosing it again closes it. One step is open at a time.
- **Severity** filters the steps: All, DEBUG, INFO, WARN or ERROR. It does not change the path in the diagram.
- **At the bottom**, always: "cyoda-go does not keep the events of most failed attempts." **[Paul]** for the audit
  with its data and reasons

The words, from the event's `data` and never from its `details` text, which is not a contract:

| Event | Step | Second line |
| --- | --- | --- |
| `STATE_MACHINE_START` | Started | `From <state>`, if there is one |
| `WORKFLOW_FOUND` | Workflow `<name>` chosen | |
| `WORKFLOW_SKIP` | Workflow `<name>` passed over | `reason` |
| `TRANSITION_MAKE` | `<transition>`: `<state>` → `<newState>` | |
| `TRANSITION_NOT_MATCH_CRITERION` | `<transition>` did not run | `reason` |
| `TRANSITION_NOT_FOUND` | `<transition>` could not be made | `details` |
| `TRANSITION_ABORTED` | `<transition>` stopped, or "The save stopped" | The entity had changed since it was read |
| `PAUSE_FOR_PROCESSING` | Processors to run: `<names>` | `<transition>` |
| `STATE_PROCESS_RESULT` | Processor `<name>` finished, or failed | `failReason`; `executionMode` |
| `STATE_MACHINE_FINISH` | Stopped in `<state>` | `stopReason.description` |
| `SCHEDULED_TRANSITION_ARM` | `<transition>` scheduled | `scheduledTime`, in the browser's time zone |
| `SCHEDULED_TRANSITION_FIRE` | `<transition>` fired by its schedule | `From <sourceState>` |
| `SCHEDULED_TRANSITION_EXPIRE`, `_CANCEL`, `_FAIL` | `<transition>` expired, was cancelled, failed | `reason` or `details` |
| any other | `details`, or the type | |

The set of types grows. An unknown type, or data that lacks a named field, uses the last row and never breaks the list.

### 11.3 Runs and versions are not always one to one

Usually one transaction is one run of the state machine and one version. Two cases differ, and both are shown
**[call]**:

**Events without a version.** A scheduled transition that is refused by its criterion leaves the entity as it is, but
records events under a transaction of its own, so there is no version for them. A recorded example from 0.9.1 has
`WORKFLOW_FOUND` and `TRANSITION_NOT_MATCH_CRITERION`. One that expired, failed or was cancelled as it came due may do the same.

- "All versions" shows such a transaction in its place by time, under the heading "No new version", with time,
  person and transaction, and without a link to the timeline. Choosing one of its steps marks the step's state.
- "This version" says below its steps when such events followed it before the next version, for example "1 later event
  without a new version", which switches to "All versions" and brings them into view.
- Events of a transaction whose version is a deletion belong to that version, not here.

**One run, several versions.** A processor with the mode `COMMIT_BEFORE_DISPATCH` saves the entity in the middle of
a run and finishes in another transaction. Recorded on 2026-12-26 from cyoda-go 0.9.1 with a compute node, for five
workflows, each with `startNewTxOnDispatch` false and true, which made no difference
(`apps/saas-app/src/features/entity/lib/splitRun.fixture.json`):

- Each such processor that succeeds adds one version. One that fails adds none.
- The first transaction holds the start, the processor's result, the transition it belongs to, and the finish of the
  whole run. A later transaction holds the transitions made after its processor, or no events at all. It never has a
  start of its own.
- `meta.state` of the first version is the state **before** the processor's transition, although its events already name
  the last state of the run.

An earlier text of this section, from `cyoda help`, had all events under one transaction id. So:

- A version belongs to the run before it when that run has more successful results of this mode
  (`STATE_PROCESS_RESULT`) than versions after its first, and the version's own events have neither a start nor a scheduled
  firing. Otherwise it is a run of its own; without events, it says so. A `PAUSE_FOR_PROCESSING` without a result is a run
  that has not gone on, so no version follows from it.
- Every version of the run shows the whole run, the events of all its transactions by time, with the note "This run saved
  the entity more than once: versions 3 and 4." With "All versions" the run shows once, under a heading with all its versions.
- The path is the whole run's. The mark is each version's own state, so version 3 is marked where it was, even though the
  path goes on.
- The timeline shows each version in the state it was saved in, which the processor's result names, and says what it
  continues: `go`, then `go, continued`, then `go, continued: next, last` with the transitions that followed. After a save
  that named no transition it is `loopback, continued`. **[Paul]**, on 2026-12-26: the labels first stayed as they were,
  and showed the last state of the whole run on its first version.

### 11.4 What the order can say

cyoda-go sorts events by time and, at the same instant, by event id. It says that this order is fixed but **not
promised to be the order they were recorded in**. In every run looked at, it was. So:

- The steps are the answer in reverse, as the timeline reads it today.
- The path is numbered only if it is a chain: each made transition starts in the state the one before led to. If it
  is not, the diagram has no path and the audit says "cyoda-go does not give the order of these steps for certain."
- A transaction may hold several runs, when a compute node's callback saves the same entity. They are one list, and the
  same rule applies.
- A scheduled firing has no start and no finish event. That is not shown as something missing.

**[call]**

### 11.5 Loading, and what is missing

- "This version" asks for that transaction's events (`eventType=StateMachine`, `transactionId`), page by page until there
  are no more. A long history therefore cannot hide them. For a run that several versions share, it asks for each of its
  transactions.
- "All versions" uses the events the page has loaded for the timeline, at most 10,000. If there are more, it says that
  older events are not shown.
- When the entity's older events are not loaded, or none are, a version may belong to a run that nothing shows it belongs to
  (11.3). "This version" then says "This version may be part of a longer run, whose other events are not loaded."
- No events: "cyoda-go has no events for this version." The diagram still shows the state.
- The events cannot be loaded: a message with Try again in the audit; the diagram works on its own, and the other
  way round.
- A deleted entity shows its last version, and its audit. The mark then says "The last state of the deleted entity".
- An entity whose model has no workflow says so instead of the diagram; the audit still shows.

## 12. Firing a transition

The question before firing says today "The state goes from APPROVED to SHIPPED", which is wrong when an automated
transition then leaves SHIPPED. It becomes: **[call]**, from Paul's remark on the mockup

> `ship` leads from APPROVED to SHIPPED. Automated transitions may then take the entity further.

The second sentence shows only if SHIPPED has a transition that is neither manual nor disabled nor scheduled. The rest of the
question stays. Nothing lists "where the entity can go": the diagram shows it. **[Paul]**

## 13. The backend

Two calls join the allow-list in `apps/backend/internal/cyoda/routes.go`, both reading only:

| Call | For |
| --- | --- |
| `GET /model/export/JSON_SCHEMA/{name}/{version}` | The JSON Schema view. The rest of the model exports stay refused |
| `GET /entity/stats` | The numbers on the start page |

Both are in the tests of refused calls today (`JSON_SCHEMA` in `routes_test.go` and `api_test.go`, `GET /entity/stats` in
`routes_test.go`); they move to the allowed ones. All other calls are allowed already. The backend serves the web page for the new addresses as for the old.

## 14. Requirements the mockup does not show

- Every function works with the keyboard, with a visible focus. The steps are buttons that say whether they are open. The
  switch and the scope are radio groups or tabs with names.
- Moving between tabs puts the focus on the page's heading, and sets the title of the browser tab: for example "Order 1 ·
  Workflows".
- WCAG 2.1 AA in both themes. The mark and the path do not rely on colour alone.
- At 1440×900 the diagram and the audit are usable without scrolling the page. At 390 px nothing scrolls sideways.
- Unsaved edits are protected as today, also from the picker, the tabs, the id box and Log out.
- The editor stays in a chunk of its own, loaded with the first diagram.

## 15. Testing

- Unit tests: the words for each event type, with unknown types and missing fields; the path, with a loop, a
  broken chain, no transition and a scheduled firing; events without a version; a run with several versions; every redirect, with parameters and history state; the picker;
  the Schema views and their failures.
- The entity page's present tests go on passing. Those of the parts that go are replaced by tests of the
  Workflow view.
- Browser tests against the demo, with a workflow that has an automated transition after a manual one and
  a criterion that refuses: the path and the refusal show; a refused scheduled transition shows under "No new version"; choosing a step moves the mark; an old address of each kind
  leads to its page; a pasted id opens its entity; the JSON Schema shows; from a state to its entities; axe on every page
  in both themes.
- Look at every page in a real window at 1440×900 and 390 px before handing it over.

## 16. Order of work

Three pull requests, each usable by itself: **[call]**

1. **The Workflow view of the entity** (sections 11 and 12), in the present frame, at `/instances/:id?show=workflow`. It
   brings back what is missed most and does not depend on the rest. `/instances/:id/workflow` leads there.
2. **The frame, the addresses, the start page**, and Workflows and Entities within it (sections 5, 6, 8, 9, 10).
3. **Schema** (section 7).

Until 3 is built, the bar has no Schema tab. Each updates `docs/feature-matrix.md` and `docs/workflows.md`, and the parts of the
entity viewer's design that it replaces (5, 6.5 and 11 there).

## 17. Left to the builder

- Component and file structure, and which antd parts to use.
- How the list of the picker looks in detail, and how to change between workflows on the workflow page.
- The exact spacing, and the breakpoints near the ones named here.
- The wording of messages not given here, in the style of the present ones.
