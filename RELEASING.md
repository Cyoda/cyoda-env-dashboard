# Releasing

For the maintainer who publishes a new version. Two git tags start two workflows:

| Tag | Workflow | Publishes |
| --- | --- | --- |
| `v0.2.0` | `.github/workflows/release.yml` | The image `ghcr.io/cyoda/cyoda-env-dashboard:0.2.0`, and a GitHub release with the Compose files |
| `cyoda-env-dashboard-0.2.0` | `.github/workflows/release-chart.yml` | The Helm chart, at `https://cyoda.github.io/cyoda-env-dashboard` |

The image comes first, because the chart names it. Versions follow
[SemVer](https://semver.org). The image and the chart each have their own, and
neither follows that of cyoda-go. A version that was published is never replaced:
a bad one is followed by the next number.

The examples release the image `0.2.0` and the chart `0.2.0`.

## 1. The image

### First a pre-release, if the workflow is new

Before `v0.1.0`, release `v0.1.0-rc.1`. Do the same, here with `v0.2.0-rc.1`, whenever
`release.yml` has changed. Some of its steps run only for a real tag, such as signing
and making the release, and a failure there would cost the version its number.

A pre-release is made and checked like any other version, as described below. Its
GitHub release is marked as a pre-release and never becomes "Latest". If it fails, fix
the cause and release `-rc.2`. If it is good, push the tag without the suffix; the same
commit will do. The chart waits for that version.

### The tag

Choose a commit on `main` whose CI passed, and push the tag:

```bash
git fetch origin
git tag -a v0.2.0 -m v0.2.0 origin/main
git push origin v0.2.0
```

Nothing in the repository needs a change before this.

Follow the run:

```bash
gh run list --workflow release.yml --branch v0.2.0
gh run watch <id>
```

The first command lists only the runs of this tag. If it lists none, the run has not
started yet: repeat it after some seconds.

The workflow runs the whole CI, builds and tests the image, signs it, gives it the version
tag, and publishes the GitHub release. Then:

- Read the Trivy report in the summary of the run. Findings do not stop the
  release. If one matters, fix it and release the next version. A scan that failed
  does not stop it either; the summary then says that there is no report.
- Read the notes of the
  [GitHub release](https://github.com/Cyoda/cyoda-env-dashboard/releases), and add
  by hand what an adopter must do or know when upgrading.
- If Postgres in `deploy/docker/compose.yaml` has another major version than in the
  last stable release, it does not start with the old volume. Check that
  `docs/installing.md` names the new version as the tested one, and add this to the
  notes:

  > **Compose:** this release has a new major version of Postgres. Before you replace
  > `compose.yaml`, run `docker compose down --volumes`. This removes the sessions, so
  > everybody has to sign in again. Do the same if you go back.

- After the very first one, `v0.1.0-rc.1`:
  [check that the package is public](#one-time-set-up). The run warns if it is not.
- Check that the image can be downloaded, and its signature:
  [docs/installing.md](docs/installing.md#checking-the-signature) has the command.

## 2. The pull request for the chart

`Chart.yaml` starts with `0.1.0` for both, so if the first image without a suffix is
`0.1.0`, the first chart needs no such pull request. If `0.1.0` failed and that image
is `0.1.1`, it does: `appVersion` must name an image that exists.

In `deploy/helm/cyoda-env-dashboard/Chart.yaml`, set

- `appVersion` to the version of the image, here `"0.2.0"`;
- `version` to the next version of the chart, here `0.2.0`. A version for which no
  chart was published can stay.

Merge this as an ordinary pull request. A change to the chart alone raises only
`version`, and needs no new image.

## 3. The chart

Push the tag on the merged commit. It must equal `version` in `Chart.yaml`:

```bash
git fetch origin
git tag -a cyoda-env-dashboard-0.2.0 -m cyoda-env-dashboard-0.2.0 origin/main
git push origin cyoda-env-dashboard-0.2.0
gh run list --workflow release-chart.yml --branch cyoda-env-dashboard-0.2.0
gh run watch <id>
```

The run fails if not everybody can download the image of `appVersion`. At its end
it downloads the chart from the public address, for which GitHub Pages can need
some minutes.

## When a run fails

**The cause is outside the repository**, such as a registry that did not answer:
repeat the run, as often as needed.

```bash
gh run rerun <id> --failed
```

It goes on where the first one stopped. If the version tag of the image exists
already, that image is tested again and kept, not built again. A chart package that
was published is used again.

**The chart's run fails only in its last step**, the download from the public
address: the chart is in `index.yaml` on `gh-pages`, but GitHub Pages does not serve
it. Repeating our run does not start Pages again. Look at the latest deployment:

```bash
gh run list --workflow pages-build-deployment --limit 3
```

If it failed, repeat it with `gh run rerun <id>`. If there is none for the new
commit, ask for one:

```bash
gh api --method POST repos/Cyoda/cyoda-env-dashboard/pages/builds
```

When the deployment has succeeded, repeat the chart's run too.

**The tag is wrong**, because it is not a version, is not on `main` or does not
equal `Chart.yaml`: the first checks refuse it, and nothing was published. Delete
it and push the right one:

```bash
git push origin :refs/tags/v0.2
git tag -d v0.2
```

**The repository needs a fix:** merge the fix and release the next number. Do not
move a tag, because parts of the version may be published already. The tag of the
failed version can stay: the notes of the next release start at the last version
that has a GitHub release, and those of a stable version at the last stable one. If
there is none, the notes only link to all changes.

## One-time set-up

- **Done on 2026-12-27:** the branch `gh-pages`, and GitHub Pages switched on for
  it.
- **Protected tags:** a tag ruleset (Settings, Rules, Rulesets) covers `v*` and
  `cyoda-env-dashboard-*`. It restricts creating, updating and deleting them, with
  repository admins on the bypass list, because pushing such a tag publishes.
- **To do right after `v0.1.0-rc.1`**, which makes the package: check that it is
  public. GitHub can make a new package private, and then nobody can install the
  dashboard. With the version that was released, this must print the image without
  being signed in:

  ```bash
  VERSION=0.1.0-rc.1
  docker logout ghcr.io
  docker buildx imagetools inspect "ghcr.io/cyoda/cyoda-env-dashboard:$VERSION"
  ```

  If it does not, open the package under
  [the packages of the organization](https://github.com/orgs/Cyoda/packages),
  then Package settings, Change visibility, Public. Do this before `v0.1.0`.
