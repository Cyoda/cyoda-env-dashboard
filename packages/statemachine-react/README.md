# @cyoda/statemachine-react

The Workflows and Instances screens of the dashboard, for cyoda-go.

## What the dashboard uses

| Export | Route in `apps/saas-app` | On cyoda-go it renders |
| --- | --- | --- |
| `Workflows` | `/workflows` | `WorkflowsCloud`: a model's workflows, with import, activate, deactivate, copy and rename, each checked first |
| `WorkflowEditorCloud` | `/workflow/:entityName/:modelVersion/:workflowName` | `WorkflowReadOnly`: one workflow as a graph or as JSON, with Export |
| `Instances` | `/instances` | `InstancesCloud`: a model's entities, search by id, advanced search |
| `InstanceDetail` | `/instances/:instanceId` | `InstanceDetailCloud`: one entity's data, transitions, history, audit and data lineage |

The dashboard does not edit what is inside a workflow.
[docs/workflows.md](../../docs/workflows.md) describes the workflow actions and
the check before each of them.

The calls to cyoda-go go through the gateways in `src/gateways/`
(`CloudWorkflowGateway`, `CloudInstancesGateway`) and the axios instance of
`@cyoda/http-api-react`, to `/api` on the dashboard's own origin.

## Code for the Java platform

Each routed page also has a variant for the older Java platform: the pages
`WorkflowDetail`, `State`, `Transition`, `Criteria`, `Process`,
`InstancesLegacy` and `InstanceDetailLegacy`, the workflow editor in
`WorkflowEditorCloud`, the hooks in `src/hooks/useStatemachine.ts` that create,
update and delete workflows, states, transitions, criteria and processes, and
`src/routes`. The dashboard does not reach them on cyoda-go
([docs/feature-matrix.md](../../docs/feature-matrix.md) explains how a page
chooses). They stay until the Java-platform code is removed from this branch;
the branch `java-platform` keeps the Java platform's dashboard.

## Tests

From the repository root:

```bash
pnpm vitest run packages/statemachine-react/src
pnpm --filter @cyoda/statemachine-react type-check
```

The browser tests in `e2e/cloud-workflow-editor` and `e2e/cloud-instances`
exercise these screens in the built dashboard; the repository README says how
to run them.
