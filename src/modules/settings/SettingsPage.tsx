import clsx from "clsx";
import {
  ArrowLeftRight, Bot, Check, ClipboardCopy, Cpu, Database, Info, Keyboard, Monitor, Moon, Palette, ScrollText, Shield, Sun, Trash2, UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { LogoMark, Wordmark } from "@/components/Logo";
import { Button, Card, inputCls, Kbd, Toggle } from "@/components/ui";
import { api, isDesktop, type DataInfo } from "@/core/data/backend";
import { useUI, type TeachingLevel, type ThemePref } from "@/core/state/ui";
import { AiSection } from "./AiSection";
import { DataSection } from "./DataSection";
import { TrashSection } from "./TrashSection";
import { TransferSection } from "./TransferSection";
import { StudentPrivacyCard } from "./StudentPrivacyCard";
import { diagnosticsText } from "./diagnostics";
import { version } from "../../../package.json";

type Section = "appearance" | "ai" | "data" | "transfer" | "trash" | "privacy" | "shortcuts" | "about";

const SECTIONS: Array<{ id: Section; label: string; icon: typeof Palette }> = [
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "ai", label: "AI providers", icon: Bot },
  { id: "data", label: "Storage & backups", icon: Database },
  { id: "transfer", label: "Import & export", icon: ArrowLeftRight },
  { id: "trash", label: "Trash", icon: Trash2 },
  { id: "privacy", label: "Privacy", icon: Shield },
  { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard },
  { id: "about", label: "About", icon: Info },
];

