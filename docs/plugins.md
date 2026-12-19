# Writing an EduDesk plugin

A plugin adds a page to EduDesk: a word count, a timer, a checklist built from a course's outcomes. It is a folder of static web files (HTML, JavaScript, CSS, pictures, fonts) and a `plugin.json`. EduDesk runs it in a sealed-off frame: it has **no internet**, cannot see the rest of EduDesk, and can only ask EduDesk for what the teacher allowed. The design and the reasons for it are in [ADR 0015](adr/0015-plugin-host.md); the security review is in [security/plugin-sandbox-review.md](security/plugin-sandbox-review.md).

A complete example is in [`examples/plugins/lesson-word-count/`](../examples/plugins/lesson-word-count/).

## 1. The folder

```
my-plugin/
  plugin.json      the manifest (required)
  index.html       the page (the manifest's "entry")
  app.js           your scripts, styles and pictures, in any folders
  style.css
```

- File types: `.html .htm .js .mjs .css .json .txt .md .png .jpg .jpeg .gif .webp .svg .woff .woff2`. Other files are left out when the plugin is packed or installed (the install dialog lists them).
- At most 500 files, 10 MB per file and 25 MB in all. Paths may use letters, digits, `.` `_` `-` and `/` (at most 200 characters, 12 folders deep); a path with `..` or a name Windows reserves (`CON`, `NUL`, …) is refused. Hidden files and `__MACOSX` are left out.
- Pages may not contain `<iframe>`, `<frame>`, `<object>`, `<embed>` or `<portal>`: such a plugin is refused at install.
- Everything the page uses must be in the folder. Scripts, styles, pictures and fonts load only from the plugin's own folder (and `data:` for pictures and fonts). **Inline scripts, `eval` and `new Function` do not run**; inline `style` attributes and `<style>` do.

## 2. `plugin.json`

```json
{
  "format": "edplugin",
  "formatVersion": 1,
  "id": "org.example.word-count",
  "name": "Lesson word count",
  "version": "1.0.0",
  "description": "Counts the words in each lesson of a course.",
  "author": "Your name or organisation",
  "homepage": "https://example.org/word-count",
  "minAppVersion": "0.1.0",
  "entry": "index.html",
  "permissions": ["courses:read", "lessons:read"],
  "page": { "title": "Word count" }
}
```

| Field | |
|---|---|
| `format`, `formatVersion` | Always `"edplugin"` and `1`. |
| `id` | A reverse domain name, lowercase: `org.example.word-count` (at least two parts of letters, digits and `-`, 3–64 characters). It identifies the plugin: an update must keep it. |
| `name` | Shown in EduDesk (at most 60 characters). |
| `version` | `major.minor.patch`. Installing the same or an older version over the installed one is allowed, with a warning in the install dialog. |
| `description`, `author` | Shown in the install dialog. Optional. |
| `homepage` | Optional; `https://` only. |
| `minAppVersion` | Optional: the oldest EduDesk that can run it. |
| `entry` | The page EduDesk opens; an `.html` file in the folder. |
| `permissions` | What it asks for (below). Ask only for what it uses. |
| `page.title` | The page's title in EduDesk (at most 40 characters). Optional; defaults to `name`. |

## 3. Permissions

The install dialog lists each permission in plain words; the teacher can untick any of them, now or later (Plugins → Permissions). A request for something not allowed fails with the code `permission_denied`.

| Permission | Lets the plugin | Requests |
|---|---|---|
| `courses:read` | See course names, codes and terms, their units and chapters, and their learning outcomes. | `courses.list`, `courses.units`, `courses.outcomes` |
| `lessons:read` | Read lesson titles, dates, status, objectives, timeline and section text. Student names in the text are replaced with `[student]`. The teacher's private notes and after-class reflections are never shared. | `lessons.list`, `lessons.get` |
| `lessons:write` | Add new **draft** lessons. It can never change or delete lessons. Unticked unless the teacher ticks it. | `lessons.create` |
| `storage` | Keep its own settings and notes in EduDesk (up to 5 MB, 1,000 keys, 256 KB per value). Only this plugin can read them; they are removed with it unless the teacher keeps them. | `storage.*` |
| `notifications` | Show short messages at the bottom of EduDesk's window, under its name. | `ui.notify` |

A plugin never gets students, groups, grades, attendance, the calendar, files or AI, whatever it asks for.

## 4. The API

EduDesk puts its SDK first in every page, so `window.edudesk` exists before your scripts run. Every call returns a promise. A failed call rejects with an `Error` whose `code` is one of `permission_denied`, `rate_limited`, `invalid`, `not_found`, `unknown_method`, `stopped`, `unavailable`, `timeout` or `error`.

