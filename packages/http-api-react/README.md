# @cyoda/http-api-react

The HTTP client of the dashboard's web pages, and the helpers around it.

| Export | What it is |
| --- | --- |
| `axios` | The axios instance for every call to cyoda-go (`src/config/axios.ts`) |
| `suppressLoginRedirect` | Stops a late 401 from leading to the login page while the person logs out |
| `HelperStorage` | Reads and writes the browser's local storage under the prefix `cyoda_` |
| `getEntityModelList`, `EntityModelListItem` | The entity models, `GET /model/` |
| `extractCyodaEntityData`, `extractCyodaEntityMeta`, `CyodaCloudEntityEnvelope` | The data and the metadata in an entity as cyoda-go returns it |

## How requests are sent

- The axios instance sends every call to `/api` on the dashboard's own origin.
  The browser holds only an `HttpOnly` session cookie; the dashboard's backend
  adds the person's cyoda token and passes the call on to cyoda-go if it is on
  its allow-list.
- No request carries an `Authorization` header, and nothing here stores a
  token.
- A 401 leads to the login page, once, however many calls fail together.
- 502, 503 and 504 are shown as errors and do not end the session. 502 means
  that the backend cannot reach cyoda-go, or that cyoda-go refuses the
  backend's own credentials; 504, that cyoda-go did not answer in time. 503
  means that the backend cannot read the session, or cannot confirm at the
  provider that the person still has access.
- `src/utils/errors.ts` shows the errors. A call with `muteErrors: true` shows
  none.
- Sign-in and logout belong to the backend (`/auth/*`); the app calls them from
  `apps/saas-app/src/auth/`.

## Testing

From the repository root:

```bash
pnpm vitest run packages/http-api-react/src
```

## License

Apache License 2.0. See the repository's [LICENSE](../../LICENSE).
