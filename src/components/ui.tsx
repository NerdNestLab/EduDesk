import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md";

export function Button({
  variant = "secondary", size = "md", icon: IconC, children, className, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; icon?: LucideIcon }) {
  return (
    <button
      type="button"
      className={clsx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors whitespace-nowrap",
        "disabled:opacity-45",
        size === "sm" ? "h-7 px-2.5 text-xs" : "h-8.5 px-3 text-[13px]",
        variant === "primary" && "bg-accent text-accent-fg hover:bg-accent-hover",
        variant === "secondary" && "border border-line bg-surface-2 text-fg hover:bg-hover hover:border-line-strong",
        variant === "ghost" && "text-muted hover:bg-hover hover:text-fg",
        variant === "danger" && "border border-danger/40 text-danger hover:bg-danger/10",
        className,
      )}
      {...rest}
    >
      {IconC && <IconC size={size === "sm" ? 14 : 15} strokeWidth={2} />}
      {children}
    </button>
  );
}

export function IconButton({
  icon: IconC, label, active, className, shortcut, tipSide = "bottom", ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean; shortcut?: string; tipSide?: "bottom" | "right" | "top" }) {
  return (
    <Tooltip label={label} shortcut={shortcut} side={tipSide}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        className={clsx(
          "inline-flex h-8.5 w-8.5 items-center justify-center rounded-lg transition-colors disabled:opacity-40",
          active ? "bg-accent-soft text-accent" : "text-muted hover:bg-hover hover:text-fg",
          className,
        )}
        {...rest}
      >
        <IconC size={17} strokeWidth={1.9} />
      </button>
    </Tooltip>
  );
}

export function Tooltip({ label, shortcut, side = "bottom", children }: { label: string; shortcut?: string; side?: "bottom" | "right" | "top"; children: ReactNode }) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={clsx(
          "pointer-events-none absolute z-50 hidden whitespace-nowrap rounded-md border border-line-strong bg-surface-2 px-2 py-1 text-xs text-fg shadow-pop",
          "group-hover/tip:flex group-focus-within/tip:flex items-center gap-2 delay-300",
          side === "bottom" && "left-1/2 top-full mt-1.5 -translate-x-1/2",
          side === "top" && "left-1/2 bottom-full mb-1.5 -translate-x-1/2",
          side === "right" && "left-full top-1/2 ml-2 -translate-y-1/2",
        )}
      >
        {label}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </span>
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-line-strong bg-surface px-1 font-mono text-[10px] leading-4 text-muted">{children}</kbd>
  );
}

export function Card({ title, icon: IconC, actions, children, className, bodyClassName }: {
  title?: ReactNode; icon?: LucideIcon; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string;
}) {
  return (
    <section className={clsx("flex flex-col rounded-xl border border-line bg-surface", className)}>
      {(title || actions) && (
        <header className="flex items-center gap-2 px-4 pt-3.5 pb-2">
          {IconC && <IconC size={16} className="text-accent" strokeWidth={2} />}
          <h3 className="text-[13px] font-semibold text-fg">{title}</h3>
          <div className="ml-auto flex items-center gap-1">{actions}</div>
        </header>
      )}
      <div className={clsx("flex-1 px-4 pb-4", !title && !actions && "pt-4", bodyClassName)}>{children}</div>
    </section>
  );
}

export function Badge({ children, tone = "neutral", className }: {
  children: ReactNode; tone?: "neutral" | "accent" | "success" | "warning" | "danger" | "info" | "spark"; className?: string;
}) {
  return (
    <span
      className={clsx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap",
        tone === "neutral" && "bg-surface-2 text-muted border border-line",
        tone === "accent" && "bg-accent-soft text-accent",
        tone === "success" && "bg-success/12 text-success",
        tone === "warning" && "bg-warning/14 text-warning",
        tone === "danger" && "bg-danger/12 text-danger",
        tone === "info" && "bg-info/12 text-info",
        tone === "spark" && "bg-spark/12 text-spark",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Progress({ value, color, className }: { value: number; color?: string; className?: string }) {
  return (
    <div className={clsx("h-1.5 w-full overflow-hidden rounded-full bg-surface-2", className)} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full transition-[width]" style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: color ?? "var(--ed-accent)" }} />
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: string; icon?: LucideIcon; count?: number }>; value: T; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="flex items-center gap-1 border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={clsx(
            "relative -mb-px inline-flex h-9.5 items-center gap-1.5 px-3 text-[13px] font-medium transition-colors",
            value === t.id ? "text-fg" : "text-muted hover:text-fg",
          )}
        >
          {t.icon && <t.icon size={15} />}
          {t.label}
          {t.count !== undefined && <span className="rounded-full bg-surface-2 px-1.5 text-[11px] text-muted">{t.count}</span>}
          {value === t.id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon: IconC, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-6 py-10 text-center">
      <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
        <IconC size={20} />
      </div>
      <p className="text-sm font-semibold text-fg">{title}</p>
      {children && <p className="max-w-sm text-[13px] text-muted">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-medium text-subtle">{eyebrow}</div>}
        <h1 className="text-[22px] font-semibold tracking-tight text-fg">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-subtle">{hint}</span>}
    </label>
  );
}

/**
 * Input styles. Full width by default; pass a width through `inputCls("w-40")` rather than
 * appending it, because `w-full` comes later in the generated CSS and would win.
 */
export function inputCls(extra?: string): string {
  if (!extra) return inputClass;
  const base = /(^|\s)(w-|flex-1)/.test(extra) ? inputClass.replace(" w-full", "") : inputClass;
  return `${base} ${extra}`;
}

export const inputClass =
  "h-8.5 w-full rounded-lg border border-line bg-input px-2.5 text-[13px] text-fg placeholder:text-subtle outline-none focus:border-accent focus:ring-2 focus:ring-accent/25 disabled:opacity-50";

export const textareaClass =
  "w-full rounded-lg border border-line bg-input px-3 py-2 text-[13px] leading-relaxed text-fg placeholder:text-subtle outline-none focus:border-accent focus:ring-2 focus:ring-accent/25 resize-y";

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-40",
        checked ? "bg-accent" : "bg-line-strong",
      )}
    >
      <span className={clsx("inline-block h-4 w-4 rounded-full bg-white shadow transition-transform", checked ? "translate-x-4.5" : "translate-x-0.5")} />
    </button>
  );
}
