import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { substituteApi } from "@/core/substitute/api";
import type { Packet, PacketContent, RosterOptions } from "@/core/substitute/types";
import { showToast } from "@/shell/Toasts";

export interface PacketDraft { title: string; date: string; content: PacketContent; roster: RosterOptions }
export type Status = "saved" | "dirty" | "saving" | "error";

/**
 * A packet being edited: changes are saved shortly after typing stops, and when the editor
 * closes. A packet changed elsewhere is not overwritten: it is reloaded with a message.
 */
export function usePacketDraft(id: string, onChanged: () => void) {
  const [saved, setSaved] = useState<Packet | null>(null);
  const [draft, setDraft] = useState<PacketDraft | null>(null);
  const [status, setStatus] = useState<Status>("saved");
  const [error, setError] = useState<string | null>(null);
  const savedRef = useRef<Packet | null>(null);
  const draftRef = useRef<PacketDraft | null>(null);
  const sentRef = useRef("");
  const timer = useRef<number | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(async () => {
    try {
      const p = await substituteApi.get(id);
      const d = { title: p.title, date: p.date, content: p.content, roster: p.roster };
      savedRef.current = p;
      draftRef.current = d;
      sentRef.current = JSON.stringify(d);
      setSaved(p);
      setDraft(d);
      setStatus("saved");
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async () => {
    if (inflight.current) await inflight.current;
    const base = savedRef.current;
    const d = draftRef.current;
    if (!base || !d) return;
    const json = JSON.stringify(d);
    if (json === sentRef.current) {
      setStatus("saved");
      return;
    }
    if (!d.title.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) {
      // Not saved until it has a title and a date; the form says what is missing.
      setStatus("dirty");
      return;
    }
    setStatus("saving");
    const p = (async () => {
      try {
        const next = await track(() => substituteApi.save(id, base.revision, d));
        savedRef.current = next;
        sentRef.current = json;
        setSaved(next);
        setError(null);
        setStatus(draftRef.current === d ? "saved" : "dirty");
        changed.current();
      } catch (e) {
        if ((e as { code?: string })?.code === "conflict") {
          showToast({ message: errorMessage(e) });
          await load();
        } else {
          setStatus("error");
          setError(errorMessage(e));
        }
      }
    })();
    inflight.current = p;
    await p;
    inflight.current = null;
    if (draftRef.current && JSON.stringify(draftRef.current) !== sentRef.current && savedRef.current) schedule();
  }, [id, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const schedule = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void save();
    }, 700);
  };

  const update = useCallback((fn: (d: PacketDraft) => PacketDraft) => {
    const cur = draftRef.current;
    if (!cur) return;
    const next = fn(cur);
    draftRef.current = next;
    setDraft(next);
    setStatus("dirty");
    schedule();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = useCallback(async () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    await save();
  }, [save]);

  // Leaving the packet saves what is pending.
  useEffect(() => () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      void save();
    }
  }, [save]);

  return { saved, draft, status, error, update, flush };
}
