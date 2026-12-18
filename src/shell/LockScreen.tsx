import { KeyRound, LoaderCircle, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, inputCls } from "@/components/ui";
import { LogoMark } from "@/components/Logo";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { useStudents } from "@/core/students/store";
import { showToast } from "./Toasts";

const ACTIVITY = ["pointerdown", "keydown", "wheel", "mousemove", "touchstart"] as const;

/**
 * The privacy lock. While locked, Rust refuses every student command; this screen also covers
 * the window so lesson text mentioning students is out of sight. Locks again after the chosen
 * idle time.
 */
export function LockScreen() {
  const lock = useStudents((s) => s.lock);
  const refreshLock = useStudents((s) => s.refreshLock);
  const lockNow = useStudents((s) => s.lockNow);
  const lastActive = useRef(Date.now());

  useEffect(() => {
    if (isDesktop) void refreshLock().catch(() => undefined);
  }, [refreshLock]);

  // Idle timer: activity resets it; a check every 20 s locks when the time has passed.
  useEffect(() => {
    if (!lock.enabled || lock.locked || lock.idleMinutes <= 0) return;
    lastActive.current = Date.now();
    const mark = () => { lastActive.current = Date.now(); };
    for (const e of ACTIVITY) window.addEventListener(e, mark, { passive: true });
    const timer = setInterval(() => {
      if (Date.now() - lastActive.current >= lock.idleMinutes * 60_000) void lockNow();
    }, 20_000);
    return () => {
      for (const e of ACTIVITY) window.removeEventListener(e, mark);
      clearInterval(timer);
    };
  }, [lock.enabled, lock.locked, lock.idleMinutes, lockNow]);

  if (!lock.enabled || !lock.locked) return null;
  return <Unlock />;
}

function Unlock() {
  const unlock = useStudents((s) => s.unlock);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(0);
  const [recovery, setRecovery] = useState(false);

  const submit = async () => {
    if (!secret.trim() || busy) return;
    setBusy(true);
    try {
      const ok = await unlock(secret);
      if (!ok) {
        setWrong((n) => n + 1);
        setSecret("");
        return;
      }
      if (!useStudents.getState().lock.enabled) {
        showToast({ message: "The recovery code turned the lock off. Set a new passphrase in Settings → Privacy." });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-app/95 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="EduDesk is locked">
      <form
        className="ed-fade-in flex w-[360px] flex-col items-center gap-4 rounded-2xl border border-line-strong bg-surface px-7 py-8 shadow-pop"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
      >
        <LogoMark size={44} />
        <div className="text-center">
          <h1 className="flex items-center justify-center gap-2 text-lg font-semibold"><Lock size={17} />EduDesk is locked</h1>
          <p className="mt-1 text-[13px] text-muted">
            {recovery ? "Enter the recovery code you saved when you set the passphrase. It turns the lock off." : "Enter your passphrase to see your work and student records."}
          </p>
        </div>
        <input
          type={recovery ? "text" : "password"}
          className={inputCls()}
          autoFocus
          autoComplete="off"
          aria-label={recovery ? "Recovery code" : "Passphrase"}
          placeholder={recovery ? "XXXX-XXXX-XXXX-XXXX" : "Passphrase"}
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
        />
        {wrong > 0 && <p className="-mt-2 self-start text-xs text-danger">That did not match{wrong > 2 ? "; each try now waits a little longer" : ""}.</p>}
        <Button type="submit" variant="primary" className="w-full" icon={busy ? LoaderCircle : KeyRound} disabled={busy || !secret.trim()}>
          {busy ? "Checking…" : "Unlock"}
        </Button>
        <button type="button" className="text-xs text-muted hover:text-fg" onClick={() => { setRecovery(!recovery); setSecret(""); setWrong(0); }}>
          {recovery ? "Use the passphrase instead" : "Forgot the passphrase? Use the recovery code"}
        </button>
      </form>
    </div>
  );
}
