import clsx from "clsx";
import { BarChart3, ClipboardCheck, Info, Sheet } from "lucide-react";
import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, EmptyState } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";
import type { Course, GradeCategory, GradeRow } from "@/core/data/types";

const LETTERS = [
  { l: "A", min: 90, color: "#22C55E" },
  { l: "B", min: 80, color: "#3B82F6" },
  { l: "C", min: 70, color: "#06B6D4" },
  { l: "D", min: 60, color: "#F59E0B" },
  { l: "F", min: 0, color: "#EF4444" },
];
const letterOf = (v: number) => LETTERS.find((x) => v >= x.min)!;

export function weightedTotal(row: GradeRow, cats: GradeCategory[]): number | null {
  let w = 0, sum = 0;
  for (const c of cats) {
    const v = row.scores[c.id];
    if (v != null) { sum += v * c.weight; w += c.weight; }
  }
  return w ? sum / w : null;
}

const tooltipStyle = {
  contentStyle: { background: "var(--ed-bg-surface-2)", border: "1px solid var(--ed-border-strong)", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "var(--ed-text)" },
  itemStyle: { color: "var(--ed-text)" },
  cursor: { fill: "var(--ed-bg-hover)" },
};

export function GradesTab({ course }: { course: Course }) {
  const cats = useWorkspace((s) => s.gradeCategories).filter((c) => c.courseId === course.id);
  const rows = useWorkspace((s) => s.gradeRows).filter((r) => r.courseId === course.id);
  const updateGrade = useWorkspace((s) => s.updateGrade);
  const navigate = useUI((s) => s.navigate);
  const assessmentsOn = useUI((s) => s.enabledModules.includes("assessments"));

  const totals = useMemo(() => rows.map((r) => ({ row: r, total: weightedTotal(r, cats) })), [rows, cats]);
  const values = totals.map((t) => t.total).filter((v): v is number => v != null).sort((a, b) => a - b);
  const mean = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  const median = values.length ? (values[Math.floor((values.length - 1) / 2)]! + values[Math.ceil((values.length - 1) / 2)]!) / 2 : 0;
  const dist = LETTERS.map((x) => ({ name: x.l, color: x.color, count: values.filter((v) => letterOf(v).l === x.l).length })).reverse();
  const catAvg = cats.map((c) => {
    const vs = rows.map((r) => r.scores[c.id]).filter((v): v is number => v != null);
    return { name: c.name, avg: vs.length ? Math.round((vs.reduce((a, b) => a + b, 0) / vs.length) * 10) / 10 : 0 };
  });

  const toAssessments = assessmentsOn && (
    <Button icon={ClipboardCheck} onClick={() => navigate("assessments", { courseId: course.id })}>Open this course's assessments</Button>
  );

  if (!cats.length) {
    return (
      <EmptyState icon={ClipboardCheck} title="No grade sheet for this course yet" action={toAssessments}>
        The question bank, exams and rubrics are in Assessments. Weighted categories and the grade sheet come in the next milestone.
      </EmptyState>
    );
  }

  const stats = [
    { label: "Class average", value: `${mean.toFixed(1)}%`, color: course.color },
    { label: "Median", value: `${median.toFixed(1)}%` },
    { label: "Highest", value: `${values.at(-1)?.toFixed(1) ?? "—"}%` },
    { label: "Lowest", value: `${values[0]?.toFixed(1) ?? "—"}%` },
    { label: "Students", value: rows.length },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 rounded-lg border border-info/25 bg-info/8 px-3 py-2 text-xs text-info">
        <Info size={14} className="shrink-0" /> Preview with pseudonymous sample students: the grade sheet comes in the next milestone. Cells are editable, but grade edits are not saved yet.
        {toAssessments && <span className="ml-auto">{toAssessments}</span>}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-line bg-surface p-3.5">
            <div className="text-xs text-muted">{s.label}</div>
            <div className="mt-0.5 text-xl font-semibold tabular-nums" style={s.color ? { color: s.color } : undefined}>{s.value}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Grade distribution" icon={BarChart3}>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dist} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--ed-border)" />
                <XAxis dataKey="name" tick={{ fill: "var(--ed-text-muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: "var(--ed-text-subtle)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="count" name="Students" radius={[6, 6, 0, 0]}>
                  {dist.map((d) => <Cell key={d.name} fill={d.color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Average by category" icon={BarChart3}>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={catAvg} layout="vertical" margin={{ top: 4, right: 16, left: 12, bottom: 0 }}>
                <CartesianGrid horizontal={false} stroke="var(--ed-border)" />
                <XAxis type="number" domain={[0, 100]} tick={{ fill: "var(--ed-text-subtle)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={90} tick={{ fill: "var(--ed-text-muted)", fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="avg" name="Average %" fill={course.color} radius={[0, 6, 6, 0]} barSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card title="Grade sheet" icon={Sheet} bodyClassName="px-0 pb-0">
        <div className="max-h-[420px] overflow-auto border-t border-line">
          <table className="w-full border-collapse text-[13px]">
            <thead className="sticky top-0 z-10 bg-surface-2 text-xs text-muted">
              <tr>
                <th className="border-b border-line px-4 py-2 text-left font-medium">Student</th>
                {cats.map((c) => (
                  <th key={c.id} className="border-b border-l border-line px-3 py-2 text-right font-medium">
                    {c.name} <span className="text-subtle">({c.weight}%)</span>
                  </th>
                ))}
                <th className="border-b border-l border-line px-3 py-2 text-right font-semibold text-fg">Final</th>
                <th className="border-b border-l border-line px-3 py-2 text-center font-semibold text-fg">Grade</th>
              </tr>
            </thead>
            <tbody>
              {totals.map(({ row, total }) => {
                const letter = total != null ? letterOf(total) : null;
                return (
                  <tr key={row.id} className="hover:bg-hover/60">
                    <td className="border-b border-line px-4 py-1 text-fg">{row.student}</td>
                    {cats.map((c) => {
                      const v = row.scores[c.id];
                      return (
                        <td key={c.id} className="border-b border-l border-line p-0">
                          <input
                            inputMode="decimal"
                            aria-label={`${row.student} ${c.name}`}
                            className={clsx(
                              "h-8 w-full bg-transparent px-3 text-right tabular-nums outline-none focus:bg-accent-soft",
                              v == null ? "text-subtle" : v < 60 ? "text-danger" : "text-fg",
                            )}
                            value={v ?? ""}
                            placeholder="—"
                            onChange={(e) => {
                              const t = e.target.value.trim();
                              if (t === "") return updateGrade(row.id, c.id, null);
                              const n = Number(t);
                              if (!Number.isNaN(n) && n >= 0 && n <= 100) updateGrade(row.id, c.id, n);
                            }}
                          />
                        </td>
                      );
                    })}
                    <td className="border-b border-l border-line px-3 py-1 text-right font-medium tabular-nums">{total?.toFixed(1) ?? "—"}</td>
                    <td className="border-b border-l border-line px-3 py-1 text-center">
                      {letter && <span className="inline-block w-6 rounded font-semibold" style={{ color: letter.color, background: `${letter.color}1f` }}>{letter.l}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
