import { Check, Cloud, Cpu, EyeOff, Send, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button } from "@/components/ui";
import { CLASS_LABELS, TASK_LABELS, type Payload } from "@/core/ai/api";

/**
 * "What will be sent": the exact request after the policy gate and the redactor, as Rust built
 * it. The placeholder table is shown here only; it never leaves this computer.
 */
export function PayloadDialog({ payload, task, onCancel, onSend, offerRemember }: {
  payload: Payload; task: string; onCancel: () => void; onSend: (remember: boolean) => void; offerRemember: boolean;
}) {
  const [remember, setRemember] = useState(true);
  const [showText, setShowText] = useState(false);
  const local = payload.locality === "local";
  const placeholders = Object.entries(payload.placeholders);
  const chars = payload.request.system.length + payload.request.messages.reduce((n, [, t]) => n + t.length, 0);

  return (
    <Dialog
      title="What will be sent"
      onClose={onCancel}
      width={620}
      footer={
        <>
          {offerRemember && (
            <label className="mr-auto flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Don't show this again for {TASK_LABELS[task]?.toLowerCase() ?? task}
            </label>
          )}
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" icon={Send} onClick={() => onSend(offerRemember && remember)}>Send</Button>
        </>
      }
    >
      <div className="space-y-4 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          {local ? <Cpu size={16} className="text-success" /> : <Cloud size={16} className="text-muted" />}
          <span className="font-medium">{payload.profileName}</span>
          <span className="font-mono text-xs text-muted">{payload.model}</span>
          <Badge tone={local ? "success" : "neutral"}>{local ? "Stays on this computer" : "Sent over the internet"}</Badge>
        </div>

        <section>
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Included</h3>
          <ul className="space-y-1">
            {payload.included.map((i, n) => (
              <li key={n} className="flex items-center gap-2"><Check size={13} className="shrink-0 text-success" /><span className="truncate">{i.label}</span>
                <span className="ml-auto shrink-0 text-xs text-subtle">{CLASS_LABELS[i.class]}</span></li>
            ))}
          </ul>
        </section>

        {payload.dropped.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Left out</h3>
            <ul className="space-y-1">
              {payload.dropped.map((d, n) => (
                <li key={n} className="flex items-start gap-2"><EyeOff size={13} className="mt-0.5 shrink-0 text-muted" />
                  <span><span className="text-fg">{d.label}</span> <span className="text-xs text-muted">· {d.reason}</span></span></li>
              ))}
            </ul>
          </section>
        )}

        <section className="rounded-lg border border-success/30 bg-success/8 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-xs font-medium text-success">
            <ShieldCheck size={13} />
            {payload.redactions === 0
              ? "No private names, e-mail addresses, phone numbers or ID numbers were found."
              : `${payload.redactions} private detail${payload.redactions === 1 ? " was" : "s were"} replaced with placeholders.`}
          </div>
          {placeholders.length > 0 && (
            <div className="mt-2 max-h-28 overflow-y-auto">
              <table className="w-full text-xs">
                <tbody>
                  {placeholders.map(([p, real]) => (
                    <tr key={p}><td className="py-0.5 pr-3 font-mono text-muted">{p}</td><td className="py-0.5 text-fg">{real}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-[11px] text-muted">This table stays on your computer; replies show the real names again.</p>
            </div>
          )}
        </section>

        <section>
          <button className="text-xs font-medium text-accent hover:underline" onClick={() => setShowText((s) => !s)}>
            {showText ? "Hide the exact text" : `Show the exact text (${chars.toLocaleString()} characters)`}
          </button>
          {showText && (
            <div className="mt-2 max-h-72 space-y-2 overflow-y-auto rounded-lg border border-line bg-input p-3 font-mono text-[11.5px] leading-relaxed">
              <div><div className="mb-0.5 text-[10px] uppercase tracking-wider text-subtle">Instructions</div><div className="whitespace-pre-wrap text-muted">{payload.request.system}</div></div>
              {payload.request.messages.map(([role, text], n) => (
                <div key={n}><div className="mb-0.5 text-[10px] uppercase tracking-wider text-subtle">{role === "user" ? "You" : "Assistant"}</div><div className="whitespace-pre-wrap text-fg">{text}</div></div>
              ))}
            </div>
          )}
        </section>
        <p className="text-[11px] text-subtle">Fingerprint {payload.hash.slice(0, 12)}… · the usage log keeps only this fingerprint, never the text.</p>
      </div>
    </Dialog>
  );
}
