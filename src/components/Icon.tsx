import {
  Award, BadgeCheck, Blocks, BookOpenText, CalendarClock, CalendarDays, ChartColumn, ClipboardCheck,
  FlaskConical, Globe, GraduationCap, LayoutDashboard, Library, Network, NotebookPen, PackageOpen,
  Presentation, Puzzle, Settings, SlidersHorizontal, Sparkles, StickyNote, UserRoundCheck, Users, Workflow,
  type LucideProps,
} from "lucide-react";
import { useUI } from "@/core/state/ui";
import { COLOR_ICONS } from "./ColorIcons";

const ICONS = {
  Award, BadgeCheck, Blocks, BookOpenText, CalendarClock, CalendarDays, ChartColumn, ClipboardCheck,
  FlaskConical, Globe, GraduationCap, LayoutDashboard, Library, Network, NotebookPen, PackageOpen,
  Presentation, Puzzle, Settings, SlidersHorizontal, Sparkles, StickyNote, UserRoundCheck, Users, Workflow,
} as const;

export type IconName = keyof typeof ICONS;

/** Module icon: the flat multicolour set by default, or monochrome line icons (Settings → Appearance). */
export function Icon({ name, ...props }: { name: IconName } & LucideProps) {
  const style = useUI((s) => s.iconStyle);
  if (style === "color") {
    const Colored = COLOR_ICONS[name];
    const size = typeof props.size === "number" ? props.size : Number(props.size ?? 24);
    return <Colored size={size} className={props.className} />;
  }
  const Line = ICONS[name];
  return <Line aria-hidden {...props} />;
}
