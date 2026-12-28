# Workflows in the dashboard

This document describes what the Workflows screen does with the workflows of a
cyoda-go entity model, and what it checks before it changes anything.

## Where workflows come from

Workflows are written as files, usually with coding agents, and reach an
environment through its CI/CD pipeline. On a local development environment
they can also be imported by hand. Changing the workflows of a running system
by hand is risky, because entities that are already in a state can end up in a
workflow that does not know that state.

So the dashboard does not edit what is inside a workflow. It shows workflows,
and it offers a few actions on whole workflows. Before each action it checks
which existing entities the action affects.

## What the screen offers

Choose a model on the start page, or in the bar at the top, and open its
Workflows, one of its views next to Schema and Entities. The table lists the model's workflows in their stored order, with name, description, active or
inactive, and initial state.

| Action | What it does |
| --- | --- |
| Open | Shows the workflow read-only, as a diagram or as JSON, with an Export button that saves the JSON as a file and a Copy button that puts it on the clipboard. In the diagram, pointing at a state shows the `displayName` and `description` of its annotations, if it has any. Links above it lead to the model's other workflows |
| Import workflow | Imports a workflow file into the chosen model. A workflow of the same name is replaced in its place; a new name is added at the end |
| Activate, Deactivate | Switches one workflow on or off, in its place |
| Duplicate | Copies a workflow under a new name. The copy is stored inactive, at the end of the list |
| Rename | Gives a workflow a new name, in its place |

There is no delete. An inactive workflow does no harm, and a full deployment of
the model's workflows through the pipeline removes what is no longer wanted.

Every action is sent to cyoda-go as one workflow import. The dashboard's log
records each one with the id of the person who made it.

### The workflow file

- A file holds one workflow: either the workflow itself, or an export or import
  body (`{"workflows": [...]}`) with exactly one workflow in it.
- The workflow's `version` must be a workflow schema version that cyoda-go
  0.9.x accepts: `1.1` to `1.5`.
- A file may be at most 10 MiB.

Before the import, the dialog lists what the file changes against the stored
workflow of the same name: states and transitions added, removed or changed,
the criterion, whether it becomes active or inactive, and processors whose
`attachEntity` changes.

cyoda-go 0.9.1 leaves `attachEntity: false` out of an export, and an import
without `attachEntity` stores `true` (Cyoda/cyoda-go#729). The dashboard's JSON
view and its Export write `attachEntity: false` where it applies, so that an
exported file imports back to what is stored. A file from anywhere else that
leaves `attachEntity` out gets `true`; the import dialog says so.

If the file's workflow has cycles of automatic transitions without a
criterion, the dialog names them and asks for a confirmation. The import is
then sent with `allowCycles`, so that cycles in the model's other stored
workflows do not block it. cyoda-go checks the workflow itself as usual and
may still refuse it; its message is shown.

## The check before each action

cyoda-go chooses the workflow for an entity anew on every call: the first
active workflow, in stored order, whose criterion matches the entity. If none
matches, the entity runs on cyoda-go's built-in default workflow. An entity
whose current state the chosen workflow does not declare is stuck: its named
transitions are refused and its automatic transitions do nothing.

Before an action, the dashboard counts, for every workflow, how many existing
entities it handles in each state, once as things are and once as they would
be after the action. It counts with cyoda-go's grouped statistics
(`POST /entity/stats/{model}/{version}/query`, grouped by state). The result is
one of the following.

- **Checked.** No entity would be left in a state its workflow does not
  declare. The action can go ahead.
- **Entities would be stuck.** The dialog names the workflow, the state and the
  number of entities. Entities that are stuck already are listed too. The
  recommended way out is to keep the old states in the workflow and move the
  entities out of them first, as part of a planned change. To go ahead anyway,
  type the workflow's name.
- **This cannot be done.** The action is refused when it would take the model
  from one or more active workflows to none, and when the workflow it activates
  or imports would be active but never chosen, because an earlier active
  workflow without a criterion takes every entity. The dialog says what to do
  first.
- **Not checked.** cyoda-go cannot count with a criterion that holds a function
  condition. The dialog names the workflows whose entities could not be checked,
  and the action needs a confirmation.

The check is a snapshot. Entities written in the meantime, or a criterion over a
field that changes later, can still move an entity. Right before writing, the
dashboard reads the stored workflows again and stops if they changed since the
check; check again and decide anew.

## Who can do this

Everybody the dashboard admits can use these actions; the dashboard has no
read-only access. cyoda-go has no setting yet that forbids workflow changes
outside the pipeline (Cyoda/cyoda-go#760). When it has one, the dashboard is
meant to hide the actions in such an environment. Until then, keep access to the
dashboard of a controlled environment to the people who may change its
workflows; [connecting-an-environment.md](./connecting-an-environment.md)
describes the access rule.
