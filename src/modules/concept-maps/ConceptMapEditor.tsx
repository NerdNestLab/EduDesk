import clsx from "clsx";
import {
  ArrowLeft, ArrowLeftRight, FileDown, LayoutGrid, Link2, LoaderCircle, Maximize, Plus, Redo2, Trash2, Undo2, Workflow, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, EmptyState, Field, IconButton, inputCls, textareaClass, Toggle } from "@/components/ui";
import { conceptMapsApi, previewTrashMap } from "@/core/conceptmaps/api";
import {
  autoLayout, bounds, connect, edgeEnds, FONT, KIND_STYLE, labelWidth, makeNode, mapSvg, nodeColors, nodeSize, removeItems, svgToPng, SWATCHES, wrapLabel,
} from "@/core/conceptmaps/graph";
import type { MapEdge, MapFull, MapInput, MapNode, NodeKind } from "@/core/conceptmaps/types";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { defaultPaper, safeFileName, type Paper } from "@/core/export/document";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";

type Doc = MapInput;
type Selection = { kind: "node" | "edge"; id: string } | null;
type Drag =
  | { type: "node"; id: string; from: Doc; dx: number; dy: number; sx: number; sy: number; moved: boolean }
  | { type: "pan"; sx: number; sy: number; tx: number; ty: number }
  | { type: "link"; from: string; x: number; y: number };

const PHRASES = ["is a", "is part of", "includes", "is made of", "leads to", "causes", "requires", "produces", "is an example of", "is used for", "depends on", "contrasts with"];

