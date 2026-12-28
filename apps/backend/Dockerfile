# Built from the repository root: docker build -f apps/backend/Dockerfile .
# It needs BuildKit, which "docker build" uses since Docker 23.
# A release also gives --build-arg VERSION, COMMIT, REVISION and BUILD_TIME.
# COMMIT is the short commit that people see, REVISION the full one for the label.
# The build stages run on the machine that builds, also for another platform: the
# web pages are the same everywhere, and Go compiles for the target itself.

FROM --platform=$BUILDPLATFORM node:22@sha256:a9d1a8d55c021ed343f07bf360b214da01a663c00e1ea1ab925e64b296611a31 AS web
WORKDIR /src
# corepack takes the pnpm version from package.json.
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/saas-app/package.json apps/saas-app/
# The install scripts only download browsers for tests and the like.
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY apps/saas-app apps/saas-app
# Source maps would be three quarters of the image, and making them takes more
# memory than Node allows itself on a small builder.
# The arguments stand here so that a new version does not repeat the install.
ARG VERSION COMMIT BUILD_TIME
RUN VITE_APP_UI_VERSION="$VERSION" VITE_APP_UI_COMMIT="$COMMIT" VITE_APP_UI_BUILD_TIME="$BUILD_TIME" \
    pnpm --filter @cyoda/saas-app build --sourcemap false

FROM --platform=$BUILDPLATFORM golang:1.26.12@sha256:32e4116251cf38ec753a68834050bf4c973d3fd6678ffc02a0d932d1bcd4b0f3 AS backend
WORKDIR /src
COPY apps/backend/go.mod apps/backend/go.sum ./
RUN go mod download
COPY apps/backend/cmd cmd
COPY apps/backend/internal internal
ARG TARGETOS TARGETARCH
ARG VERSION COMMIT
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath \
    -ldflags "-X main.version=$VERSION -X main.commit=$COMMIT" -o /dashboard ./cmd/dashboard

FROM gcr.io/distroless/static:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
COPY --from=backend /dashboard /dashboard
COPY --from=web /src/apps/saas-app/dist /web
ARG VERSION REVISION BUILD_TIME
LABEL org.opencontainers.image.source="https://github.com/Cyoda/cyoda-env-dashboard" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.created="$BUILD_TIME" \
      org.opencontainers.image.licenses="Apache-2.0"
ENTRYPOINT ["/dashboard"]
