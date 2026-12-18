import { useId } from "react";

/**
 * EduDesk mark (concept D): a teacher's desk with a glowing laptop, a pencil and a check mark,
 * on a navy-blue tile. Kept in sync with brand/edudesk-icon.svg (the source of the app icons).
 */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  const uid = useId().replace(/:/g, "");
  const id = (name: string) => `ed-${name}-${uid}`;
  const url = (name: string) => `url(#${id(name)})`;
  // A tighter glow keeps the shapes readable at sidebar sizes.
  const glow = size < 48 ? 4 : 7;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" className={className} role="img" aria-label="EduDesk">
      <defs>
        <linearGradient id={id("bg")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#132447" />
          <stop offset="1" stopColor="#0B1428" />
        </linearGradient>
        <radialGradient id={id("halo")} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#22D3EE" stopOpacity=".32" />
          <stop offset="1" stopColor="#22D3EE" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id("screen")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8CF7EC" />
          <stop offset=".45" stopColor="#18D3E0" />
          <stop offset="1" stopColor="#1E88E5" />
        </linearGradient>
        <linearGradient id={id("top")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2E3A57" />
          <stop offset="1" stopColor="#253049" />
        </linearGradient>
        <linearGradient id={id("base")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#4B5A7D" />
          <stop offset="1" stopColor="#36435F" />
        </linearGradient>
        <filter id={id("glow")} x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation={glow} result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="512" height="512" rx="112" fill={url("bg")} />
      <rect x="2" y="2" width="508" height="508" rx="110" fill="none" stroke="#FFFFFF" strokeOpacity=".07" strokeWidth="4" />

      <g transform="translate(0 -14)">
        <ellipse cx="258" cy="200" rx="150" ry="110" fill={url("halo")} />
        {/* desk */}
        <path d="M141 328h24l-19 80a7 7 0 0 1-7 5h-9a6 6 0 0 1-6-7z" fill="#202A41" />
        <path d="M347 328h24l17 78a6 6 0 0 1-6 7h-9a7 7 0 0 1-7-5z" fill="#202A41" />
        <path d="M110 296h292l-4 27a9 9 0 0 1-9 8H123a9 9 0 0 1-9-8z" fill="#1C2539" />
        <path d="M119 239h274a10 10 0 0 1 9 6l20 35a5 5 0 0 1-4 8H94a5 5 0 0 1-4-8l20-35a10 10 0 0 1 9-6z" fill={url("top")} />
        <rect x="88" y="285" width="336" height="13" rx="5" fill="#1A2236" />
        <path d="M121 240.5h270" stroke="#FFFFFF" strokeOpacity=".08" strokeWidth="2" />
        {/* laptop base */}
        <path d="M163 268h178" stroke="#0B1222" strokeOpacity=".55" strokeWidth="5" strokeLinecap="round" />
        <path d="M173 240h154l16 18a5 5 0 0 1-4 8H161a5 5 0 0 1-4-8z" fill={url("base")} />
        <path d="M175 241.5h150" stroke="#FFFFFF" strokeOpacity=".2" strokeWidth="2" />
        <path d="M160 264h182" stroke="#1C2539" strokeWidth="3" strokeLinecap="round" />
        {/* laptop screen */}
        <g filter={url("glow")}>
          <path
            d="M200 143h126a6 6 0 0 1 6 7l-12 84a7 7 0 0 1-7 6H187a6 6 0 0 1-6-7l12-84a7 7 0 0 1 7-6z"
            fill={url("screen")}
            stroke="#A5F3FC"
            strokeWidth="3.5"
          />
        </g>
        <path d="M204 152h110" stroke="#FFFFFF" strokeOpacity=".25" strokeWidth="3" strokeLinecap="round" />
        {/* pencil */}
        <g transform="translate(108 253) rotate(31)">
          <path d="M0 0l-9.5-22h19z" fill="#E2E8F0" opacity=".85" />
          <path d="M0 0l-3.4-8h6.8z" fill="#111827" />
          <rect x="-9.5" y="-101" width="19" height="79" fill="#1E3F7F" />
          <rect x="-9.5" y="-101" width="9.5" height="79" fill="#2F64C0" />
          <path d="M-9.5 -101h19v-8a9.5 9.5 0 0 0-19 0z" fill="#22D3EE" filter={url("glow")} />
        </g>
        {/* check mark */}
        <path d="M346 206l21 21 40-42" fill="none" stroke="#2DEBD0" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round" filter={url("glow")} />
      </g>
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`font-semibold tracking-tight ${className ?? ""}`}>
      <span className="text-fg">Edu</span>
      <span className="text-accent">Desk</span>
    </span>
  );
}
