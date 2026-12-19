# ADR 0016: Community library (Milestone 16)

Status: accepted, 2026-12-19

Scope from docs/08 P6 and ADR 0014 §1: M16 is the community library, the opt-in way to find and bring in course packages (M14) and plugins (M15) that others share. It builds on both formats and changes neither. The guide for whoever hosts a library is [docs/community-library.md](../community-library.md). Acceptance: the checklist at the end of this ADR.

Two questions were put to the user before work started, and their answers set the scope:

- **Where libraries live:** "Address only, no default". EduDesk can use any library whose address a teacher or school adds, and **ships with none**. There is no EduDesk-run server.
- **Publishing:** "Download only". M16 browses and downloads. Sharing to a library from inside EduDesk comes later.

## 1. What a library is

**Context.** Teachers already share `.edupkg` and `.edplugin` files by hand. A library makes a set of them findable without an account, a server program or anything EduDesk has to run. Schools differ: some will host on their own website, some on a file host, some on a classroom machine.

**Decision.** A library is a **folder of static files** on any web server: `index.json`, `index.json.sig` and the files it lists (or `https://` addresses of files kept elsewhere). The index (format `edlibrary`, version 1) gives the library's name, description, optional `https://` homepage, the time it was `updated`, and its entries. Each entry has an id, a kind (`package` or `plugin`), a title, a summary, subjects, levels, language, licence, author, version, its own updated date, tags, the file, its **size** and its **SHA-256** (docs/community-library.md §2). Limits: 8 MB index, 5,000 entries, 2 GB per package, 32 MB per plugin; texts have length limits and no control characters; ids are lowercase and unique; a file must have the extension its kind needs.

Hosting takes no software: `cargo run --example edlibrary -- keygen` makes a key, `… build <folder> --key <file>` reads a hand-written `library.json`, fills in each file's size and SHA-256 and the time, checks the result exactly as EduDesk will, and writes `index.json` and its signature.

**Alternatives.** An EduDesk-run catalogue server was ruled out by the user's answer and by docs/01 (no account, no cloud required). A Git repository as the library was considered: it needs a Git client or a forge API, and gives nothing a static folder does not. A server API with search was not needed: a library of a few thousand entries is searched in the window.

## 2. Trust: the library's signature and its pinned key

**Context.** A library is fetched over the internet. Whoever controls the server, a cache in between or a hijacked domain could change what the index lists, swap files, or replay an old index that still lists a withdrawn file.

**Decision.**

- `index.json.sig` is an ed25519 signature over `"EduDesk library index v1\n"` followed by the **exact bytes** of `index.json`, checked with `verify_strict` before the index is even parsed. An unsigned library is refused: there is no Developer mode for libraries.
- **Trust on first use.** Adding a library shows its name, what it offers, and its key's **fingerprint** (the same 16-byte form as plugin keys), with a note to compare it with what the library's owner says. The button reads "I trust it: add the library". The key the teacher saw is the key stored: if the library answered with another key between the check and the click, adding is refused.
- **Pinned.** Every refresh must be signed by the same key; another key is refused with both fingerprints shown, and the stored index is kept. Changing a library's key means removing it and adding it again, knowingly.
- **No going back.** An index whose `updated` time is older than the one stored is refused (a replay of an old index).
- **Downloads match the index.** A file is downloaded to a temporary name and kept only if its length and SHA-256 equal what the signed index says; the download stops at the first byte past the stated size. So the signature covers every file, wherever it is hosted.

**What the library's key does not mean.** It says where an entry came from, not who made it. Plugins keep their own trust levels from ADR 0015 §3: a plugin from a library is *verified*, *signed* or *unsigned* on its own signature, an unsigned one still needs Developer mode, and plugin key pinning still applies. `TRUSTED_KEYS` stays empty: with no default library there is no publisher EduDesk could vouch for.

**Alternatives.** Trusting HTTPS alone was rejected: it does not protect against the server itself, and a library may be hosted on a machine the school does not fully control. Signing every file separately was unnecessary once the signed index carries each file's hash. Letting a library's key mark plugins as verified was rejected: a school library vouching for a plugin's origin is not EduDesk vouching for its code.

## 3. Network

**Decision.**

- All traffic goes through Rust (`ureq`), never the window (its content policy has no outside `connect-src`, docs/01).
- Addresses must be `https://`. Plain `http://` is accepted only for this computer (`localhost`, `127.0.0.1`, `::1`) so a library can be tried before it is put online; an entry's file can be plain `http://` only when the library itself is on this computer. Addresses with a user name or password are refused.
- Redirects are followed only from `https://` to `https://` (at most five), and the final address is checked again. Plain local addresses follow none.
- Time limits: 15 s to connect, 30 s for the first answer, 60 s for an index, an hour for a download.
- EduDesk goes online **only when the teacher acts**: checking an address, refreshing a library, getting an entry. There is no background refresh, no update check, no telemetry. A request is a plain `GET` with the user agent `EduDesk/<version> (community library)`: no cookies, no identifiers, nothing about the teacher, their courses or students.

## 4. Getting an entry

**Decision.** "Get" downloads the file into `downloads/<random>/` in the data folder, checks it against the index, and then hands it to the same checks as a file the teacher picked:

- a **package** goes through `packages::inspect` (every part checked, a rolled-back dry run of the import) and the window shows the Packages module's own import preview, with the same choices;
- a **plugin** goes through `plugins::check_bundle` and `plugins::preview`, and the window shows the Plugins module's own install dialog, with its permissions, trust level and warnings.

As with picked files, the checked path is kept in Rust (`inspected_package`, `inspected_plugin`): the window never passes a path. Nothing is imported or installed until the teacher says so in that preview. Old downloads are removed at start-up and before each new download (except the one being previewed).

A download is recorded (`community_downloads`) so the list can say "Downloaded" or "New version". Removing a library forgets its key, its stored index and those records; what was imported or installed from it stays.

## 5. Data

Migration `0018_community`: `community_libraries` (address, name, description, homepage, pinned public key, the last checked index as sent, its `updated` time, when it was fetched and added) and `community_downloads` (library, entry id, kind, version, SHA-256, when). The stored index is checked again each time it is read; one that no longer parses is shown with a "refresh it" message and its entries cannot be fetched.

## 6. The module

`community` becomes an optional **preview** module in the workspace group, off by default, depending on `packages`. Its page lists the libraries, lets the teacher search and filter by kind, subject and level, and shows each entry's licence, author, version, size and whether it was downloaded before. With no library it explains that EduDesk comes with none and that a school or colleague can host one. The browser preview cannot reach libraries and says so.

## Acceptance checklist

- [x] No library is set up when EduDesk is installed; one is added only by its address.
- [x] An index must be signed; any changed byte, another key, or an older index is refused; the stored copy is kept.
- [x] The key's fingerprint is shown before adding, and the key shown is the key pinned.
- [x] Only `https://` (and plain `http://` on this computer) is fetched; redirects never lead to plain `http://`.
- [x] A download is kept only if its size and SHA-256 match the signed index; nothing half-downloaded is left.
- [x] Packages and plugins from a library get exactly the checks and previews of a picked file; plugin trust levels are unchanged.
- [x] Requests carry no cookies, accounts or identifiers; EduDesk goes online only when the teacher acts.
- [x] Tested in the desktop app against a library served on this computer, on a copy of the data folder.
- [ ] Publishing to a library from EduDesk (later).