export function SettingsPage() {
  const initial = useUI((s) => s.route.params?.section) as Section | undefined;
  const [section, setSection] = useState<Section>(initial ?? "appearance");
  useEffect(() => {
    if (initial) setSection(initial);
  }, [initial]);
  return (
    <div className="mx-auto flex max-w-[1100px] gap-8 px-7 py-6">
      <nav className="w-52 shrink-0" aria-label="Settings sections">
        <h1 className="mb-4 text-[22px] font-semibold tracking-tight">Settings</h1>
        <ul className="space-y-0.5">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <button
                onClick={() => setSection(s.id)}
                className={clsx("flex h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium",
                  section === s.id ? "bg-accent-soft text-fg" : "text-muted hover:bg-hover hover:text-fg")}
              >
                <s.icon size={16} className={section === s.id ? "text-accent" : undefined} /> {s.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 space-y-4 pt-12">
        {section === "appearance" && <Appearance />}
        {section === "ai" && <AiSection />}
        {section === "data" && <DataSection />}
        {section === "transfer" && <TransferSection />}
        {section === "trash" && <TrashSection />}
        {section === "privacy" && (
          <div className="space-y-4">
            <StudentPrivacyCard />
            <Privacy />
          </div>
        )}
        {section === "shortcuts" && <Shortcuts />}
        {section === "about" && <About />}
      </div>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-b border-line py-3.5 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-fg">{title}</div>
        {desc && <div className="text-xs text-muted">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Profile() {
  const name = useUI((s) => s.teacherName);
  const level = useUI((s) => s.teachingLevel);
  const setProfile = useUI((s) => s.setProfile);
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  return (
    <Card title="Profile" icon={UserRound}>
      <Row title="Your name" desc="Used only for the dashboard greeting; stays on this computer.">
        <input className={inputCls("w-56")} value={draft} maxLength={60} placeholder="Optional"
          onChange={(e) => setDraft(e.target.value)} onBlur={() => draft.trim() !== name && setProfile({ teacherName: draft.trim() })} />
      </Row>
      <Row title="Teaching level" desc="Tunes suggestions such as module presets.">
        <select className={inputCls("w-56")} value={level ?? ""} onChange={(e) => setProfile({ teachingLevel: (e.target.value || null) as TeachingLevel | null })}>
          <option value="">Not set</option>
          <option value="primary">Primary / elementary</option>
          <option value="secondary">Middle & high school</option>
          <option value="university">College & university</option>
          <option value="other">Something else</option>
        </select>
      </Row>
    </Card>
  );
}

function Appearance() {
  const theme = useUI((s) => s.theme);
  const setTheme = useUI((s) => s.setTheme);
  const density = useUI((s) => s.density);
  const setDensity = useUI((s) => s.setDensity);
  const iconStyle = useUI((s) => s.iconStyle);
  const setIconStyle = useUI((s) => s.setIconStyle);
  const collapsed = useUI((s) => s.sidebarCollapsed);
  const toggleSidebar = useUI((s) => s.toggleSidebar);
  const options: Array<{ id: ThemePref; label: string; icon: typeof Sun; bg: string; fg: string; side: string }> = [
    { id: "dark", label: "Dark", icon: Moon, bg: "#0a1124", fg: "#101b38", side: "#0b142d" },
    { id: "light", label: "Light", icon: Sun, bg: "#f3f6fb", fg: "#ffffff", side: "#ffffff" },
    { id: "system", label: "Match system", icon: Monitor, bg: "linear-gradient(135deg,#0a1124 50%,#f3f6fb 50%)", fg: "transparent", side: "transparent" },
  ];
  return (
    <>
      <Profile />
      <Card title="Theme" icon={Palette}>
        <div className="grid grid-cols-3 gap-3">
          {options.map((o) => (
            <button key={o.id} onClick={() => setTheme(o.id)}
              className={clsx("rounded-xl border p-2 text-left", theme === o.id ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-line-strong")}>
              <div className="mb-2 flex h-20 overflow-hidden rounded-lg border border-line" style={{ background: o.bg }}>
                <div className="w-1/4" style={{ background: o.side }} />
                <div className="m-2 flex-1 rounded" style={{ background: o.fg }}>
                  <div className="m-1.5 h-1.5 w-1/2 rounded bg-[#3b82f6]" />
                </div>
              </div>
              <span className="flex items-center gap-1.5 text-[13px] font-medium"><o.icon size={14} /> {o.label}</span>
            </button>
          ))}
        </div>
      </Card>
      <Card title="Layout" icon={Monitor}>
        <Row title="Collapsed sidebar" desc="Show icons only. Toggle any time with Ctrl+B.">
          <Toggle checked={collapsed} onChange={toggleSidebar} label="Collapsed sidebar" />
        </Row>
        <Row title="Module icons" desc="Colourful flat icons, or simple single-colour line icons.">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden>
              {(["LayoutDashboard", "GraduationCap", "NotebookPen", "ClipboardCheck"] as const).map((n) => (
                <Icon key={n} name={n} size={18} className="text-muted" />
              ))}
            </div>
            <div className="flex rounded-lg border border-line bg-input p-0.5">
              {(["color", "line"] as const).map((s) => (
                <button key={s} onClick={() => setIconStyle(s)}
                  className={clsx("h-7 rounded-md px-3 text-xs font-medium", iconStyle === s ? "bg-surface-2 text-fg" : "text-muted")}>
                  {s === "color" ? "Colour" : "Line"}
                </button>
              ))}
            </div>
          </div>
        </Row>
        <Row title="Density" desc="Compact fits more rows in tables and lists.">
          <div className="flex rounded-lg border border-line bg-input p-0.5">
            {(["comfortable", "compact"] as const).map((d) => (
              <button key={d} onClick={() => setDensity(d)}
                className={clsx("h-7 rounded-md px-3 text-xs font-medium capitalize", density === d ? "bg-surface-2 text-fg" : "text-muted")}>{d}</button>
            ))}
          </div>
        </Row>
      </Card>
    </>
  );
}

function Privacy() {
  const items = [
    ["Everything stays local", "Courses, lessons, files, students and grades are stored only on this computer."],
    ["Student names stay out of exports", "Exported lessons, calendars and lists replace your students' names, numbers and e-mail addresses with “[student]” unless you choose otherwise. Class lists you export on purpose include only what you tick."],
    ["Erasure means erasure", "Erasing a student removes every record about them, overwrites the freed space in the database, and can clean your backups too."],
    ["No account required", "EduDesk never needs sign-in for its core features."],
    ["Student data is never sent to AI automatically", "Student names and records never go to AI providers on the internet. The names and numbers of your students, names on your private list, e-mail addresses, phone numbers and ID numbers are replaced with placeholders before any request leaves this computer."],
    ["You see what is sent", "Before the first request of each kind (or every request, if you prefer), EduDesk shows exactly what will be sent and what was left out."],
    ["You approve AI changes", "AI suggestions are labelled and only enter a lesson when you insert them; replacing your text asks first. Keys stay in your operating system's keychain."],
    ["No AI log of your words", "The usage log keeps counts, costs and timings, never your prompts or the replies."],
  ];
  return (
    <Card title="Privacy principles" icon={Shield}>
      <ul className="space-y-3">
        {items.map(([t, d]) => (
          <li key={t} className="flex gap-3">
            <Shield size={16} className="mt-0.5 shrink-0 text-success" />
            <div><div className="text-[13px] font-medium">{t}</div><div className="text-xs text-muted">{d}</div></div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Shortcuts() {
  const rows: Array<[string, string]> = [
    ["Search / command palette", "Ctrl K"],
    ["Toggle sidebar", "Ctrl B"],
    ["Toggle AI assistant", "Ctrl J"],
    ["Back", "Alt ←"],
    ["Undo (lesson editor)", "Ctrl Z"],
    ["Redo (lesson editor)", "Ctrl Y"],
  ];
  return (
    <Card title="Keyboard shortcuts" icon={Keyboard}>
      <table className="w-full text-[13px]">
        <tbody>
          {rows.map(([a, k]) => (
            <tr key={a} className="border-b border-line last:border-0">
              <td className="py-2.5">{a}</td>
              <td className="py-2.5 text-right"><Kbd>{k}</Kbd></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-subtle">On macOS, Ctrl is ⌘.</p>
    </Card>
  );
}

function About() {
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const enabledModules = useUI((s) => s.enabledModules.length);
  const theme = useUI((s) => s.theme);
  useEffect(() => {
    if (isDesktop) api.dataInfo().then(setInfo, () => setInfo(null));
  }, []);

  const copy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(diagnosticsText(info, { enabledModules, theme }));
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied(null), 2500);
  };

  const rows: Array<[string, string]> = info ? [
    ["Version", info.appVersion],
    ["Database schema", `v${info.schemaVersion}${info.createdWithVersion ? ` · created with ${info.createdWithVersion}` : ""}`],
    ["SQLite", info.sqliteVersion],
    ["Platform", `${info.os} · ${info.arch}`],
    ["Database size", `${(info.dbSizeBytes / 1_048_576).toFixed(2)} MB`],
    ["Contents", `${info.courses} courses · ${info.lessons} lessons · ${info.trashItems} in Trash`],
    ["Status", info.readOnlyReason ? `Read-only: ${info.readOnlyReason}` : "Saving normally"],
  ] : [];

  return (
    <>
      <Card>
        <div className="flex items-center gap-4">
          <LogoMark size={64} />
          <div>
            <Wordmark className="text-2xl" />
            <div className="text-[13px] text-muted">Version {info?.appVersion ?? version} · {isDesktop ? "Local database" : "Browser preview — not saved"}</div>
          </div>
        </div>
        <p className="mt-4 text-[13px] leading-relaxed text-muted">
          A local-first, modular teaching management studio for K–12 teachers and university professors. Free and open-source under the MIT license.
          AI providers may charge for their own API usage; local models are a free alternative.
        </p>
      </Card>
      {isDesktop && (
        <Card
          title="Diagnostics"
          icon={Cpu}
          actions={
            <span className="flex items-center gap-2">
              <Button size="sm" variant="ghost" icon={ScrollText} onClick={() => void api.openFolder("logs")}>Show logs</Button>
              <Button size="sm" icon={copied === "ok" ? Check : ClipboardCopy} disabled={!info} onClick={() => void copy()}>
                {copied === "ok" ? "Copied" : copied === "failed" ? "Could not copy" : "Copy diagnostics"}
              </Button>
            </span>
          }
        >
          {info ? (
            <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-1.5 text-[13px]">
              {rows.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-fg">{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-[13px] text-muted">Loading…</p>
          )}
          <p className="mt-3 text-[12px] text-subtle">
            When reporting a problem, paste the copied diagnostics. They contain versions, platform and sizes only: no names, titles or folder paths.
          </p>
        </Card>
      )}
    </>
  );
}