```js
const info = await edudesk.info();
// { apiVersion: 1, appVersion, id, name, version, permissions: [what the teacher allowed], theme: "dark" | "light" }

const courses = await edudesk.courses.list();
// [{ id, code, name, term, master, archived }]
const units = await edudesk.courses.units(courseId);
// [{ id, title, chapters: [{ id, title }] }]
const outcomes = await edudesk.courses.outcomes(courseId);
// [{ id, code, text }]

const lessons = await edudesk.lessons.list(courseId);
// [{ id, title, status, date, minutes, unitId, unit, chapterId, chapter }]
const lesson = await edudesk.lessons.get(lessonId);
// { id, courseId, title, status, date, minutes,
//   objectives: [{ text, bloom, outcomeId }], sections: [{ kind, title, text }],
//   timeline: [{ kind, title, minutes }] }

const added = await edudesk.lessons.create({
  courseId, unitId, chapterId,            // unit and chapter optional
  title: "Review lesson",                 // required, at most 200 characters
  minutes: 50,                            // optional, 5–600; the course's class length by default
  objectives: ["Recall the key ideas"],   // optional, at most 20
  sections: { activities: "Quiz, then pairs explain one idea each." },
  // section kinds: preparation, introduction, content, activities, assessment, homework
});
// { lessonId, courseId, title }; the lesson is a draft, and the teacher is told

await edudesk.storage.set("course", courseId);   // any JSON value
const v = await edudesk.storage.get("course");   // null when not set
await edudesk.storage.delete("course");
const keys = await edudesk.storage.keys();

await edudesk.notify("Added a draft lesson.", "success");   // tone: info, success, warning
edudesk.onTheme((theme) => { /* "dark" or "light" */ });
```

**Rate limits.** 40 requests at once, then 20 a second; adding lessons 5 at once, then one every 6 seconds; messages 3, then one every 10 seconds. A refused request has the code `rate_limited`: wait a moment and try again (the example's `ask` helper does this).

**Theme.** EduDesk sets `data-theme="dark"` or `"light"` on your `<html>` and these CSS variables, and updates them when the teacher switches: `--ed-bg-app`, `--ed-bg-surface`, `--ed-bg-surface-2`, `--ed-border`, `--ed-text`, `--ed-text-muted`, `--ed-accent`, `--ed-accent-fg`, `--ed-success`, `--ed-warning`, `--ed-danger`. Use them with fallbacks: `color: var(--ed-text, #eee)`.

**What does not work** (on purpose): `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, WebRTC, workers, frames, pop-ups, forms, `localStorage`, `indexedDB` and cookies, `eval`, inline scripts. Use `edudesk.storage` to keep data. A plugin is one page: if it navigates anywhere, EduDesk stops it. What the sandbox blocked is listed in the plugin's Activity.

## 5. Try it, pack it, sign it

**While writing it**, turn on Developer mode (Plugins → Safety) and use **Install from a folder…**. Install the folder again after a change: the same version replaces the files, and what the teacher allowed and stored is kept.

**Pack** the folder into a `.edplugin` file with the tool in this repository:

```
cd src-tauri
cargo run --example edplugin -- pack ../path/to/my-plugin my-plugin.edplugin
```

It checks the folder the same way EduDesk does and prints what it packed.

**Sign** it so teachers can install it without Developer mode. Make a key once and keep the secret file private and backed up:

```
cargo run --example edplugin -- keygen my-signing-key.txt
cargo run --example edplugin -- pack ../path/to/my-plugin my-plugin.edplugin --key my-signing-key.txt
```

The signature (`signature.json`, ed25519) covers every file. EduDesk shows the key's fingerprint at install and **remembers it**: later versions must be signed with the same key, or the update is refused. A lost key means teachers must remove the plugin and install the new one. A plugin changed after it was signed is refused.

| Shown as | When |
|---|---|
| **Verified** | Signed by a key EduDesk ships with. There are none: EduDesk comes with no library and vouches for no publisher (ADR 0016 §2). A plugin from a community library keeps its own trust level; the library's signature says where it came from, not who made it. |
| **Signed** | Signed by a key EduDesk does not know. Installs normally; the key is pinned. |
| **Unsigned** | Not signed. Installs and runs only with Developer mode on. |

## 6. What EduDesk checks

At install: the manifest, the id, version and paths, the file types and sizes, the signature, frame tags in pages, and (for an update) the id and the signing key. While running: every file is checked against the size and SHA-256 recorded at install each time it is loaded (a changed file is not loaded); every request is checked against what the teacher allowed, the rate limits, Developer mode and the switch that turns all plugins off; and every request is listed in the plugin's Activity (what was asked and what happened, never the data).
