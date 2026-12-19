import { describe, expect, it } from "vitest";
import type { Course, Lesson } from "@/core/data/types";
import { sampleMap } from "./api";
import { autoLayout, borderPoint, connect, fromCoursePlan, makeNode, mapSvg, nodeSize, removeItems, wrapLabel } from "./graph";
import type { MapEdge, MapNode } from "./types";

const node = (id: string, label = id): MapNode => ({ ...makeNode({ x: 0, y: 0 }, label), id });
const edge = (id: string, fromId: string, toId: string, label = ""): MapEdge => ({ id, fromId, toId, label, directed: true });

describe("geometry", () => {
  it("wraps labels into at most four lines", () => {
    expect(wrapLabel("Cell")).toEqual(["Cell"]);
    expect(wrapLabel("Electron transport chain")).toEqual(["Electron transport", "chain"]);
    expect(wrapLabel("a ".repeat(60)).length).toBe(4);
    expect(wrapLabel("x".repeat(30))[0]).toHaveLength(22);
    expect(nodeSize({ label: "Electron transport chain" }).h).toBe(52);
  });

  it("finds where a link leaves a box", () => {
    const p = borderPoint({ x: 0, y: 0 }, { w: 100, h: 40 }, { x: 500, y: 0 });
    expect(p).toEqual({ x: 52, y: 0 });
    const q = borderPoint({ x: 0, y: 0 }, { w: 100, h: 40 }, { x: 0, y: -300 });
    expect(q).toEqual({ x: 0, y: -22 });
  });
});

describe("editing", () => {
  it("refuses self-links and duplicates", () => {
    const nodes = [node("a"), node("b")];
    expect("error" in connect(nodes, [], "a", "a")).toBe(true);
    const ok = connect(nodes, [], "a", "b", "is part of");
    expect("edge" in ok && ok.edge.label).toBe("is part of");
    const edges = "edge" in ok ? [ok.edge] : [];
    expect("error" in connect(nodes, edges, "a", "b")).toBe(true);
    expect("edge" in connect(nodes, edges, "b", "a")).toBe(true);
    expect("error" in connect(nodes, edges, "a", "zz")).toBe(true);
  });

  it("removes a concept with its links", () => {
    const r = removeItems([node("a"), node("b"), node("c")], [edge("e1", "a", "b"), edge("e2", "b", "c"), edge("e3", "a", "c")], new Set(["b"]), new Set(["e3"]));
    expect(r.nodes.map((n) => n.id)).toEqual(["a", "c"]);
    expect(r.edges).toEqual([]);
  });
});

describe("auto-layout", () => {
  it("puts roots on top and children below, the same way every time", () => {
    const nodes = [node("c"), node("root"), node("a"), node("b"), node("loose")];
    const edges = [edge("1", "root", "a"), edge("2", "root", "b"), edge("3", "a", "c")];
    const out = autoLayout(nodes, edges);
    const y = (id: string) => out.find((n) => n.id === id)!.y;
    const x = (id: string) => out.find((n) => n.id === id)!.x;
    expect(y("root")).toBe(y("loose"));
    expect(y("a")).toBe(y("b"));
    expect(y("a")).toBeGreaterThan(y("root"));
    expect(y("c")).toBeGreaterThan(y("a"));
    expect(x("a")).toBeLessThan(x("b"));
    expect(Math.min(...out.map((n) => n.x - nodeSize(n).w / 2))).toBe(80);
    expect(autoLayout(nodes, edges)).toEqual(out);
    // A cycle with no way in still gets placed.
    const cyc = autoLayout([node("p"), node("q")], [edge("1", "p", "q"), edge("2", "q", "p")]);
    expect(cyc.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  });
});

describe("course plan", () => {
  it("maps the course, units, chapters and lessons", () => {
    const course = { id: "c1", code: "BIO 201", name: "Cell Biology", description: "" } as Course;
    const plan = {
      units: [{ id: "u2", courseId: "c1", title: "Energy", position: 1 }, { id: "u1", courseId: "c1", title: "Cells", position: 0 }, { id: "ux", courseId: "c2", title: "Other", position: 0 }],
      chapters: [{ id: "ch1", unitId: "u1", title: "Organelles", position: 0 }],
      lessons: [
        { id: "l1", courseId: "c1", unitId: "u1", chapterId: "ch1", title: "Mitochondria", date: null } as Lesson,
        { id: "l2", courseId: "c1", unitId: "u2", chapterId: null, title: "Respiration", date: null } as Lesson,
      ],
    };
    const m = fromCoursePlan(course, plan, { lessons: true });
    expect(m.nodes.map((n) => n.label)).toEqual(["BIO 201 Cell Biology", "Cells", "Organelles", "Energy", "Mitochondria", "Respiration"]);
    expect(m.edges).toHaveLength(5);
    expect(m.nodes.find((n) => n.label === "Mitochondria")!.kind).toBe("example");
    expect(fromCoursePlan(course, plan, { lessons: false }).nodes).toHaveLength(4);
  });
});

describe("SVG export", () => {
  it("draws every concept and link, with text escaped", () => {
    const nodes = [{ ...node("a", "A <b> & \"c\""), x: 100, y: 100 }, { ...node("b", "B"), x: 100, y: 300, color: "#EF4444" }];
    const { svg, width, height } = mapSvg({ title: "T & U", nodes, edges: [edge("e", "a", "b", "leads to")] });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("A &lt;b&gt; &amp; &quot;c&quot;");
    expect(svg).toContain("<title>T &amp; U</title>");
    expect(svg).toContain("leads to");
    expect(svg).toContain('marker-end="url(#arrow)"');
    expect(svg).toContain('stroke="#EF4444"');
    expect(width).toBeGreaterThan(100);
    expect(height).toBeGreaterThan(200);
  });

  it("the sample map is valid", () => {
    const m = sampleMap();
    expect(m.nodes).toHaveLength(9);
    const ids = new Set(m.nodes.map((n) => n.id));
    expect(m.edges.every((e) => ids.has(e.fromId) && ids.has(e.toId) && e.fromId !== e.toId)).toBe(true);
  });
});
