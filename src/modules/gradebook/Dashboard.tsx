import { BarChart3, LineChart as LineIcon, UserRound } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Card, inputCls } from "@/components/ui";
import type { Course } from "@/core/data/types";
import type { Gradebook, RosterEntry, Score } from "@/core/gradebook/api";
import { fmtPoints } from "@/core/gradebook/input";
import { cellKey, useGradebook } from "@/core/gradebook/store";
import { bandColor, categoryColor } from "./colors";
import { columnLabel, studentLabel } from "./labels";

type Meta = Omit<Gradebook, "scores" | "results">;

export const tooltipStyle = {
  contentStyle: { background: "var(--ed-bg-surface-2)", border: "1px solid var(--ed-border-strong)", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "var(--ed-text)" },
  itemStyle: { color: "var(--ed-text)" },
  cursor: { fill: "var(--ed-bg-hover)" },
};
const axis = { tick: { fill: "var(--ed-text-subtle)", fontSize: 11 }, axisLine: false, tickLine: false } as const;

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2;
}

/** A cell's percentage for column statistics: missing is 0, excused and empty are left out. */
function cellPct(v: Score | undefined, max: number): number | null {
  if (!v || v.status === "excused") return null;
  if (v.status === "missing") return 0;
  return v.points == null ? null : (v.points / max) * 100;
}

