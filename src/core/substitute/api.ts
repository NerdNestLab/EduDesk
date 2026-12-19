import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { today } from "@/core/students/store";
import type { ExportDocument, ExportFormat } from "@/core/export/document";
import { lessonDay } from "@/core/calendar/agenda";
import { classesOn, defaultRoster, emptyContent, packetCourses, packetTitle } from "./logic";
import { INFO_SECTIONS, type InfoSection, type NewPacket, type Packet, type PacketMeta, type PacketPatch, type RosterInfo, type RosterOptions, type SubstituteInfo } from "./types";

/** Typed wrappers around src-tauri/src/substitute/commands.rs. */
const desktop = {
  info: () => invoke<SubstituteInfo>("substitute_info_get"),
  saveInfo: (sections: InfoSection[], baseUpdatedAt: string) => invoke<SubstituteInfo>("substitute_info_save", { sections, baseUpdatedAt }),
  list: () => invoke<PacketMeta[]>("substitute_packets_list"),
  get: (id: string) => invoke<Packet>("substitute_packet_get", { id }),
  create: (packet: NewPacket) => invoke<Packet>("substitute_packet_create", { packet }),
  save: (id: string, baseRevision: number, patch: PacketPatch) => invoke<Packet>("substitute_packet_save", { id, baseRevision, patch }),
  duplicate: (id: string, date: string) => invoke<Packet>("substitute_packet_duplicate", { id, date }),
  /** A sample packet for the sample course; 0 when there is none to make or one exists. */
  addSamples: () => invoke<number>("substitute_add_samples"),
  /** Student counts per course (refused while EduDesk is locked). */
  rosterInfo: (courseIds: string[]) => invoke<RosterInfo[]>("substitute_roster_info", { courseIds }),
  /** Names in `document` are hidden, then the class lists in `roster` are added. */
  exportPacket: (document: ExportDocument, roster: RosterOptions, format: ExportFormat, defaultName: string) =>
    invoke<{ name: string; path: string } | null>("substitute_export", { document, roster, format, defaultName }),
};

// ───────────── browser preview: kept in memory (nothing is saved) ─────────────

const store = new Map<string, Packet & { deleted?: boolean }>();
let info: SubstituteInfo = { sections: INFO_SECTIONS.map((s) => ({ key: s.key, title: s.title, text: "" })), updatedAt: "" };
const now = () => new Date().toISOString();
const rid = () => `sub_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;
const strip = ({ content: _c, roster: _r, deleted: _d, ...meta }: Packet & { deleted?: boolean }): PacketMeta => meta;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

function tidy(p: Packet): Packet {
  if (!p.title.trim()) throw { code: "validation", message: "a packet needs a title" };
  if (!isDay(p.date)) throw { code: "validation", message: `${p.date} is not a date (YYYY-MM-DD)` };
  const c = p.content;
  const content = {
    ...c,
    message: c.message.trim(),
    alsoToday: c.alsoToday.trim(),
    spareTime: c.spareTime.trim(),
    classes: c.classes.map((x) => ({ ...x, title: x.title.trim(), location: x.location.trim(), instructions: x.instructions.trim() })),
    infoKeys: [...new Set(c.infoKeys.filter((k) => INFO_SECTIONS.some((s) => s.key === k)))],
  };
  return { ...p, title: p.title.trim(), content, roster: { ...p.roster, courses: [...new Set(p.roster.courses)] }, classes: content.classes.filter((x) => x.include).length };
}

const preview: typeof desktop = {
  info: async () => structuredClone(info),
  saveInfo: async (sections, base) => {
    if (base !== info.updatedAt) throw { code: "conflict", message: "The school information was changed elsewhere. It has been reloaded; make your change again." };
    info = {
      sections: INFO_SECTIONS.map((s) => ({ key: s.key, title: s.title, text: sections.find((x) => x.key === s.key)?.text.trim() ?? "" })),
      updatedAt: now(),
    };
    return structuredClone(info);
  },
  list: async () =>
    [...store.values()].filter((p) => !p.deleted).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).map(strip),
  get: async (id) => {
    const p = store.get(id);
    if (!p || p.deleted) throw { code: "not_found", message: "that packet no longer exists" };
    const { deleted: _d, ...rest } = p;
    return structuredClone(rest);
  },
  create: async (input) => {
    const p = tidy({
      id: rid(), title: input.title, date: input.date, classes: 0, revision: 1, isSample: false,
      createdAt: now(), updatedAt: now(), content: structuredClone(input.content), roster: structuredClone(input.roster),
    });
    store.set(p.id, p);
    return structuredClone(p);
  },
  save: async (id, base, patch) => {
    const old = store.get(id);
    if (!old || old.deleted) throw { code: "not_found", message: "that packet no longer exists" };
    if (old.revision !== base) throw { code: "conflict", message: "This packet was changed elsewhere. It has been reloaded; make your change again." };
    const p = tidy({ ...old, ...structuredClone(patch), revision: old.revision + 1, updatedAt: now() });
    store.set(id, p);
    return structuredClone(p);
  },
  duplicate: async (id, date) => {
    const p = await preview.get(id);
    const title = p.title.includes(p.date) ? p.title.replace(p.date, date) : `${p.title} (copy)`;
    return preview.create({ title, date, content: p.content, roster: p.roster });
  },
  addSamples: async () => {
    if ([...store.values()].some((p) => p.isSample)) return 0;
    const ws = useWorkspace.getState();
    const dated = ws.lessons.filter((l) => l.date).map((l) => lessonDay(l)!).sort();
    const day = dated.find((d) => d >= today()) ?? dated[dated.length - 1];
    if (!day) return 0;
    const classes = classesOn(day, ws).map((c) => ({
      ...c,
      instructions: "Take the register at the start. Follow the lesson plan below; the slides are on the desktop of the classroom computer. Collect the exit tickets and leave them on my desk.",
    }));
    const content = {
      ...emptyContent(),
      message: "Thank you for covering my classes today. The students know the routines well; the plan below is ready to teach. If anything is unclear, the department office can help.",
      classes,
      alsoToday: "Break duty, 10:30–10:50, at the front entrance.",
      spareTime: "Students can start the reading for next lesson, or review the week's vocabulary in pairs.",
    };
    const p = await preview.create({ title: packetTitle(day), date: day, content, roster: defaultRoster(packetCourses(content)) });
    store.get(p.id)!.isSample = true;
    return 1;
  },
  rosterInfo: async () => [],
  exportPacket: async () => {
    throw { code: "unavailable", message: "Exporting works in the desktop app." };
  },
};

export const substituteApi = isDesktop ? desktop : preview;

/** Browser preview: move a packet to the (pretend) Trash, and back. */
export function previewTrashPacket(id: string, deleted: boolean) {
  const p = store.get(id);
  if (p) p.deleted = deleted;
}
