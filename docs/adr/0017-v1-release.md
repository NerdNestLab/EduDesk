# ADR 0017: Version 1.0 (Milestone 17)

Status: accepted, 2026-12-19

Scope from docs/08 P6 and ADR 0014 §1: M17 was planned as the signed auto-updater and v1.0. Before work started the user said **"no updates for now"** and then chose **"Prepare v1.0 only"**. So M17 makes EduDesk ready to be released as 1.0.0 and builds no updater. Nothing is published by this milestone: a person pushes the tag and presses Publish (§3).

For a later updater, the user had already picked two answers on the question card before closing it: checking **manually only** (never by itself), and **GitHub Releases** as the source. They are recorded here, not built.

## 1. No auto-updater in 1.0

**Context.** An updater is the one part of EduDesk that would download and run new code on a teacher's computer. EduDesk otherwise goes online only when the teacher asks (AI requests, the community library). The user decided not to have one yet.

**Decision.** Version 1.0 has no updater: no plugin, no update key, no network request for updates. A teacher updates by downloading a newer installer from the release page and running it (docs/install.md). Installing over an older version keeps the workspace, because it lives in the app data folder, not the program folder. The first start of a newer version takes a `pre_migration` backup and then migrates the database forward (docs/03 §3.4); an older version refuses a newer database without touching it.

**Alternatives.** The planned Tauri updater with a signed `latest.json` on GitHub Releases (manual check only) is the likely shape when the user wants it; it needs a signing key that must never be lost, stored as a repository secret, and the release workflow (§3) would add the update files. Not built now.

**Consequences.** Teachers learn of new versions from whoever gave them EduDesk or from the release page. Nothing in the app suggests or fetches updates.

## 2. Installers are not code-signed

**Context.** Code-signing certificates (Windows Authenticode, an Apple Developer ID with notarization) cost money and need an organisation or person to hold them (docs/09 §9.4 risk 12). None exist yet.

**Decision.** 1.0.0 ships unsigned on Windows and Linux. The macOS app is **ad-hoc signed** (`bundle.macOS.signingIdentity: "-"`), which Apple silicon needs to start an app at all, but it is not notarized. docs/install.md tells teachers what they will see and how to proceed: Windows SmartScreen ("More info" → "Run anyway"), macOS Gatekeeper (System Settings → Privacy & Security → "Open Anyway"), and how to check a download against the SHA-256 on the release page. The release notes say the same.

**Alternatives.** Waiting for certificates before 1.0 ("Not 1.0 yet") was offered and not chosen. Self-signed certificates were rejected: they produce the same warnings and add a key to look after.

**Consequences.** The warnings are real friction for teachers and schools whose IT blocks unsigned software. Signing is the first thing to add when certificates exist: tauri-action takes the certificates as repository secrets, and nothing else changes.

## 3. How a release is made

**Decision.** `.github/workflows/release.yml` runs when a tag `v*` is pushed (or by hand for an existing tag):

1. **Check**: the tag must equal `v` + the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, and `CHANGELOG.md` must have a section for it. Then the type check, the frontend tests, the build and all Rust tests run, including the migration lock (below).
2. **Build** on Windows (`.msi` and `-setup.exe`), macOS (one universal `.dmg` for Apple silicon and Intel) and Linux (`.deb`, `.rpm`, `.AppImage`, built on Ubuntu 22.04 so they run on more Linux versions).
3. **Draft release**: the installers are attached to a **draft** GitHub release. Nothing is public until a person replaces the notes with `docs/release-notes/v<version>.md`, checks the files and presses Publish.

The steps for whoever releases are in `docs/release.md`. The workflow only needs the built-in `GITHUB_TOKEN` with `contents: write` for the build job; no secrets.

**Migration lock.** docs/03 §3.4 always said released migrations are immutable and checked by a test; that test now exists. `src-tauri/migrations/migrations.lock` holds the SHA-256 of each migration (line endings ignored), and `db::tests::released_migrations_are_unchanged` fails if a migration changes, is missing from the lock, or the lock lists one that no longer exists. A new migration adds one line.

**Alternatives.** Publishing straight from the workflow was rejected: a release is outward-facing and hard to take back once people have downloaded it. Building installers for every pull request was already ruled out in M1 for time (`ci.yml` builds them on main and on request).

## 4. What 1.0 promises

- **Your data moves forward.** Every 1.x version opens a workspace made by an earlier version, after a backup. Migrations are forward-only and locked (§3). Backups, `.edudesk` archives, `.edupkg` packages and `.edplugin` plugins made by 1.0 open in later 1.x versions.
- **Nothing goes online by itself.** As before: only when the teacher uses AI with their own key, or adds, refreshes or downloads from a community library.
- **Version numbers.** Semantic versioning for the app: 1.0.x fixes, 1.x adds features without breaking the promises above, 2.0 would be needed to break one. Every built-in module now reports 1.0.0 on the Modules page, and the "Interface ready" badge from Milestone 0 is gone because every module is built.

## Acceptance checklist

- [x] Version 1.0.0 in `package.json`, `package-lock.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`; Settings → About and the Modules page show 1.0.0.
- [x] Installer details: publisher, copyright, licence, homepage, category, descriptions; macOS ad-hoc signing.
- [x] `migrations.lock` and its test.
- [x] Release workflow: version and changelog check, tests, three platforms, draft release only.
- [x] docs/install.md, docs/release.md, docs/release-notes/v1.0.0.md, CHANGELOG 1.0.0.
- [x] Windows installers built locally from this branch, and the built program started on a copy of a workspace (docs/09 §9.3.18).
- [ ] Running the Windows installers themselves (install, upgrade over an older version, uninstall): not done here, to leave this computer's own EduDesk install alone.
- [ ] macOS and Linux installers: built only by the workflow; not tried on a Mac or Linux computer.
- [ ] Publishing: the user's call, after the milestone PRs are merged.
