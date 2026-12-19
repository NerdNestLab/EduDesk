# Hosting an EduDesk community library

A community library is a set of course packages (`.edupkg`, see the Course Packages module) and plugins (`.edplugin`, see [plugins.md](plugins.md)) that teachers can browse and bring into EduDesk from the **Community Library** module. EduDesk comes with **no library**: a school, a department or a colleague hosts one and tells teachers its address. The design and the reasons for it are in [ADR 0016](adr/0016-community-library.md).

A library is only static files. Any web server that serves files over `https://` will do: the school website, a file host, a static-site service. No database, no program on the server, no accounts.

## 1. The folder

```
science-library/
  library.json          what you write (not needed on the server)
  index.json            written by the build tool
  index.json.sig        written by the build tool: the library's signature
  files/
    cell-biology.edupkg
    word-count.edplugin
```

Teachers add the library by the address of the folder (`https://library.myschool.org/science/`) or of `index.json`. EduDesk adds `https://` and `index.json` when they are missing.

## 2. `library.json`

```json
{
  "name": "Science Department",
  "description": "Units and tools shared by the science teachers.",
  "homepage": "https://myschool.org/science",
  "entries": [
    {
      "id": "cell-biology",
      "kind": "package",
      "title": "Cell Biology (Grade 10)",
      "summary": "Twelve lessons on cells, respiration and photosynthesis, with quizzes and slides.",
      "subjects": ["Biology"],
      "levels": ["Grade 10"],
      "language": "en",
      "licence": "CC BY 4.0",
      "author": "Science Department",
      "version": "2026.1",
      "updated": "2026-12-01",
      "tags": ["lab", "respiration"],
      "file": "files/cell-biology.edupkg"
    },
    {
      "id": "word-count",
      "kind": "plugin",
      "title": "Lesson word count",
      "summary": "Counts the words in a lesson's sections.",
      "version": "1.0.0",
      "file": "files/word-count.edplugin"
    }
  ]
}
```

| Field | |
|---|---|
| `name` | Required, up to 80 characters. |
| `description` | Up to 1,000 characters. |
| `homepage` | Optional, must start with `https://`. |
| `entries[].id` | Required: lowercase letters, digits, `.` `_` `-`, up to 100 characters, unique in the library. Keep it the same across versions: EduDesk uses it to say "Downloaded" or "New version". |
| `entries[].kind` | `package` or `plugin`. |
| `entries[].title` | Required, up to 120 characters. |
| `entries[].summary` | Up to 1,000 characters. |
| `subjects`, `levels` | Up to 10 each, 60 characters each. Teachers filter by them, so spell them the same way across entries. |
| `tags` | Up to 20, 40 characters each. Searched, not filtered. |
| `language`, `licence`, `author`, `version`, `updated` | Shown as given. State a licence: it tells teachers what they may do with the material. |
| `file` | A path inside the folder (`files/x.edupkg`), or the `https://` address of a file kept elsewhere. It must end in `.edupkg` for a package and `.edplugin` for a plugin. |
| `size`, `sha256` | Filled in by the build tool for files in the folder. For a file kept elsewhere, give them yourself. |

Limits: 5,000 entries, 2 GB per package, 32 MB per plugin, 8 MB for `index.json`.

## 3. Build and sign

You need Rust and a copy of the EduDesk source. Make a signing key once and keep the secret key file private and backed up: whoever has it can change your library.

```
cargo run --example edlibrary -- keygen science-library.key
```

It prints the **public key** and its **fingerprint**. Publish the fingerprint where teachers can see it (a staff page, an e-mail): EduDesk shows it when a teacher adds the library, so they can compare.

After every change to the files or to `library.json`:

```
cargo run --example edlibrary -- build science-library --key science-library.key
```

The tool fills in each local file's size and SHA-256 and the current time, checks the index exactly as EduDesk will, and writes `index.json` and `index.json.sig`. Then upload `index.json`, `index.json.sig` and the files (in their folders) to the server. Upload the files first and the index last, so no one sees an index that lists a file not there yet.

Packages are made in EduDesk (Course Packages → Share a course). Plugins are packed with `cargo run --example edplugin` ([plugins.md](plugins.md) §5); sign them with the plugin author's own key: the library's key does not vouch for a plugin's code (see §5).

## 4. What EduDesk checks

- The signature, over `"EduDesk library index v1\n"` followed by the exact bytes of `index.json`. Any change after signing, even a space, makes EduDesk refuse the library. An unsigned library is refused.
- The key: when a teacher adds the library, EduDesk remembers its key. An index signed by any other key is refused. **If you lose the key or change it, every teacher has to remove the library and add it again.**
- The time: an index older than the one EduDesk already has is refused. Always build with the tool (it sets the time), and never upload an old `index.json` again.
- Every field, as in §2.
- Every download: its size and SHA-256 must equal the index's, or it is thrown away.
- Then each package or plugin gets the same checks and preview as a file the teacher opens themselves. Nothing is added until the teacher says so.

Addresses must be `https://`. While you try a library on your own computer, plain `http://localhost` or `http://127.0.0.1` also works, for example with `python -m http.server 8000 --bind 127.0.0.1` run in the library folder.

## 5. Trust and privacy, for teachers

- EduDesk goes online only when you add a library, refresh it or get an entry. It sends a plain request with its name and version, nothing about you, your courses or your students, and no cookies. The library's server can still see your computer's internet address, as with any website.
- A library's signature tells you the files come from whoever holds its key, unchanged. It does not tell you the material is good or the plugin is harmless. Plugins keep their own trust level (verified, signed, unsigned) and permissions, and an unsigned plugin still needs Developer mode.
- Removing a library forgets its key and what it lists. Courses you imported and plugins you installed from it stay.