/** The map being edited: whole-map saves shortly after a change, Undo and Redo of every edit. */
function useMapDoc(id: string) {
  const [saved, setSaved] = useState<MapFull | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [status, setStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const docRef = useRef<Doc | null>(null);
  const savedRef = useRef<MapFull | null>(null);
  const sent = useRef("");
  const past = useRef<Doc[]>([]);
  const future = useRef<Doc[]>([]);
  const lastKey = useRef<{ key: string; at: number } | null>(null);
  const timer = useRef<number | null>(null);
  const inflight = useRef<Promise<void> | null>(null);

  const load = useCallback(async () => {
    try {
      const m = await conceptMapsApi.get(id);
      const d: Doc = { title: m.title, description: m.description, courseId: m.courseId, curriculumNodeId: m.curriculumNodeId, nodes: m.nodes, edges: m.edges };
      savedRef.current = m;
      docRef.current = d;
      sent.current = JSON.stringify(d);
      past.current = [];
      future.current = [];
      setCounts({ undo: 0, redo: 0 });
      setSaved(m);
      setDoc(d);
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
    const d = docRef.current;
    if (!base || !d) return;
    const json = JSON.stringify(d);
    if (json === sent.current) {
      setStatus("saved");
      return;
    }
    if (!d.title.trim()) {
      setStatus("error");
      setError("Give the map a title to save it.");
      return;
    }
    setStatus("saving");
    const p = (async () => {
      try {
        const m = await track(() => conceptMapsApi.save(id, base.revision, d));
        savedRef.current = m;
        sent.current = json;
        setSaved(m);
        setError(null);
        setStatus(docRef.current === d ? "saved" : "dirty");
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
    if (docRef.current && JSON.stringify(docRef.current) !== sent.current) schedule();
  }, [id, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const schedule = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = null; void save(); }, 800);
  };

  /** Show a change without an Undo step (while dragging). */
  const live = useCallback((next: Doc) => {
    docRef.current = next;
    setDoc(next);
    setStatus("dirty");
    schedule();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** A change with an Undo step. Changes with the same `key` close together (typing) make one step. */
  const apply = useCallback((next: Doc, opts: { key?: string; from?: Doc } = {}) => {
    const prev = opts.from ?? docRef.current;
    if (!prev) return;
    const same = opts.key && lastKey.current?.key === opts.key && Date.now() - lastKey.current.at < 1500;
    if (!same) {
      past.current = [...past.current.slice(-99), prev];
      future.current = [];
    }
    lastKey.current = opts.key ? { key: opts.key, at: Date.now() } : null;
    setCounts({ undo: past.current.length, redo: 0 });
    live(next);
  }, [live]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev || !docRef.current) return;
    future.current.push(docRef.current);
    lastKey.current = null;
    setCounts({ undo: past.current.length, redo: future.current.length });
    live(prev);
  }, [live]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next || !docRef.current) return;
    past.current.push(docRef.current);
    lastKey.current = null;
    setCounts({ undo: past.current.length, redo: future.current.length });
    live(next);
  }, [live]);

  const flush = useCallback(async () => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    await save();
  }, [save]);
  useEffect(() => () => {
    if (timer.current) { window.clearTimeout(timer.current); void save(); }
  }, [save]);

  return { saved, doc, docRef, status, error, apply, live, undo, redo, counts, flush };
}

export function ConceptMapEditor({ id }: { id: string }) {
  const navigate = useUI((s) => s.navigate);
  const m = useMapDoc(id);
  const { doc, docRef, apply, live } = m;
  const [sel, setSel] = useState<Selection>(null);
  const [connecting, setConnecting] = useState<string | null | false>(false); // false: off; null: pick the first concept
  const [view, setView] = useState({ tx: 0, ty: 0, k: 1 });
  const [drag, setDrag] = useState<Drag | null>(null);
  const [exporting, setExporting] = useState(false);
  /** Put the cursor in the inspector's name or phrase box for this concept or link (once). */
  const [focusReq, setFocusReq] = useState<{ id: string; n: number } | null>(null);
  const askFocus = (target: string) => setFocusReq({ id: target, n: Date.now() });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fitted = useRef(false);

  const byId = useMemo(() => new Map((doc?.nodes ?? []).map((n) => [n.id, n])), [doc?.nodes]);
  const toWorld = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: (clientX - r.left - view.tx) / view.k, y: (clientY - r.top - view.ty) / view.k };
  };

  const fit = useCallback(() => {
    const el = svgRef.current;
    const d = docRef.current;
    if (!el || !d) return;
    const r = el.getBoundingClientRect();
    if (!d.nodes.length) { setView({ tx: 0, ty: 0, k: 1 }); return; }
    const b = bounds(d.nodes);
    const k = Math.min(1.5, Math.max(0.2, Math.min((r.width - 60) / Math.max(1, b.w), (r.height - 60) / Math.max(1, b.h))));
    setView({ k, tx: (r.width - b.w * k) / 2 - b.x * k, ty: (r.height - b.h * k) / 2 - b.y * k });
  }, [docRef]);
  useEffect(() => {
    if (doc && !fitted.current) {
      fitted.current = true;
      requestAnimationFrame(fit);
    }
  }, [doc, fit]);

  // Selection that no longer exists (after Undo) is cleared.
  useEffect(() => {
    if (!sel || !doc) return;
    const ok = sel.kind === "node" ? doc.nodes.some((n) => n.id === sel.id) : doc.edges.some((e) => e.id === sel.id);
    if (!ok) setSel(null);
  }, [doc, sel]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = cx ?? r.width / 2;
    const py = cy ?? r.height / 2;
    setView((v) => {
      const k = Math.min(3, Math.max(0.15, v.k * factor));
      return { k, tx: px - ((px - v.tx) * k) / v.k, ty: py - ((py - v.ty) * k) / v.k };
    });
  }, []);
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, tx: v.tx - e.deltaX }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, doc === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const addNode = (at?: { x: number; y: number }) => {
    const d = docRef.current;
    if (!d) return;
    if (d.nodes.length >= 500) { showToast({ message: "A map holds at most 500 concepts." }); return; }
    let p = at;
    if (!p) {
      const r = svgRef.current!.getBoundingClientRect();
      p = toWorld(r.left + r.width / 2, r.top + r.height / 2);
      // Not on top of another concept.
      while (d.nodes.some((n) => Math.abs(n.x - p!.x) < 30 && Math.abs(n.y - p!.y) < 30)) p = { x: p.x + 40, y: p.y + 40 };
    }
    const n = makeNode(p);
    apply({ ...d, nodes: [...d.nodes, n] });
    setSel({ kind: "node", id: n.id });
    askFocus(n.id);
  };

  const link = (from: string, to: string) => {
    const d = docRef.current;
    if (!d) return;
    const r = connect(d.nodes, d.edges, from, to);
    if ("error" in r) { showToast({ message: r.error }); return; }
    apply({ ...d, edges: [...d.edges, r.edge] });
    setSel({ kind: "edge", id: r.edge.id });
    askFocus(r.edge.id);
  };

  const remove = () => {
    const d = docRef.current;
    if (!d || !sel) return;
    const r = removeItems(d.nodes, d.edges, new Set(sel.kind === "node" ? [sel.id] : []), new Set(sel.kind === "edge" ? [sel.id] : []));
    apply({ ...d, ...r });
    setSel(null);
  };

  const layout = () => {
    const d = docRef.current;
    if (!d?.nodes.length) return;
    apply({ ...d, nodes: autoLayout(d.nodes, d.edges) });
    requestAnimationFrame(fit);
  };

  const updateNode = (nid: string, patch: Partial<MapNode>, key?: string) => {
    const d = docRef.current;
    if (!d) return;
    apply({ ...d, nodes: d.nodes.map((n) => (n.id === nid ? { ...n, ...patch } : n)) }, { key });
  };
  const updateEdge = (eid: string, patch: Partial<MapEdge>, key?: string) => {
    const d = docRef.current;
    if (!d) return;
    apply({ ...d, edges: d.edges.map((e) => (e.id === eid ? { ...e, ...patch } : e)) }, { key });
  };

  // Keyboard: Delete, Undo/Redo, arrows to nudge, Escape. Not while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) m.redo(); else m.undo(); }
      else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); m.redo(); }
      else if ((e.key === "Delete" || e.key === "Backspace") && sel) { e.preventDefault(); remove(); }
      else if (e.key === "Escape") { setSel(null); setConnecting(false); }
      else if (sel?.kind === "node" && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 10;
        const n = byId.get(sel.id);
        if (!n) return;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        updateNode(n.id, { x: n.x + dx, y: n.y + dy }, `nudge-${n.id}`);
      } else if (e.key === "Enter" && sel) { e.preventDefault(); askFocus(sel.id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // every render: the handlers read the current selection

  // ── pointer handling ──
  const nodeAt = (p: { x: number; y: number }) =>
    [...(docRef.current?.nodes ?? [])].reverse().find((n) => {
      const s = nodeSize(n);
      return Math.abs(p.x - n.x) <= s.w / 2 && Math.abs(p.y - n.y) <= s.h / 2;
    });

  const onNodeDown = (e: ReactPointerEvent, n: MapNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    if (connecting !== false) {
      if (connecting === null) setConnecting(n.id);
      else { link(connecting, n.id); setConnecting(false); }
      return;
    }
    setSel({ kind: "node", id: n.id });
    const p = toWorld(e.clientX, e.clientY);
    setDrag({ type: "node", id: n.id, from: docRef.current!, dx: p.x - n.x, dy: p.y - n.y, sx: e.clientX, sy: e.clientY, moved: false });
  };
  const onHandleDown = (e: ReactPointerEvent, n: MapNode) => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    const p = toWorld(e.clientX, e.clientY);
    setDrag({ type: "link", from: n.id, x: p.x, y: p.y });
  };
  const onBackgroundDown = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    svgRef.current?.setPointerCapture(e.pointerId);
    setSel(null);
    if (connecting) setConnecting(null);
    setDrag({ type: "pan", sx: e.clientX, sy: e.clientY, tx: view.tx, ty: view.ty });
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    if (drag.type === "pan") setView((v) => ({ ...v, tx: drag.tx + e.clientX - drag.sx, ty: drag.ty + e.clientY - drag.sy }));
    else if (drag.type === "link") { const p = toWorld(e.clientX, e.clientY); setDrag({ ...drag, x: p.x, y: p.y }); }
    else {
      if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 3) return;
      const p = toWorld(e.clientX, e.clientY);
      const d = docRef.current!;
      live({ ...d, nodes: d.nodes.map((n) => (n.id === drag.id ? { ...n, x: Math.round(p.x - drag.dx), y: Math.round(p.y - drag.dy) } : n)) });
      if (!drag.moved) setDrag({ ...drag, moved: true });
    }
  };
  const onUp = (e: ReactPointerEvent) => {
    if (drag?.type === "node" && drag.moved) apply(docRef.current!, { from: drag.from });
    if (drag?.type === "link") {
      const target = nodeAt(toWorld(e.clientX, e.clientY));
      if (target && target.id !== drag.from) link(drag.from, target.id);
    }
    setDrag(null);
  };

  if (m.error && !m.saved) {
    return <div className="p-8"><EmptyState icon={Workflow} title="This map could not be opened" action={<Button onClick={() => navigate("concept-maps")}>All maps</Button>}>{m.error}</EmptyState></div>;
  }
  if (!doc || !m.saved) return <div className="flex items-center gap-2 p-8 text-[13px] text-muted"><LoaderCircle size={15} className="animate-spin" />Opening…</div>;

  const selNode = sel?.kind === "node" ? byId.get(sel.id) : undefined;
  const selEdge = sel?.kind === "edge" ? doc.edges.find((e) => e.id === sel.id) : undefined;
  const linkFrom = drag?.type === "link" ? byId.get(drag.from) : undefined;

  const trash = async () => {
    try {
      await m.flush();
      if (isDesktop) await track(() => api.trash("concept_map", id));
      else previewTrashMap(id, true);
      navigate("concept-maps");
      showToast({
        message: `Moved "${doc.title}" to the Trash.`,
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              if (isDesktop) await track(() => api.trashRestore("concept_map", id));
              else previewTrashMap(id, false);
              navigate("concept-maps", { mapId: id });
            })().catch((err) => showToast({ message: errorMessage(err) }));
          },
        },
      });
    } catch (err) {
      showToast({ message: errorMessage(err) });
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface px-3 py-2">
        <IconButton icon={ArrowLeft} label="All maps" onClick={() => { void m.flush(); navigate("concept-maps"); }} />
        <div className="mr-2 min-w-0 max-w-[280px] truncate text-[14px] font-semibold text-fg">{doc.title || "Untitled map"}</div>
        <Button size="sm" icon={Plus} onClick={() => addNode()}>Concept</Button>
        <Button size="sm" variant={connecting !== false ? "primary" : "secondary"} icon={Link2} aria-pressed={connecting !== false}
          onClick={() => setConnecting((c) => (c === false ? (selNode ? selNode.id : null) : false))}>
          {connecting === false ? "Link" : connecting === null ? "Click the first concept" : "Click the concept to link to"}
        </Button>
        <Button size="sm" icon={LayoutGrid} disabled={!doc.nodes.length} onClick={layout}>Tidy layout</Button>
        <span className="mx-1 h-5 w-px bg-line" />
        <IconButton icon={Undo2} label="Undo" shortcut="Ctrl Z" disabled={!m.counts.undo} onClick={m.undo} />
        <IconButton icon={Redo2} label="Redo" shortcut="Ctrl Y" disabled={!m.counts.redo} onClick={m.redo} />
        <IconButton icon={ZoomOut} label="Zoom out" onClick={() => zoomAt(1 / 1.2)} />
        <span className="w-10 text-center text-[11px] tabular-nums text-muted">{Math.round(view.k * 100)}%</span>
        <IconButton icon={ZoomIn} label="Zoom in" onClick={() => zoomAt(1.2)} />
        <IconButton icon={Maximize} label="Fit the map" onClick={fit} />
        <div className="flex-1" />
        <span className={clsx("mr-2 text-[11px]", m.status === "error" ? "text-danger" : "text-subtle")} aria-live="polite">
          {m.status === "saving" ? "Saving…" : m.status === "dirty" ? "Changed" : m.status === "error" ? "Not saved" : "Saved"}
        </span>
        <Button size="sm" icon={FileDown} onClick={() => setExporting(true)}>Export</Button>
        <IconButton icon={Trash2} label="Move map to Trash" onClick={() => void trash()} />
      </div>
      {m.error && m.status === "error" && <div className="border-b border-line bg-danger/8 px-4 py-1.5 text-xs text-danger">{m.error}</div>}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 bg-surface-2">
          <svg
            ref={svgRef}
            className={clsx("h-full w-full touch-none select-none", drag?.type === "pan" ? "cursor-grabbing" : connecting !== false ? "cursor-crosshair" : "cursor-default")}
            role="application"
            aria-label={`Concept map ${doc.title}. Double-click to add a concept.`}
            onPointerDown={onBackgroundDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onDoubleClick={(e) => { if (e.target === svgRef.current || (e.target as Element).getAttribute("data-bg")) addNode(toWorld(e.clientX, e.clientY)); }}
          >
            <defs>
              <pattern id="cm-grid" width={24 * view.k} height={24 * view.k} patternUnits="userSpaceOnUse" x={view.tx} y={view.ty}>
                <circle cx={1} cy={1} r={1} className="fill-line" />
              </pattern>
              <marker id="cm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" className="fill-muted" />
              </marker>
              <marker id="cm-arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" className="fill-accent" />
              </marker>
            </defs>
            <rect data-bg="1" width="100%" height="100%" fill="url(#cm-grid)" />
            <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`} fontFamily={FONT}>
              {doc.edges.map((e) => {
                const a = byId.get(e.fromId);
                const b = byId.get(e.toId);
                if (!a || !b) return null;
                const p = edgeEnds(a, b);
                const on = sel?.kind === "edge" && sel.id === e.id;
                const mx = (p.x1 + p.x2) / 2;
                const my = (p.y1 + p.y2) / 2;
                const w = labelWidth(e.label);
                return (
                  <g key={e.id} className="cursor-pointer" onPointerDown={(ev) => { ev.stopPropagation(); setSel({ kind: "edge", id: e.id }); }}
                    onDoubleClick={(ev) => { ev.stopPropagation(); askFocus(e.id); }}>
                    <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke="transparent" strokeWidth={14} />
                    <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} className={on ? "stroke-accent" : "stroke-muted"} strokeWidth={on ? 2.5 : 1.5}
                      markerEnd={e.directed ? `url(#${on ? "cm-arrow-sel" : "cm-arrow"})` : undefined} />
                    {e.label.trim() && (
                      <>
                        <rect x={mx - w / 2} y={my - 9} width={w} height={18} rx={4} className={clsx("fill-surface", on ? "stroke-accent" : "stroke-line")} strokeWidth={1} />
                        <text x={mx} y={my + 4} fontSize={11} className="fill-fg" textAnchor="middle" fontStyle="italic">{e.label}</text>
                      </>
                    )}
                  </g>
                );
              })}
              {linkFrom && drag?.type === "link" && (
                <line x1={linkFrom.x} y1={linkFrom.y} x2={drag.x} y2={drag.y} className="stroke-accent" strokeWidth={2} strokeDasharray="6 4" markerEnd="url(#cm-arrow-sel)" />
              )}
              {doc.nodes.map((n) => {
                const s = nodeSize(n);
                const k = KIND_STYLE[n.kind] ?? KIND_STYLE.concept;
                const c = nodeColors(n);
                const on = sel?.kind === "node" && sel.id === n.id;
                const lines = wrapLabel(n.label);
                const top = n.y - ((lines.length - 1) * 16) / 2 + 5;
                return (
                  <g key={n.id} role="button" tabIndex={0} aria-label={`${KIND_STYLE[n.kind].label}: ${n.label}`} aria-pressed={on}
                    className={clsx("outline-none", connecting !== false ? "cursor-crosshair" : "cursor-move")}
                    onPointerDown={(e) => onNodeDown(e, n)}
                    onDoubleClick={(e) => { e.stopPropagation(); askFocus(n.id); }}
                    onFocus={() => setSel({ kind: "node", id: n.id })}>
                    {(on || connecting === n.id) && (
                      <rect x={n.x - s.w / 2 - 5} y={n.y - s.h / 2 - 5} width={s.w + 10} height={s.h + 10} rx={k.radius + 4} fill="none" className="stroke-accent" strokeWidth={2} strokeDasharray={connecting === n.id ? "5 3" : undefined} />
                    )}
                    <rect x={n.x - s.w / 2} y={n.y - s.h / 2} width={s.w} height={s.h} rx={k.radius} fill={c.fill} fillOpacity={c.fillOpacity} stroke={c.stroke} strokeWidth={1.5} strokeDasharray={k.dashed ? "5 3" : undefined} />
                    {lines.map((line, i) => (
                      <text key={i} x={n.x} y={top + i * 16} fontSize={13} fill={c.text} textAnchor="middle" fontWeight={n.kind === "concept" ? 700 : 400}>{line}</text>
                    ))}
                    {(n.outcomeId || n.resourceIds.length > 0 || n.description) && (
                      <circle cx={n.x + s.w / 2 - 7} cy={n.y - s.h / 2 + 7} r={3} fill={c.stroke}><title>Has a description, outcome or references</title></circle>
                    )}
                    {on && connecting === false && (
                      <g className="cursor-crosshair" onPointerDown={(e) => onHandleDown(e, n)}>
                        <title>Drag to another concept to link them</title>
                        <circle cx={n.x + s.w / 2 + 14} cy={n.y} r={9} className="fill-accent" />
                        <path d={`M${n.x + s.w / 2 + 10} ${n.y}h8m-3 -3l3 3l-3 3`} stroke="#FFFFFF" strokeWidth={1.6} fill="none" />
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
          {doc.nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="rounded-xl border border-dashed border-line bg-surface/90 px-6 py-5 text-center text-[13px] text-muted">
                Double-click anywhere to add a concept, or use <span className="font-medium text-fg">+ Concept</span>.<br />
                Select a concept and drag its arrow to another to link them.
              </div>
            </div>
          )}
        </div>
        <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-line bg-surface p-4">
          {selNode ? (
            <NodeInspector key={selNode.id} node={selNode} doc={doc} focus={focusReq?.id === selNode.id ? focusReq.n : 0} onFocused={() => setFocusReq(null)} onChange={(p, key) => updateNode(selNode.id, p, key)}
              onLink={(to) => link(selNode.id, to)} onDelete={remove} />
          ) : selEdge ? (
            <EdgeInspector key={selEdge.id} edge={selEdge} doc={doc} focus={focusReq?.id === selEdge.id ? focusReq.n : 0} onFocused={() => setFocusReq(null)} onChange={(p, key) => updateEdge(selEdge.id, p, key)} onDelete={remove}
              onReverse={() => updateEdge(selEdge.id, { fromId: selEdge.toId, toId: selEdge.fromId })}
              reverseTaken={doc.edges.some((e) => e.fromId === selEdge.toId && e.toId === selEdge.fromId)} />
          ) : (
            <MapInspector doc={doc} onChange={(p, key) => apply({ ...doc, ...p }, { key })} />
          )}
        </aside>
      </div>
      {exporting && <ExportDialog doc={doc} onClose={() => setExporting(false)} />}
    </div>
  );
}

/** Focus the box when asked (`focus` is a new non-zero number), then report it done. */
function useFocus(focus: number, onFocused: () => void) {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!focus) return;
    ref.current?.focus();
    ref.current?.select();
    onFocused();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  return ref;
}

function NodeInspector({ node, doc, focus, onFocused, onChange, onLink, onDelete }: {
  node: MapNode; doc: Doc; focus: number; onFocused: () => void; onChange: (p: Partial<MapNode>, key?: string) => void; onLink: (to: string) => void; onDelete: () => void;
}) {
  const ref = useFocus(focus, onFocused);
  const course = useWorkspace((s) => s.courses.find((c) => c.id === doc.courseId));
  const resources = useWorkspace((s) => s.resources);
  const [target, setTarget] = useState("");
  const usable = resources.filter((r) => !r.courseId || r.courseId === doc.courseId);
  const others = doc.nodes.filter((n) => n.id !== node.id && !doc.edges.some((e) => e.fromId === node.id && e.toId === n.id));
  return (
    <div className="space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-subtle">Concept</div>
      <Field label="Name">
        <input ref={ref} className={inputCls()} value={node.label} maxLength={200} onChange={(e) => onChange({ label: e.target.value }, `label-${node.id}`)}
          onBlur={() => { if (!node.label.trim()) onChange({ label: "Untitled" }); }} />
      </Field>
      <Field label="Description">
        <textarea className={textareaClass} rows={3} value={node.description} maxLength={4000} onChange={(e) => onChange({ description: e.target.value }, `desc-${node.id}`)} />
      </Field>
      <Field label="Kind">
        <select className={inputCls()} value={node.kind} onChange={(e) => onChange({ kind: e.target.value as NodeKind })}>
          {(Object.keys(KIND_STYLE) as NodeKind[]).map((k) => <option key={k} value={k}>{KIND_STYLE[k].label}</option>)}
        </select>
      </Field>
      <div>
        <div className="mb-1.5 text-xs font-medium text-muted">Colour</div>
        <div className="flex flex-wrap gap-1.5">
          {SWATCHES.map((s) => (
            <button key={s || "kind"} type="button" aria-label={s ? `Colour ${s}` : "The kind's colour"} aria-pressed={node.color === s} onClick={() => onChange({ color: s })}
              className={clsx("h-6 w-6 rounded-full border", node.color === s ? "ring-2 ring-accent ring-offset-1 ring-offset-surface" : "border-line")}
              style={{ background: s || KIND_STYLE[node.kind].fill, borderColor: s || KIND_STYLE[node.kind].stroke }} />
          ))}
        </div>
      </div>
      <Field label="Course outcome" hint={course ? undefined : "Link the map to a course to choose its outcomes."}>
        <select className={inputCls()} value={node.outcomeId ?? ""} disabled={!course} onChange={(e) => onChange({ outcomeId: e.target.value || null })}>
          <option value="">None</option>
          {(course?.outcomes ?? []).map((o) => <option key={o.id} value={o.id}>{o.code ? `${o.code} · ` : ""}{o.text}</option>)}
        </select>
      </Field>
      <div>
        <div className="mb-1.5 text-xs font-medium text-muted">References</div>
        {node.resourceIds.length > 0 && (
          <ul className="mb-2 space-y-1">
            {node.resourceIds.map((rid) => (
              <li key={rid} className="flex items-center gap-1 text-xs text-fg">
                <span className="min-w-0 flex-1 truncate">{resources.find((r) => r.id === rid)?.title ?? "A removed library item"}</span>
                <IconButton icon={X} label="Remove reference" onClick={() => onChange({ resourceIds: node.resourceIds.filter((x) => x !== rid) })} />
              </li>
            ))}
          </ul>
        )}
        <select className={inputCls("text-xs")} value="" disabled={node.resourceIds.length >= 20 || !usable.length}
          onChange={(e) => { if (e.target.value) onChange({ resourceIds: [...node.resourceIds, e.target.value] }); }}>
          <option value="">{usable.length ? "Add from the library…" : "No library items for this course"}</option>
          {usable.filter((r) => !node.resourceIds.includes(r.id)).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      </div>
      <div>
        <div className="mb-1.5 text-xs font-medium text-muted">Link to</div>
        <div className="flex gap-1.5">
          <select className={inputCls("min-w-0 flex-1 text-xs")} value={target} onChange={(e) => setTarget(e.target.value)} disabled={!others.length}>
            <option value="">{others.length ? "Choose a concept…" : "No other concepts"}</option>
            {others.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
          </select>
          <Button size="sm" icon={Link2} disabled={!target} onClick={() => { onLink(target); setTarget(""); }}>Link</Button>
        </div>
      </div>
      <Button size="sm" variant="danger" icon={Trash2} onClick={onDelete}>Delete concept</Button>
      <p className="text-[11px] text-subtle">Arrow keys move it (Shift: 1 px). Delete removes it with its links. Ctrl Z undoes.</p>
    </div>
  );
}

function EdgeInspector({ edge, doc, focus, onFocused, onChange, onReverse, reverseTaken, onDelete }: {
  edge: MapEdge; doc: Doc; focus: number; onFocused: () => void; onChange: (p: Partial<MapEdge>, key?: string) => void; onReverse: () => void; reverseTaken: boolean; onDelete: () => void;
}) {
  const ref = useFocus(focus, onFocused);
  const name = (id: string) => doc.nodes.find((n) => n.id === id)?.label ?? "?";
  return (
    <div className="space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-subtle">Link</div>
      <div className="rounded-lg border border-line bg-surface-2 px-3 py-2 text-[13px] text-fg">
        {name(edge.fromId)} <span className="text-muted">{edge.directed ? "→" : "—"}</span> {name(edge.toId)}
      </div>
      <Field label="Linking phrase" hint="Read it as a sentence: concept, phrase, concept.">
        <input ref={ref} className={inputCls()} list="cm-phrases" value={edge.label} maxLength={200} placeholder="for example: is made of"
          onChange={(e) => onChange({ label: e.target.value }, `edge-${edge.id}`)} />
      </Field>
      <datalist id="cm-phrases">{PHRASES.map((p) => <option key={p} value={p} />)}</datalist>
      <Toggle checked={edge.directed} onChange={(v) => onChange({ directed: v })} label="Arrow (one direction)" />
      <Button size="sm" icon={ArrowLeftRight} disabled={reverseTaken} onClick={onReverse}>Reverse</Button>
      <div><Button size="sm" variant="danger" icon={Trash2} onClick={onDelete}>Delete link</Button></div>
    </div>
  );
}

function MapInspector({ doc, onChange }: { doc: Doc; onChange: (p: Partial<Doc>, key?: string) => void }) {
  const courses = useWorkspace((s) => s.courses);
  const units = useWorkspace((s) => s.units);
  const chapters = useWorkspace((s) => s.chapters);
  const lessons = useWorkspace((s) => s.lessons);
  const items = useMemo(() => {
    if (!doc.courseId) return [];
    const out: Array<{ id: string; label: string }> = [];
    for (const u of units.filter((x) => x.courseId === doc.courseId).sort((a, b) => a.position - b.position)) {
      out.push({ id: u.id, label: `Unit: ${u.title}` });
      for (const c of chapters.filter((x) => x.unitId === u.id).sort((a, b) => a.position - b.position)) out.push({ id: c.id, label: `  Chapter: ${c.title}` });
    }
    for (const l of lessons.filter((x) => x.courseId === doc.courseId)) out.push({ id: l.id, label: `Lesson: ${l.title || "Untitled"}` });
    return out;
  }, [doc.courseId, units, chapters, lessons]);
  return (
    <div className="space-y-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-subtle">Map</div>
      <Field label="Title">
        <input className={inputCls()} value={doc.title} maxLength={200} onChange={(e) => onChange({ title: e.target.value }, "title")} />
      </Field>
      <Field label="Description">
        <textarea className={textareaClass} rows={3} value={doc.description} maxLength={4000} onChange={(e) => onChange({ description: e.target.value }, "description")} />
      </Field>
      <Field label="Course">
        <select className={inputCls()} value={doc.courseId ?? ""}
          onChange={(e) => onChange({ courseId: e.target.value || null, curriculumNodeId: null, nodes: doc.nodes.map((n) => ({ ...n, outcomeId: null })) })}>
          <option value="">No course</option>
          {courses.filter((c) => !c.archived || c.id === doc.courseId).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </select>
      </Field>
      <Field label="About" hint="A unit, chapter or lesson of the course.">
        <select className={inputCls()} value={doc.curriculumNodeId ?? ""} disabled={!doc.courseId} onChange={(e) => onChange({ curriculumNodeId: e.target.value || null })}>
          <option value="">The whole course</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
      </Field>
      <div className="text-xs text-muted">{doc.nodes.length} concepts · {doc.edges.length} links</div>
      <div className="space-y-1 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[11px] text-muted">
        <div>Double-click empty space: new concept</div>
        <div>Drag a concept: move it · drag the background: pan</div>
        <div>Mouse wheel: zoom · Tab: go through the concepts</div>
        <div>Select a concept, drag its arrow onto another: link</div>
        <div>Delete: remove · Ctrl Z / Ctrl Y: undo / redo</div>
      </div>
    </div>
  );
}

function ExportDialog({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const course = useWorkspace((s) => s.courses.find((c) => c.id === doc.courseId));
  const [format, setFormat] = useState<"svg" | "png" | "pdf">("pdf");
  const [paper, setPaper] = useState<Paper>(defaultPaper());
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { svg, width, height } = mapSvg(doc);
      const png = format === "png" ? await svgToPng(svg, width, height) : undefined;
      const saved = await conceptMapsApi.exportMap({
        format, title: doc.title, svg, png, paper, defaultName: safeFileName([course?.code, doc.title].filter(Boolean).join(" "), format),
      });
      if (saved) {
        onClose();
        showToast({ message: `Saved ${saved.name}.`, action: { label: "Open", run: () => void api.openExported(saved.path).catch((e) => showToast({ message: errorMessage(e) })) } });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Export the map" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !isDesktop || !doc.nodes.length} onClick={() => void run()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="flex flex-wrap gap-3">
        <Field label="Format">
          <select className={inputCls("w-48")} value={format} onChange={(e) => setFormat(e.target.value as "svg" | "png" | "pdf")}>
            <option value="pdf">PDF</option>
            <option value="png">PNG picture</option>
            <option value="svg">SVG picture (scalable)</option>
          </select>
        </Field>
        {format === "pdf" && (
          <Field label="Paper">
            <select className={inputCls("w-36")} value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
              <option value="a4">A4</option>
              <option value="us-letter">US Letter</option>
            </select>
          </Field>
        )}
      </div>
      <p className="mt-3 text-[12px] text-muted">The whole map, on a white background{format === "pdf" ? ", on one landscape page with the title" : ""}.</p>
      {!doc.nodes.length && <p className="mt-2 text-[12px] text-subtle">Add a concept first.</p>}
      {!isDesktop && <p className="mt-2 text-[12px] text-subtle">Exporting works in the desktop app.</p>}
    </Dialog>
  );
}
