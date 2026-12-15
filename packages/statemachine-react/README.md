# @cyoda/statemachine-react

The Workflows and Instances screens of the dashboard, for cyoda-go.

## Exports

| Export | Route in `apps/saas-app` | What it is |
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

## Tests

From the repository root:

```bash
pnpm vitest run packages/statemachine-react/src
pnpm --filter @cyoda/statemachine-react type-check
```

The browser tests in `e2e/cloud-workflow-editor` and `e2e/cloud-instances`
exercise these screens in the built dashboard; the repository README says how
to run them.
