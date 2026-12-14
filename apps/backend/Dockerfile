# Built from the repository root: docker build -f apps/backend/Dockerfile .

FROM node:22@sha256:a9d1a8d55c021ed343f07bf360b214da01a663c00e1ea1ab925e64b296611a31 AS web
WORKDIR /src
# corepack takes the pnpm version from package.json.
RUN corepack enable
# Every package of the workspace, because pnpm's flat node_modules depends on all of them.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/saas-app/package.json apps/saas-app/
COPY packages/cli/package.json packages/cli/
COPY packages/cobi-react/package.json packages/cobi-react/
COPY packages/cyoda-sass-react/package.json packages/cyoda-sass-react/
COPY packages/http-api-react/package.json packages/http-api-react/
COPY packages/processing-manager-react/package.json packages/processing-manager-react/
COPY packages/reporting-react/package.json packages/reporting-react/
COPY packages/source-configuration-react/package.json packages/source-configuration-react/
COPY packages/statemachine-react/package.json packages/statemachine-react/
COPY packages/tasks-react/package.json packages/tasks-react/
COPY packages/ui-lib-react/package.json packages/ui-lib-react/
# The install scripts only download browsers for tests and the like.
RUN pnpm install --frozen-lockfile --ignore-scripts
# The app is built from the sources of the packages, which import each other.
COPY packages packages
COPY apps/saas-app apps/saas-app
# Source maps would be three quarters of the image, and making them takes more
# memory than Node allows itself on a small builder.
RUN pnpm --filter @cyoda/saas-app build --sourcemap false

FROM golang:1.26.11@sha256:dd1390438221f8eeb6ac8d2c298a22a55a7212a09d2e66bee100f6103e036d62 AS backend
WORKDIR /src
COPY apps/backend/go.mod apps/backend/go.sum ./
RUN go mod download
COPY apps/backend/cmd cmd
COPY apps/backend/internal internal
RUN CGO_ENABLED=0 go build -trimpath -o /dashboard ./cmd/dashboard

FROM gcr.io/distroless/static:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
COPY --from=backend /dashboard /dashboard
COPY --from=web /src/apps/saas-app/dist /web
ENTRYPOINT ["/dashboard"]
