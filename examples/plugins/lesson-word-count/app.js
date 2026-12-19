// Lesson word count: an example EduDesk plugin (docs/plugins.md).
// `edudesk` is provided by EduDesk; every call returns a promise.
"use strict";

const $ = (sel) => document.querySelector(sel);
const wordsIn = (text) => (String(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Requests are rate-limited; wait and try again when EduDesk says "too many". */
async function ask(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (e.code !== "rate_limited" || i > 20) throw e;
      await pause(250);
    }
  }
}

function say(text) {
  $("#message").textContent = text;
}

function cell(row, text, cls) {
  const td = document.createElement("td");
  td.textContent = text;
  if (cls) td.className = cls;
  row.appendChild(td);
}

async function showCourse(courseId, can) {
  const body = $("#lessons tbody");
  body.replaceChildren();
  $("#lessons").hidden = true;
  if (!courseId) return;
  say("Counting…");
  const lessons = await ask(() => edudesk.lessons.list(courseId));
  let total = 0;
  for (const l of lessons) {
    const full = await ask(() => edudesk.lessons.get(l.id));
    const text = [full.title, ...full.objectives.map((o) => o.text), ...full.sections.map((s) => s.text)].join(" ");
    const n = wordsIn(text);
    total += n;
    const row = document.createElement("tr");
    cell(row, l.title);
    cell(row, l.unit || "");
    cell(row, l.status);
    cell(row, n.toLocaleString(), "num");
    cell(row, `${Math.max(1, Math.round(n / 200))} min`, "num");
    body.appendChild(row);
  }
  $("#total-words").textContent = total.toLocaleString();
  $("#total-minutes").textContent = `${Math.round(total / 200)} min`;
  $("#lessons").hidden = lessons.length === 0;
  say(lessons.length ? "" : "This course has no lessons yet.");
  $("#write").hidden = !can("lessons:write");
}

async function main() {
  const info = await edudesk.info();
  const can = (p) => info.permissions.includes(p);
  if (!can("courses:read") || !can("lessons:read")) {
    say("Allow “See your courses” and “Read your lessons” in this plugin's Permissions to count words.");
    return;
  }
  const courses = (await ask(() => edudesk.courses.list())).filter((c) => !c.archived);
  const select = $("#course");
  for (const c of courses) {
    const o = document.createElement("option");
    o.value = c.id;
    o.textContent = [c.code, c.name].filter(Boolean).join(" ") + (c.term ? ` (${c.term})` : c.master ? " (master)" : "");
    select.appendChild(o);
  }
  const remembered = can("storage") ? await ask(() => edudesk.storage.get("course")) : null;
  if (remembered && courses.some((c) => c.id === remembered)) select.value = remembered;
  select.addEventListener("change", async () => {
    if (can("storage")) await ask(() => edudesk.storage.set("course", select.value));
    await showCourse(select.value, can);
  });
  $("#add-review").addEventListener("click", async () => {
    const units = await ask(() => edudesk.courses.units(select.value));
    try {
      await edudesk.lessons.create({
        courseId: select.value,
        unitId: units[0] ? units[0].id : null,
        title: "Review lesson",
        objectives: ["Recall the key ideas of the unit"],
        sections: { activities: "Quick quiz, then pairs explain one idea each to the class." },
      });
      if (can("notifications")) await edudesk.notify("Added a draft review lesson.", "success");
      await showCourse(select.value, can);
    } catch (e) {
      say(e.message);
    }
  });
  if (!courses.length) say("You have no courses yet.");
  await showCourse(select.value, can);
}

main().catch((e) => say(`Something went wrong: ${e.message}`));
