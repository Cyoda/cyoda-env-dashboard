# @cyoda/http-api-react

The HTTP client, React Query hooks, stores and helpers that the dashboard's
pages share.

## How requests are sent in the dashboard

- The axios instances in `src/config/axios.ts` send every call to `/api` on the
  dashboard's own origin. The browser holds only an `HttpOnly` session cookie;
  the dashboard's backend adds the person's cyoda token and passes the call on
  to cyoda-go if it is on its allow-list.
- No request carries an `Authorization` header, and nothing here stores a
  token.
- A 401 leads to the login page, once, however many calls fail together. 502
  and 503 mean that the backend cannot reach cyoda-go or the provider; they are
  shown as errors and do not end the session.
- Sign-in and logout belong to the backend (`/auth/*`); the app calls them from
  `apps/saas-app/src/auth/`.

Many hooks and API functions below call the older Java platform (reports,
`/platform-api`, `/platform-processing`). The dashboard on this branch does not
route the screens that use them; see
[docs/feature-matrix.md](../../docs/feature-matrix.md).

## Installation

It is a package of this repository's pnpm workspace; `pnpm install` at the
repository root links it into the app.

## Quick Start

### Wrap your app with QueryProvider

```tsx
import { QueryProvider } from '@cyoda/http-api-react';

function App() {
  return (
    <QueryProvider showDevtools={true}>
      <YourApp />
    </QueryProvider>
  );
}
```

## API Reference

### Report Hooks

#### `useReportHistory(args, options?)`

Get report history with pagination.

```tsx
const { data, isLoading, error, refetch } = useReportHistory({
  params: {
    username: 'user@example.com',
    size: 20,
    page: 0,
  }
});
```

#### `useReportStatus(reportId, options?)`

Get report status with auto-refresh for running reports.

```tsx
const { data: status } = useReportStatus(reportId);

// Automatically refetches every 2 seconds while report is running
if (status?.content?.status === 'RUNNING') {
  return <ProgressBar />;
}
```

#### `useCreateReport()`

Create a new report.

```tsx
const { mutate: createReport, isPending } = useCreateReport();

const handleCreate = () => {
  createReport(reportConfig, {
    onSuccess: (data) => {
      console.log('Report created:', data);
    }
  });
};
```

#### `useDeleteReport()`

Delete a report.

```tsx
const { mutate: deleteReport } = useDeleteReport();

const handleDelete = (reportId) => {
  deleteReport(reportId);
};
```

### Entity Hooks

#### `useEntity(entityClass, entityId, params?, options?)`

Get a single entity.

```tsx
const { data: entity, isLoading } = useEntity(
  'com.cyoda.model.User',
  'user-123'
);
```

#### `useSearchEntities(entityClass, searchParams, options?)`

Search for entities.

```tsx
const { data: results } = useSearchEntities(
  'com.cyoda.model.Transaction',
  {
    status: 'COMPLETED',
    size: 50,
  }
);
```

#### `useCreateEntity()`

Create a new entity.

```tsx
const { mutate: createEntity } = useCreateEntity();

const handleCreate = () => {
  createEntity({
    entityClass: 'com.cyoda.model.User',
    entityId: 'new-user',
    values: [
      { columnPath: 'name', value: 'John Doe' },
      { columnPath: 'email', value: 'john@example.com' },
    ],
  });
};
```

#### `useUpdateEntity()`

Update an existing entity.

```tsx
const { mutate: updateEntity } = useUpdateEntity();

const handleUpdate = () => {
  updateEntity({
    entityClass: 'com.cyoda.model.User',
    entityId: 'user-123',
    entityRequest: {
      values: [
        { columnPath: 'name', value: 'Jane Doe' },
      ],
    },
  });
};
```

### Configuration Hooks

#### `useDefinitions(params?, options?)`

Get all report definitions.

```tsx
const { data: definitions } = useDefinitions({
  fields: ['id', 'description'],
});
```

#### `useServerInfo(options?)`

Get server information.

```tsx
const { data: serverInfo } = useServerInfo();

console.log(serverInfo?.version);
```

#### `useSystemHealth(options?)`

Get system health status with auto-refresh.

```tsx
const { data: health } = useSystemHealth();

// Automatically refetches every minute
if (health?.status === 'DOWN') {
  return <Alert>System is down!</Alert>;
}
```

#### `useFeatureFlags(options?)`

Get feature flags.

```tsx
const { data: flags } = useFeatureFlags();

if (flags?.newFeature) {
  return <NewFeatureComponent />;
}
```

## Advanced Usage

### Custom Query Options

All query hooks accept React Query options:

```tsx
const { data } = useReportHistory(
  { params: { size: 10 } },
  {
    enabled: isAuthenticated, // Only run when authenticated
    staleTime: 60000, // Consider data fresh for 1 minute
    refetchInterval: 30000, // Refetch every 30 seconds
    onSuccess: (data) => {
      console.log('Data loaded:', data);
    },
  }
);
```

### Optimistic Updates

```tsx
const { mutate: updateEntity } = useUpdateEntity();

updateEntity(
  { entityClass, entityId, entityRequest },
  {
    onMutate: async (variables) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries(['entities', entityClass, entityId]);
      
      // Snapshot previous value
      const previous = queryClient.getQueryData(['entities', entityClass, entityId]);
      
      // Optimistically update
      queryClient.setQueryData(['entities', entityClass, entityId], (old) => ({
        ...old,
        ...variables.entityRequest,
      }));
      
      return { previous };
    },
    onError: (err, variables, context) => {
      // Rollback on error
      queryClient.setQueryData(
        ['entities', variables.entityClass, variables.entityId],
        context.previous
      );
    },
  }
);
```

### Direct API Access

If you need to call APIs directly without hooks:

```tsx
import { getReportStatus, createEntity } from '@cyoda/http-api-react';

// In an async function
const response = await getReportStatus('report-123');
console.log(response.data);
```

## TypeScript Support

Full TypeScript support with comprehensive type definitions:

```tsx
import type { 
  ReportHistory, 
  Entity, 
  User, 
  IReportStatus 
} from '@cyoda/http-api-react';

const reports: ReportHistory = await getHistory({ params: {} });
```

## Testing

From the repository root:

```bash
pnpm vitest run packages/http-api-react/src
```

## License

Apache License 2.0. See the repository's [LICENSE](../../LICENSE).

