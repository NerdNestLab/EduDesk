/** Mirrors src-tauri/src/substitute/mod.rs (camelCase over the wire). */

export type InfoKey = "arrival" | "routines" | "behaviour" | "emergency" | "contacts" | "technology";

export const INFO_SECTIONS: Array<{ key: InfoKey; title: string; hint: string }> = [
  { key: "arrival", title: "Arrival, keys and where things are", hint: "Where to sign in, which keys, where the plans and materials are." },
  { key: "routines", title: "Daily routines", hint: "Bell times, how lessons start and end, toilet passes, phones." },
  { key: "behaviour", title: "Behaviour expectations", hint: "Class rules, what to do when a student is disruptive, who to send for." },
  { key: "emergency", title: "Emergency procedures", hint: "Fire exits, lockdown, first aid, where the emergency folder is." },
  { key: "contacts", title: "Who to ask for help", hint: "Office, department colleagues, a helpful student role. Roles and extensions, not private numbers." },
  { key: "technology", title: "Technology (no passwords)", hint: "Projector, sign-in for substitutes, where the slides are. Never write passwords here." },
];

export interface InfoSection { key: InfoKey; title: string; text: string }
export interface SubstituteInfo { sections: InfoSection[]; updatedAt: string }

export interface PacketClass {
  /** `event:<id>:<date>` for a calendar class, `lesson:<id>` for a lesson on its own, or a new id. */
  key: string;
  courseId: string | null;
  lessonId: string | null;
  start: string | null;
  end: string | null;
  title: string;
  location: string;
  instructions: string;
  include: boolean;
}

export interface PacketContent {
  message: string;
  classes: PacketClass[];
  alsoToday: string;
  spareTime: string;
  infoKeys: InfoKey[];
  fullLessons: boolean;
}

export type NameStyle = "preferred_family" | "preferred_initial" | "full";
export const NAME_STYLES: Array<{ id: NameStyle; label: string; example: string }> = [
  { id: "preferred_family", label: "First name and family name", example: "Sam Lee" },
  { id: "preferred_initial", label: "First name and initial", example: "Sam L." },
  { id: "full", label: "Full name with preferred name", example: "Samuel Lee (“Sam”)" },
];

export interface RosterOptions {
  courses: string[];
  names: NameStyle;
  pronouns: boolean;
  groupSet: string | null;
  register: boolean;
  support: boolean;
}

export interface PacketMeta {
  id: string;
  title: string;
  date: string;
  /** Classes included in the packet. */
  classes: number;
  revision: number;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Packet extends PacketMeta {
  content: PacketContent;
  roster: RosterOptions;
}

export interface NewPacket {
  title: string;
  date: string;
  content: PacketContent;
  roster: RosterOptions;
}

export interface PacketPatch {
  title?: string;
  date?: string;
  content?: PacketContent;
  roster?: RosterOptions;
}

/** Counts per course for the class-list options; never a name. */
export interface RosterInfo {
  courseId: string;
  students: number;
  withSupportNotes: number;
  withPronouns: number;
  groupSets: string[];
}
