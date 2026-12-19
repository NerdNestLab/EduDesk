# Making a release

For whoever releases EduDesk. Decisions: ADR 0017. Teachers' instructions: [install.md](install.md).

A release is built by `.github/workflows/release.yml` when a version tag is pushed. It only ever makes a **draft**: nothing is public until you press Publish.

## 1. Prepare (in a pull request)

1. Set the same version in `package.json` (then `npm install` to update `package-lock.json`), `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` (then `cargo check` in `src-tauri` to update `Cargo.lock`).
2. In `CHANGELOG.md`, turn the "Unreleased" sections into one `## <version> (<date>)` section.
3. Write `docs/release-notes/v<version>.md` (what changed for teachers, the install warnings, known limits).
4. If the release adds a migration, add its line to `src-tauri/migrations/migrations.lock` (the test prints it). Never change a released migration.
5. Merge the pull request into `main` with all checks green.

## 2. Tag

From an up-to-date `main`:

```
git tag -a v1.0.0 -m "EduDesk 1.0.0"
git push origin v1.0.0
```

The workflow first checks that the tag matches all three version numbers and that the changelog has the section, then runs the tests, then builds on Windows, macOS and Linux (about 20–30 minutes). If a check fails, fix it on `main`, delete the tag (`git push origin :refs/tags/v1.0.0` and `git tag -d v1.0.0`) and tag again. To rebuild an existing tag, run the workflow by hand (Actions → Release → Run workflow) and give the tag.

## 3. Check the draft

On the repository's Releases page, open the draft "EduDesk 1.0.0":

- It has the Windows `.msi` and `-setup.exe`, the macOS `universal.dmg`, and the Linux `.deb`, `.rpm` and `.AppImage`.
- Download at least the installer for your own computer, install it on a test account or a spare machine, and open a copy of a workspace with it.
- Replace the draft text with `docs/release-notes/v1.0.0.md`.
- GitHub shows each file's SHA-256 on the release page; teachers are told to compare against it (install.md).

## 4. Publish

Press **Publish release**. This is public and people will download it, so a mistake is fixed with a new version (1.0.1), not by replacing files.

## Not yet

- **Code signing** (ADR 0017 §2): when certificates exist, add them as repository secrets and pass them to `tauri-action` (Windows: certificate and password; macOS: Developer ID certificate, Apple ID and team for notarization).
- **Auto-updater** (ADR 0017 §1): not in 1.0. When wanted, the user's earlier choices were manual checks only and GitHub Releases as the source.
