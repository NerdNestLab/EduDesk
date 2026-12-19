import type { JSX, ReactNode } from "react";

/**
 * Flat, multicolour module icons (24×24). Each icon uses 2–4 colours from one shared palette so the
 * set reads as a family. "Paper" parts use theme variables so they stay visible in dark and light.
 */

const C = {
  blue: "#3B82F6",
  blueDeep: "#2F5BD3",
  sky: "#60A5FA",
  cyan: "#22D3EE",
  teal: "#14B8A6",
  tealDeep: "#0D9488",
  green: "#22C55E",
  yellow: "#FBBF24",
  amber: "#F59E0B",
  amberDeep: "#D97706",
  orange: "#F97316",
  red: "#EF4444",
  pink: "#EC4899",
  purple: "#8B5CF6",
  lilac: "#C4B5FD",
  slate: "#94A3B8",
  slateDeep: "#64748B",
  paper: "var(--ed-icon-paper)",
  edge: "var(--ed-icon-edge)",
};

type P = { size: number; className?: string };

function Svg({ size, className, children }: P & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden focusable="false">
      {children}
    </svg>
  );
}

const paperProps = { fill: C.paper, stroke: C.edge, strokeWidth: 0.9 } as const;

export const COLOR_ICONS = {
  LayoutDashboard: (p: P) => (
    <Svg {...p}>
      <rect x="2.5" y="2.5" width="8.5" height="11" rx="2" fill={C.blue} />
      <rect x="13" y="2.5" width="8.5" height="7" rx="2" fill={C.orange} />
      <rect x="13" y="11.5" width="8.5" height="10" rx="2" fill={C.teal} />
      <rect x="2.5" y="15.5" width="8.5" height="6" rx="2" fill={C.yellow} />
    </Svg>
  ),

  CalendarDays: (p: P) => (
    <Svg {...p}>
      <rect x="2.5" y="4" width="19" height="17.5" rx="3" {...paperProps} />
      <path d="M2.5 7a3 3 0 0 1 3-3h13a3 3 0 0 1 3 3v2.5h-19z" fill={C.red} />
      <rect x="6.5" y="2" width="2.2" height="4.5" rx="1.1" fill={C.slateDeep} />
      <rect x="15.3" y="2" width="2.2" height="4.5" rx="1.1" fill={C.slateDeep} />
      <rect x="5.8" y="12" width="3.2" height="3.2" rx=".8" fill={C.blue} />
      <rect x="10.4" y="12" width="3.2" height="3.2" rx=".8" fill={C.slate} />
      <rect x="15" y="12" width="3.2" height="3.2" rx=".8" fill={C.orange} />
      <rect x="5.8" y="16.6" width="3.2" height="3.2" rx=".8" fill={C.teal} />
      <rect x="10.4" y="16.6" width="3.2" height="3.2" rx=".8" fill={C.blue} />
    </Svg>
  ),

  GraduationCap: (p: P) => (
    <Svg {...p}>
      <path d="M5.5 11v4.5c0 1.7 2.9 3 6.5 3s6.5-1.3 6.5-3V11L12 14z" fill={C.blueDeep} />
      <path d="M12 3.5 23 8.5 12 13.5 1 8.5z" fill={C.blue} />
      <path d="M12 3.5 23 8.5 12 13.5z" fill={C.sky} />
      <path d="M20 9.6v5.6" stroke={C.yellow} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="20" cy="16.4" r="1.7" fill={C.yellow} />
    </Svg>
  ),

  NotebookPen: (p: P) => (
    <Svg {...p}>
      <rect x="3" y="2.5" width="13" height="19" rx="2" fill={C.teal} />
      <rect x="3" y="2.5" width="3.2" height="19" rx="1.6" fill={C.tealDeep} />
      <path d="M8.5 7.5h5M8.5 11h5M8.5 14.5h3" stroke={C.paper} strokeWidth="1.5" strokeLinecap="round" />
      <g transform="rotate(35 18 13)">
        <rect x="16.5" y="5" width="3.5" height="12" rx=".6" fill={C.orange} />
        <rect x="16.5" y="5" width="3.5" height="2.3" rx=".6" fill={C.red} />
        <path d="M16.5 17h3.5l-1.75 3.4z" fill={C.yellow} />
      </g>
    </Svg>
  ),

  CalendarClock: (p: P) => (
    <Svg {...p}>
      <rect x="2" y="3.5" width="15" height="14.5" rx="2.5" fill={C.purple} />
      <path d="M2 6a2.5 2.5 0 0 1 2.5-2.5h10A2.5 2.5 0 0 1 17 6v2H2z" fill={C.lilac} />
      <rect x="4.6" y="10.2" width="2.6" height="2.6" rx=".6" fill={C.paper} />
      <rect x="8.4" y="10.2" width="2.6" height="2.6" rx=".6" fill={C.paper} />
      <rect x="4.6" y="14" width="2.6" height="2.6" rx=".6" fill={C.paper} />
      <circle cx="17" cy="16.5" r="6" fill={C.yellow} />
      <circle cx="17" cy="16.5" r="4.3" fill={C.paper} />
      <path d="M17 14v2.5l1.8 1.2" stroke={C.slateDeep} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  ),

  Network: (p: P) => (
    <Svg {...p}>
      <path d="M12 12 5 5.5M12 12l7-6.5M12 12v7.5" stroke={C.slate} strokeWidth="1.7" />
      <circle cx="12" cy="12" r="3.6" fill={C.teal} />
      <circle cx="5" cy="5.5" r="2.9" fill={C.orange} />
      <circle cx="19" cy="5.5" r="2.9" fill={C.purple} />
      <circle cx="12" cy="19.5" r="2.9" fill={C.blue} />
    </Svg>
  ),

  Library: (p: P) => (
    <Svg {...p}>
      <rect x="2.8" y="4" width="4.6" height="15.5" rx="1" fill={C.red} />
      <rect x="8.4" y="6.2" width="4.6" height="13.3" rx="1" fill={C.blue} />
      <rect x="14.6" y="4.6" width="4.6" height="15" rx="1" transform="rotate(12 16.9 19.6)" fill={C.yellow} />
      <path d="M2.8 7.5h4.6M8.4 9.5h4.6" stroke={C.paper} strokeWidth="1.2" opacity=".85" />
      <rect x="1.8" y="19.5" width="20.4" height="2.3" rx="1.15" fill={C.slate} />
    </Svg>
  ),

  Users: (p: P) => (
    <Svg {...p}>
      <circle cx="16.2" cy="7.2" r="3.1" fill={C.tealDeep} />
      <path d="M11 18.3a5.2 5.2 0 0 1 10.4 0v1.4H11z" fill={C.teal} />
      <circle cx="9" cy="8.8" r="3.5" fill={C.orange} />
      <path d="M2.8 20.8a6.2 6.2 0 0 1 12.4 0v.7H2.8z" fill={C.blue} />
    </Svg>
  ),

  ClipboardCheck: (p: P) => (
    <Svg {...p}>
      <rect x="4" y="3.5" width="16" height="18.5" rx="2.5" fill={C.orange} />
      <rect x="6.5" y="6" width="11" height="13.5" rx="1" fill={C.paper} />
      <rect x="8.5" y="2" width="7" height="3.6" rx="1.2" fill={C.slateDeep} />
      <path d="M8.6 12.8l2.3 2.3 4.6-4.7" stroke={C.green} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  ),

  UserRoundCheck: (p: P) => (
    <Svg {...p}>
      <circle cx="9.5" cy="7.8" r="3.7" fill={C.lilac} />
      <path d="M3 20.3a6.5 6.5 0 0 1 13 0v.9H3z" fill={C.purple} />
      <circle cx="17.6" cy="16.6" r="5" fill={C.green} />
      <path d="M15.3 16.7l1.6 1.6 3-3.1" stroke={C.paper} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  ),

  Presentation: (p: P) => (
    <Svg {...p}>
      <path d="M12 16.5v3.2M12 19.5l-4 2.6M12 19.5l4 2.6" stroke={C.slate} strokeWidth="1.7" strokeLinecap="round" />
      <rect x="2.5" y="3" width="19" height="13.5" rx="1.8" fill={C.blue} />
      <rect x="4" y="4.6" width="16" height="10.3" rx="1" fill={C.paper} />
      <rect x="6.5" y="10" width="2.6" height="3.5" rx=".4" fill={C.orange} />
      <rect x="10.7" y="7" width="2.6" height="6.5" rx=".4" fill={C.teal} />
      <rect x="14.9" y="8.8" width="2.6" height="4.7" rx=".4" fill={C.red} />
    </Svg>
  ),

  Workflow: (p: P) => (
    <Svg {...p}>
      <path d="M12 8v3.5M6.5 15v-2a1.5 1.5 0 0 1 1.5-1.5h8a1.5 1.5 0 0 1 1.5 1.5v2" stroke={C.slate} strokeWidth="1.7" fill="none" />
      <rect x="8" y="2.5" width="8" height="5.5" rx="1.6" fill={C.yellow} />
      <rect x="2.5" y="15" width="8" height="6.2" rx="1.6" fill={C.teal} />
      <rect x="13.5" y="15" width="8" height="6.2" rx="1.6" fill={C.pink} />
    </Svg>
  ),

  SlidersHorizontal: (p: P) => (
    <Svg {...p}>
      <path d="M3 6h18M3 12h18M3 18h18" stroke={C.slate} strokeWidth="2" strokeLinecap="round" opacity=".55" />
      <path d="M3 6h5" stroke={C.red} strokeWidth="2" strokeLinecap="round" />
      <path d="M3 12h12.5" stroke={C.yellow} strokeWidth="2" strokeLinecap="round" />
      <path d="M3 18h7.5" stroke={C.blue} strokeWidth="2" strokeLinecap="round" />
      <circle cx="8" cy="6" r="2.7" fill={C.red} />
      <circle cx="15.5" cy="12" r="2.7" fill={C.yellow} />
      <circle cx="10.5" cy="18" r="2.7" fill={C.blue} />
    </Svg>
  ),

  Sparkles: (p: P) => (
    <Svg {...p}>
      <path d="M10 3c.9 4.2 2.8 6.1 7 7-4.2.9-6.1 2.8-7 7-.9-4.2-2.8-6.1-7-7 4.2-.9 6.1-2.8 7-7z" fill={C.cyan} />
      <path d="M18 13.4c.45 2 1.35 2.95 3.4 3.4-2.05.45-2.95 1.35-3.4 3.4-.45-2.05-1.35-2.95-3.4-3.4 2.05-.45 2.95-1.4 3.4-3.4z" fill={C.purple} />
      <circle cx="19" cy="5" r="1.6" fill={C.yellow} />
    </Svg>
  ),

  FlaskConical: (p: P) => (
    <Svg {...p}>
      <path d="M10 3.5v5.2L4.6 18.4A2.2 2.2 0 0 0 6.5 21.5h11a2.2 2.2 0 0 0 1.9-3.1L14 8.7V3.5z" {...paperProps} />
      <path d="M7.4 13.5h9.2l2.8 4.9a2.2 2.2 0 0 1-1.9 3.1h-11a2.2 2.2 0 0 1-1.9-3.1z" fill={C.purple} />
      <circle cx="10.3" cy="17.6" r="1.1" fill={C.lilac} />
      <circle cx="13.9" cy="15.8" r=".85" fill={C.lilac} />
      <rect x="8.4" y="1.8" width="7.2" height="2.2" rx="1.1" fill={C.teal} />
    </Svg>
  ),

  BookOpenText: (p: P) => (
    <Svg {...p}>
      <path d="M12 6.5C9.5 4.8 6 4.3 2.5 5v13.5c3.5-.7 7-.2 9.5 1.5z" fill={C.blue} />
      <path d="M12 6.5c2.5-1.7 6-2.2 9.5-1.5v13.5c-3.5-.7-7-.2-9.5 1.5z" fill={C.cyan} />
      <path d="M5 9c1.8-.2 3.4.1 4.8.8M5 12c1.8-.2 3.4.1 4.8.8M5 15c1.4-.2 2.8 0 3.8.5" stroke={C.paper} strokeWidth="1.2" strokeLinecap="round" fill="none" opacity=".9" />
      <path d="M15.5 4.9v6.4l1.7-1.3 1.7 1.3V4.6z" fill={C.orange} />
    </Svg>
  ),

  BadgeCheck: (p: P) => (
    <Svg {...p}>
      <rect x="3" y="2.5" width="13" height="17" rx="2" {...paperProps} />
      <path d="M6 7h7M6 10.5h7M6 14h3.5" stroke={C.slate} strokeWidth="1.4" strokeLinecap="round" />
      <path d="M18.8 18.3l2.8 2.8" stroke={C.slateDeep} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="15.6" cy="15.1" r="4.2" fill="#BAE6FD" stroke={C.red} strokeWidth="2" />
      <path d="M13.8 15.2l1.2 1.2 2.4-2.5" stroke={C.green} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  ),

  ChartColumn: (p: P) => (
    <Svg {...p}>
      <rect x="2.6" y="14" width="3.7" height="7.5" rx=".8" fill={C.teal} />
      <rect x="7.8" y="11" width="3.7" height="10.5" rx=".8" fill={C.yellow} />
      <rect x="13" y="12.8" width="3.7" height="8.7" rx=".8" fill={C.orange} />
      <rect x="18.2" y="8.5" width="3.7" height="13" rx=".8" fill={C.blue} />
      <path d="M3 9.5 8 5.5l4 2.8 6.3-5.6" stroke={C.red} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M15.7 2.4h3.1v3.1" stroke={C.red} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  ),

  Award: (p: P) => (
    <Svg {...p}>
      <path d="M8.2 13 5.6 21.5l3.4-1.5 2 2.5 1-7.6z" fill={C.blue} />
      <path d="M15.8 13l2.6 8.5-3.4-1.5-2 2.5-1-7.6z" fill={C.red} />
      <circle cx="12" cy="9.4" r="6.6" fill={C.yellow} />
      <circle cx="12" cy="9.4" r="4.6" fill={C.orange} />
      <path d="M12 6.3l.95 1.95 2.1.3-1.52 1.48.36 2.1L12 11.1l-1.89 1.03.36-2.1-1.52-1.48 2.1-.3z" fill="#FEF3C7" />
    </Svg>
  ),

  StickyNote: (p: P) => (
    <Svg {...p}>
      <path d="M3.5 3.5h17V15l-6 6h-11z" fill={C.yellow} />
      <path d="M20.5 15H16a1.5 1.5 0 0 0-1.5 1.5V21z" fill={C.amberDeep} />
      <path d="M7 8.8h9.5M7 12.3h7" stroke="#92400E" strokeOpacity=".55" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="12" cy="4" r="1.9" fill={C.red} />
    </Svg>
  ),

  PackageOpen: (p: P) => (
    <Svg {...p}>
      <path d="M12 11.5 3 7.5V17l9 4.5z" fill={C.amberDeep} />
      <path d="M12 11.5l9-4V17l-9 4.5z" fill={C.amber} />
      <path d="M3 7.5 12 3.5l9 4-9 4z" fill="#FCD34D" />
      <path d="M7.5 5.5l9 4v3.2" stroke="#FEF3C7" strokeWidth="1.6" strokeLinejoin="round" fill="none" />
    </Svg>
  ),

  Globe: (p: P) => (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9.5" fill={C.blue} />
      <path d="M7 6.2c1.5.3 2.2 1.5 1.8 2.8-.5 1.4 1.2 2 1 3.5-.2 1.3-1.7 1.4-2 2.8-.2 1-1 1.6-2.2 1.2A9.5 9.5 0 0 1 7 6.2z" fill={C.green} />
      <path d="M14.5 3.3c.4 1.4 1.8 1.8 2.6 2.6.9 1-.2 2.1.8 3 1 .8 2.3.3 3.5.8A9.5 9.5 0 0 0 14.5 3.3z" fill={C.green} />
      <path d="M13.5 14.5c1.2-.5 2.6.3 2.8 1.6.2 1.4-.9 2.6-1 4a9.6 9.6 0 0 1-2.5.9c-.4-1.4.3-2.5-.3-3.7-.5-1.3.1-2.3 1-2.8z" fill={C.green} />
    </Svg>
  ),

  Puzzle: (p: P) => (
    <Svg {...p}>
      <path d="M3 9.5A1.5 1.5 0 0 1 4.5 8H8a2.5 2.5 0 1 1 5 0h3.5A1.5 1.5 0 0 1 18 9.5V13a2.5 2.5 0 1 1 0 5v1.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 3 19.5z" fill={C.purple} />
      <path d="M3 14.5h4.2a2.3 2.3 0 1 0 0-1H3z" fill={C.lilac} />
      <circle cx="10.5" cy="5.5" r="1" fill={C.lilac} />
    </Svg>
  ),

  Blocks: (p: P) => (
    <Svg {...p}>
      <rect x="2.5" y="2.5" width="8.5" height="8.5" rx="2" fill={C.blue} />
      <rect x="2.5" y="13" width="8.5" height="8.5" rx="2" fill={C.green} />
      <rect x="13" y="13" width="8.5" height="8.5" rx="2" fill={C.orange} />
      <rect x="13.7" y="3.3" width="7" height="7" rx="1.8" transform="rotate(45 17.2 6.8)" fill={C.purple} />
    </Svg>
  ),

  Settings: (p: P) => (
    <Svg {...p}>
      <g fill={C.slateDeep}>
        {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
          <rect key={a} x="10.5" y="1.6" width="3" height="4.4" rx=".9" transform={`rotate(${a} 12 12)`} />
        ))}
      </g>
      <circle cx="12" cy="12" r="7.2" fill={C.slateDeep} />
      <circle cx="12" cy="12" r="5.2" fill={C.blue} />
      <circle cx="12" cy="12" r="2.3" fill={C.yellow} />
    </Svg>
  ),
} satisfies Record<string, (p: P) => JSX.Element>;
