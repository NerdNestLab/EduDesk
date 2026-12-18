import type { Theme } from "@/core/documents/types";

/** A tiny picture of a theme: background, title bar and accent. */
export function ThemeSwatch({ theme: t }: { theme: Theme }) {
  return (
    <div className="flex aspect-[16/9] w-full flex-col justify-center gap-1 rounded-md border border-line/60 px-2" style={{ background: `#${t.background}` }}>
      <div className="h-1.5 w-3/5 rounded-full" style={{ background: `#${t.heading}` }} />
      <div className="flex items-center gap-1">
        <span className="h-1 w-1 rounded-full" style={{ background: `#${t.accent}` }} />
        <div className="h-1 w-2/5 rounded-full opacity-80" style={{ background: `#${t.text}` }} />
      </div>
      <div className="flex items-center gap-1">
        <span className="h-1 w-1 rounded-full" style={{ background: `#${t.accent}` }} />
        <div className="h-1 w-1/3 rounded-full opacity-80" style={{ background: `#${t.text}` }} />
      </div>
    </div>
  );
}
