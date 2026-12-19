import { create } from "zustand";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { lockApi, studentsApi, type LockStatus, type Student } from "./api";

/**
 * Student records in memory while a student screen is open. Loaded on demand (never at
 * start-up), and dropped as soon as EduDesk locks.
 */
interface StudentsState {
  students: Student[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  lock: LockStatus;
  load: (force?: boolean) => Promise<void>;
  /** Replace or add one student after a save. */
  put: (s: Student) => void;
  remove: (ids: string[]) => void;
  save: (s: Student) => Promise<Student>;
  refreshLock: () => Promise<LockStatus>;
  lockNow: () => Promise<void>;
  unlock: (secret: string) => Promise<boolean>;
}

const beforeLock: Array<() => Promise<void>> = [];

/**
 * Run `fn` before EduDesk locks (by hand or after the idle time): screens holding student
 * records save what is waiting and drop them. Errors do not stop the lock.
 */
export function onBeforeLock(fn: () => Promise<void>) {
  beforeLock.push(fn);
}

export const useStudents = create<StudentsState>((set, get) => ({
  students: [],
  loaded: false,
  loading: false,
  error: null,
  lock: { enabled: false, locked: false, idleMinutes: 0 },

  load: async (force = false) => {
    if (!isDesktop) return;
    if (get().loading || (get().loaded && !force) || get().lock.locked) return;
    set({ loading: true, error: null });
    try {
      const students = await studentsApi.list();
      set({ students, loaded: true, loading: false });
    } catch (e) {
      set({ loading: false, error: errorMessage(e) });
    }
  },

  put: (s) =>
    set((st) => ({
      students: st.students.some((x) => x.id === s.id) ? st.students.map((x) => (x.id === s.id ? s : x)) : [...st.students, s],
    })),

  remove: (ids) => set((st) => ({ students: st.students.filter((s) => !ids.includes(s.id)) })),

  save: async (s) => {
    const saved = await track(() => studentsApi.save(s));
    get().put(saved);
    return saved;
  },

  refreshLock: async () => {
    if (!isDesktop) return get().lock;
    const lock = await lockApi.status();
    set({ lock });
    if (lock.locked) {
      set({ students: [], loaded: false });
      await Promise.allSettled(beforeLock.map((fn) => fn()));
    }
    return lock;
  },

  lockNow: async () => {
    if (!isDesktop) return;
    // Without a passphrase nothing locks, so nothing is dropped.
    if (get().lock.enabled) await Promise.allSettled(beforeLock.map((fn) => fn()));
    const lock = await lockApi.now();
    set({ lock, ...(lock.locked ? { students: [], loaded: false } : {}) });
  },

  unlock: async (secret) => {
    const ok = await lockApi.unlock(secret);
    if (ok) await get().refreshLock();
    return ok;
  },
}));

/** Today as YYYY-MM-DD in local time. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