/** Charts and figures for the class, worked out from the results Rust returns. */
export function GradesDashboard({ book, students, course }: { book: Meta; students: RosterEntry[]; course: Course }) {
  const cells = useGradebook((s) => s.cells);
  const results = useGradebook((s) => s.results);
  const scale = useMemo(() => [...book.settings.scale].sort((a, b) => b.min - a.min), [book.settings.scale]);
  const passFrom = scale.at(-2)?.min ?? 0;
  const counted = book.columns.filter((c) => c.counts && (!book.categories.length || book.categories.some((k) => k.id === c.categoryId)));

  const finals = students.map((s) => results[s.id]?.rounded).filter((v): v is number => v != null);
  const missing = students.reduce((a, s) => a + (results[s.id]?.missing ?? 0), 0);
  const tiles = [
    { label: "Class average", value: mean(finals), color: course.color },
    { label: "Median", value: median(finals) },
    { label: "Highest", value: finals.length ? Math.max(...finals) : null },
    { label: "Lowest", value: finals.length ? Math.min(...finals) : null },
  ];
  const below = finals.filter((v) => v < passFrom).length;

  const dist = [
    ...[...scale].reverse().map((b) => ({ name: b.label, color: bandColor(book.settings.scale, b.label), count: students.filter((s) => results[s.id]?.letter === b.label).length })),
    { name: "None yet", color: "var(--ed-text-subtle)", count: students.filter((s) => results[s.id]?.rounded == null).length },
  ];
  const catIndex = new Map(book.categories.map((k, i) => [k.id, i]));
  const columnAvg = book.columns.map((c) => {
    const vs = students.map((s) => cellPct(cells[cellKey(s.id, c.id)], c.maxPoints)).filter((v): v is number => v != null);
    const k = c.categoryId ? catIndex.get(c.categoryId) : undefined;
    return {
      name: columnLabel(c),
      average: vs.length ? Math.round(mean(vs)! * 10) / 10 : null,
      color: k != null ? categoryColor(book.categories[k]!, k) : "var(--ed-text-subtle)",
    };
  });
  const catAvg = book.categories.map((k, i) => {
    const vs = students.map((s) => results[s.id]?.categories.find((x) => x.categoryId === k.id)?.percent).filter((v): v is number => v != null);
    return { name: k.name, average: vs.length ? Math.round(mean(vs)! * 10) / 10 : 0, color: categoryColor(k, i) };
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-xl border border-line bg-surface p-3.5">
            <div className="text-xs text-muted">{t.label}</div>
            <div className="mt-0.5 text-xl font-semibold tabular-nums" style={t.color ? { color: t.color } : undefined}>{t.value == null ? "—" : `${t.value.toFixed(book.settings.decimals)}%`}</div>
          </div>
        ))}
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="text-xs text-muted">Below {fmtPoints(passFrom)}%</div>
          <div className={below ? "mt-0.5 text-xl font-semibold text-danger tabular-nums" : "mt-0.5 text-xl font-semibold tabular-nums"}>{below}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="text-xs text-muted">Missing work</div>
          <div className={missing ? "mt-0.5 text-xl font-semibold text-warning tabular-nums" : "mt-0.5 text-xl font-semibold tabular-nums"}>{missing}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Grade distribution" icon={BarChart3}>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dist} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--ed-border)" />
                <XAxis dataKey="name" {...axis} tick={{ fill: "var(--ed-text-muted)", fontSize: 12 }} />
                <YAxis allowDecimals={false} {...axis} />
                <Tooltip {...tooltipStyle} />
                <Bar dataKey="count" name="Students" radius={[6, 6, 0, 0]}>
                  {dist.map((d) => <Cell key={d.name} fill={d.color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Average by category" icon={BarChart3}>
          {catAvg.length ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={catAvg} layout="vertical" margin={{ top: 4, right: 16, left: 12, bottom: 0 }}>
                  <CartesianGrid horizontal={false} stroke="var(--ed-border)" />
                  <XAxis type="number" domain={[0, 100]} {...axis} />
                  <YAxis type="category" dataKey="name" width={100} {...axis} tick={{ fill: "var(--ed-text-muted)", fontSize: 12 }} />
                  <Tooltip {...tooltipStyle} />
                  <Bar dataKey="average" name="Average %" radius={[0, 6, 6, 0]} barSize={18}>
                    {catAvg.map((d) => <Cell key={d.name} fill={d.color} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="py-16 text-center text-[13px] text-muted">No categories: the final grade is total points.</p>}
        </Card>
      </div>

      <Card title="Average by column" icon={BarChart3}>
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={columnAvg} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--ed-border)" />
              <XAxis dataKey="name" {...axis} interval={0} angle={columnAvg.length > 14 ? -35 : 0} textAnchor={columnAvg.length > 14 ? "end" : "middle"} height={columnAvg.length > 14 ? 50 : 30} />
              <YAxis domain={[0, 100]} {...axis} />
              <Tooltip {...tooltipStyle} />
              <Bar dataKey="average" name="Average %" radius={[4, 4, 0, 0]}>
                {columnAvg.map((d, i) => <Cell key={i} fill={d.color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <StudentView book={book} students={students} counted={counted.map((c) => c.id)} />
    </div>
  );
}

function StudentView({ book, students, counted }: { book: Meta; students: RosterEntry[]; counted: string[] }) {
  const [id, setId] = useState(students[0]?.id ?? "");
  const cells = useGradebook((s) => s.cells);
  const result = useGradebook((s) => s.results[id]);
  const student = students.find((s) => s.id === id);
  const cols = book.columns.filter((c) => counted.includes(c.id));
  const data = cols.map((c) => {
    const vs = students.map((s) => cellPct(cells[cellKey(s.id, c.id)], c.maxPoints)).filter((v): v is number => v != null);
    const own = cellPct(cells[cellKey(id, c.id)], c.maxPoints);
    return { name: columnLabel(c), student: own == null ? null : Math.round(own * 10) / 10, class: vs.length ? Math.round(mean(vs)! * 10) / 10 : null };
  });
  const missingWork = cols.filter((c) => cells[cellKey(id, c.id)]?.status === "missing");
  const comments = book.columns.map((c) => ({ c, v: cells[cellKey(id, c.id)] })).filter((x) => x.v?.comment);

  return (
    <Card
      title="One student"
      icon={UserRound}
      actions={
        <select aria-label="Student" className={inputCls("w-56")} value={id} onChange={(e) => setId(e.target.value)}>
          {students.map((s) => <option key={s.id} value={s.id}>{studentLabel(s)}</option>)}
        </select>
      }
    >
      {!student ? <p className="text-[13px] text-muted">No students.</p> : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--ed-border)" />
                <XAxis dataKey="name" {...axis} />
                <YAxis domain={[0, 100]} {...axis} />
                <Tooltip {...tooltipStyle} cursor={{ stroke: "var(--ed-border-strong)" }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="student" name={studentLabel(student)} stroke="var(--ed-accent)" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                <Line type="monotone" dataKey="class" name="Class average" stroke="var(--ed-text-subtle)" strokeDasharray="4 4" dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-3 text-[13px]">
            <div className="flex items-baseline gap-2">
              <LineIcon size={14} className="text-accent" />
              <span className="text-muted">Final</span>
              <span className="text-lg font-semibold tabular-nums">{result?.rounded != null ? `${result.rounded.toFixed(book.settings.decimals)}%` : "—"}</span>
              {result?.letter && <span className="font-semibold" style={{ color: bandColor(book.settings.scale, result.letter) }}>{result.letter}</span>}
            </div>
            {book.categories.length > 0 && (
              <table className="w-full text-xs">
                <tbody>
                  {book.categories.map((k) => {
                    const r = result?.categories.find((x) => x.categoryId === k.id);
                    return (
                      <tr key={k.id} className="border-t border-line">
                        <td className="py-1">{k.name}</td>
                        <td className="py-1 text-right text-muted tabular-nums">{r && r.percent != null ? `${fmtPoints(r.earned)} / ${fmtPoints(r.possible)}` : ""}</td>
                        <td className="py-1 text-right font-medium tabular-nums">{r?.percent != null ? `${r.percent.toFixed(1)}%` : "—"}</td>
                        <td className="py-1 pl-2 text-right text-subtle">{r?.dropped.length ? `${r.dropped.length} dropped` : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <div>
              <div className="text-xs font-medium text-muted">Missing work</div>
              {missingWork.length ? <ul className="mt-1 list-inside list-disc text-danger">{missingWork.map((c) => <li key={c.id}>{c.title}</li>)}</ul> : <p className="mt-1 text-subtle">None</p>}
            </div>
            {comments.length > 0 && (
              <div>
                <div className="text-xs font-medium text-muted">Comments</div>
                <ul className="mt-1 space-y-1">{comments.map(({ c, v }) => <li key={c.id}><span className="text-muted">{c.shortTitle || c.title}:</span> {v!.comment}</li>)}</ul>
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
