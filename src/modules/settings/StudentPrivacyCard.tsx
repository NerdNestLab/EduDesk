import { ClipboardCopy, KeyRound, LoaderCircle, Lock, LockOpen, UserRoundCog } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Card, Field, inputCls } from "@/components/ui";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { lockApi } from "@/core/students/api";
import { useStudents } from "@/core/students/store";
import { useUI } from "@/core/state/ui";
import { RETENTION_CHOICES } from "@/modules/students/logic";
import { showToast } from "@/shell/Toasts";

const IDLE_CHOICES = [
  { minutes: 0, label: "Only at start-up and when I lock it" },
  { minutes: 5, label: "After 5 minutes without use" },
  { minutes: 10, label: "After 10 minutes without use" },
  { minutes: 15, label: "After 15 minutes without use" },
  { minutes: 30, label: "After 30 minutes without use" },
  { minutes: 60, label: "After 1 hour without use" },
];

/** Settings → Privacy: the passphrase lock and how long records of former students are kept. */
export function StudentPrivacyCard() {
  const lock = useStudents((s) => s.lock);
  const refreshLock = useStudents((s) => s.refreshLock);
  const retentionYears = useUI((s) => s.retentionYears);
  const setRetentionYears = useUI((s) => s.setRetentionYears);
  const [setting, setSetting] = useState(false);
  const [code, setCode] = useState<string | null>(null);

  const setIdle = async (minutes: number) => {
    try {
      await lockApi.setIdle(minutes);
      await refreshLock();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const turnOff = async () => {
    if (!window.confirm("Turn the lock off? EduDesk will open without a passphrase and student records will be visible to anyone using this computer account.")) return;
    try {
      await lockApi.disable();
      await refreshLock();
      showToast({ message: "The lock is off." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <Card title="Student records" icon={UserRoundCog}>
      <div className="space-y-4 text-[13px]">
        <div>
          <div className="mb-1 flex items-center gap-2 font-medium">
            {lock.enabled ? <Lock size={15} className="text-success" /> : <LockOpen size={15} className="text-muted" />}
            Passphrase lock {lock.enabled ? "is on" : "is off"}
          </div>
          <p className="mb-2 text-xs text-muted">
            With a passphrase, EduDesk opens locked and student records cannot be read until it is entered. It keeps records out of sight of
            other people using this computer account; it does not encrypt the file on disk, so also keep your computer's disk encryption on
            (BitLocker on Windows, FileVault on macOS).
          </p>
          {!isDesktop ? (
            <p className="text-xs text-subtle">Available in the desktop app.</p>
          ) : lock.enabled ? (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Lock again">
                <select className={inputCls("w-72")} value={lock.idleMinutes} onChange={(e) => void setIdle(Number(e.target.value))}>
                  {IDLE_CHOICES.map((c) => <option key={c.minutes} value={c.minutes}>{c.label}</option>)}
                </select>
              </Field>
              <Button icon={KeyRound} onClick={() => setSetting(true)}>Change passphrase…</Button>
              <Button variant="ghost" onClick={() => void turnOff()}>Turn off</Button>
            </div>
          ) : (
            <Button variant="primary" icon={Lock} onClick={() => setSetting(true)}>Set a passphrase…</Button>
          )}
        </div>
        <div className="border-t border-line pt-4">
          <Field label="Keep records of students who left" hint="EduDesk reminds you on the Students page when records are due; it never erases them by itself.">
            <select className={inputCls("w-72")} value={retentionYears ?? ""} onChange={(e) => setRetentionYears(e.target.value ? Number(e.target.value) : null)}>
              {RETENTION_CHOICES.map((c) => <option key={c.label} value={c.years ?? ""}>{c.label}</option>)}
            </select>
          </Field>
          <p className="mt-2 text-xs text-muted">Check your school's or institution's rules for how long student records may be kept.</p>
        </div>
      </div>
      {setting && <PassphraseDialog idle={lock.enabled ? lock.idleMinutes : 15} onClose={() => setSetting(false)} onDone={(c) => { setSetting(false); setCode(c); void refreshLock(); }} />}
      {code && <RecoveryCodeDialog code={code} onClose={() => setCode(null)} />}
    </Card>
  );
}

function PassphraseDialog({ idle, onClose, onDone }: { idle: number; onClose: () => void; onDone: (code: string) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [minutes, setMinutes] = useState(idle);
  const [busy, setBusy] = useState(false);
  const problem = a.length > 0 && a.length < 6 ? "Use at least 6 characters." : b && a !== b ? "The two entries differ." : null;

  const run = async () => {
    setBusy(true);
    try {
      onDone(await lockApi.enable(a, minutes));
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Set a passphrase"
      onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={busy ? LoaderCircle : Lock} disabled={busy || !!problem || a.length < 6 || a !== b} onClick={() => void run()}>Turn on the lock</Button></>}
    >
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!problem && a.length >= 6 && a === b) void run(); }}>
        <Field label="Passphrase" hint="A few words you will remember. It is stored only as a one-way hash.">
          <input type="password" className={inputCls()} autoFocus autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} />
        </Field>
        <Field label="Repeat it">
          <input type="password" className={inputCls()} autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} />
        </Field>
        {problem && <p className="text-xs text-danger">{problem}</p>}
        <Field label="Lock again">
          <select className={inputCls()} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {IDLE_CHOICES.map((c) => <option key={c.minutes} value={c.minutes}>{c.label}</option>)}
          </select>
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function RecoveryCodeDialog({ code, onClose }: { code: string; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <Dialog
      title="Save your recovery code"
      dismissible={false}
      onClose={onClose}
      footer={<Button variant="primary" disabled={!saved} onClick={onClose}>Done</Button>}
    >
      <div className="space-y-3 text-[13px]">
        <p>If you forget the passphrase, this code opens EduDesk once (and turns the lock off). It is shown only now.</p>
        <div className="flex items-center gap-2 rounded-lg border border-line-strong bg-surface-2 px-4 py-3">
          <code className="flex-1 text-center font-mono text-lg tracking-widest">{code}</code>
          <Button size="sm" icon={ClipboardCopy} onClick={() => void navigator.clipboard.writeText(code).then(() => showToast({ message: "Copied. Paste it somewhere safe, then clear your clipboard." }))}>Copy</Button>
        </div>
        <p className="text-xs text-muted">Write it down or keep it in a password manager, not in a file next to EduDesk's data.</p>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={saved} onChange={() => setSaved(!saved)} /> I have saved the recovery code
        </label>
      </div>
    </Dialog>
  );
}
