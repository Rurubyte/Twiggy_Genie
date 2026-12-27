"use client";

import Image from "next/image";

// Flip to true after placing your logo file at public/logo.png
export const HAS_CUSTOM_LOGO = false;

export function BrandLogo({ size = 36 }: { size?: number }) {
  if (HAS_CUSTOM_LOGO) {
    return (
      <Image
        src="/logo.png"
        alt="Twiggy Genie"
        width={size}
        height={size}
        className="rounded-xl object-contain shrink-0"
        priority
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-xl bg-gradient-to-br from-orange-500 via-orange-600 to-amber-500 text-white shadow-sm shadow-orange-500/30 flex items-center justify-center shrink-0 border border-white/25"
      aria-label="Twiggy Genie logo"
    >
      <svg width={Math.round(size * 0.58)} height={Math.round(size * 0.58)} viewBox="0 0 24 24" fill="none">
        <path d="M5 13a7 7 0 0 1 14 0" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M3 13h18M6 17h12" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M12 3.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2Z" fill="currentColor" />
      </svg>
    </div>
  );
}

type StickerTone = "jain" | "safe" | "top" | "fast" | "late" | "closed" | "offhours" | "guard";

const STICKER_STYLES: Record<StickerTone, { bg: string; text: string; ring: string; tilt: string }> = {
  jain: { bg: "bg-emerald-600", text: "text-white", ring: "ring-white dark:ring-zinc-900", tilt: "-rotate-2" },
  safe: { bg: "bg-teal-600", text: "text-white", ring: "ring-white dark:ring-zinc-900", tilt: "rotate-1" },
  top: { bg: "bg-amber-400", text: "text-zinc-950", ring: "ring-white dark:ring-zinc-900", tilt: "-rotate-1" },
  fast: { bg: "bg-orange-600", text: "text-white", ring: "ring-white dark:ring-zinc-900", tilt: "rotate-2" },
  late: { bg: "bg-indigo-600", text: "text-white", ring: "ring-white dark:ring-zinc-900", tilt: "-rotate-1" },
  closed: { bg: "bg-rose-600", text: "text-white", ring: "ring-white dark:ring-zinc-900", tilt: "rotate-1" },
  offhours: { bg: "bg-amber-500", text: "text-zinc-950", ring: "ring-white dark:ring-zinc-900", tilt: "-rotate-2" },
  guard: { bg: "bg-zinc-900 dark:bg-zinc-100", text: "text-white dark:text-zinc-900", ring: "ring-white dark:ring-zinc-900", tilt: "rotate-1" },
};

export function StickerBadge({
  label,
  tone,
  tilted = false,
}: {
  label: string;
  tone: StickerTone;
  tilted?: boolean;
}) {
  const s = STICKER_STYLES[tone];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider shadow-sm ring-2 ${s.bg} ${s.text} ${s.ring} ${tilted ? s.tilt : ""}`}
    >
      {label}
    </span>
  );
}

type ThemePreset = {
  gradient: string;
  accent: string;
  tag: string;
  icon: "bowl" | "dosa" | "pizza" | "thali" | "flame" | "cup";
};

function resolveCuisineTheme(cuisine: string): ThemePreset {
  const c = cuisine.toLowerCase();
  if (c.includes("south") || c.includes("dosa") || c.includes("idli") || c.includes("coastal") || c.includes("kerala")) {
    return { gradient: "from-emerald-600 via-teal-600 to-lime-500", accent: "#ECFDF5", tag: "SOUTH", icon: "dosa" };
  }
  if (c.includes("chinese") || c.includes("asian") || c.includes("thai") || c.includes("ramen") || c.includes("noodle") || c.includes("japanese") || c.includes("sushi")) {
    return { gradient: "from-rose-600 via-red-600 to-orange-500", accent: "#FFF1F2", tag: "WOK", icon: "bowl" };
  }
  if (c.includes("italian") || c.includes("pizza") || c.includes("pasta") || c.includes("continental") || c.includes("mexican")) {
    return { gradient: "from-amber-500 via-orange-600 to-red-600", accent: "#FFFBEB", tag: "OVEN", icon: "pizza" };
  }
  if (c.includes("dessert") || c.includes("bakery") || c.includes("cafe") || c.includes("sweet") || c.includes("beverage")) {
    return { gradient: "from-fuchsia-600 via-pink-600 to-amber-500", accent: "#FDF2F8", tag: "CAFE", icon: "cup" };
  }
  if (c.includes("biryani") || c.includes("mughlai") || c.includes("kebab") || c.includes("tandoor") || c.includes("grill")) {
    return { gradient: "from-orange-700 via-amber-700 to-yellow-600", accent: "#FFF7ED", tag: "GRILL", icon: "flame" };
  }
  return { gradient: "from-orange-500 via-amber-600 to-rose-500", accent: "#FFF7ED", tag: "THALI", icon: "thali" };
}

function DishGlyph({ icon, color }: { icon: ThemePreset["icon"]; color: string }) {
  switch (icon) {
    case "dosa":
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none">
          <ellipse cx="32" cy="40" rx="22" ry="9" fill={color} fillOpacity="0.22" stroke={color} strokeWidth="2.2" />
          <path d="M16 37L38 17l10 12-19 13" fill={color} fillOpacity="0.35" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="22" cy="40" r="3" fill={color} />
          <circle cx="44" cy="41" r="2.5" fill={color} fillOpacity="0.85" />
        </svg>
      );
    case "bowl":
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none">
          <path d="M12 31h40c0 12-8.5 21-20 21S12 43 12 31Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.2" />
          <path d="M22 25c2-4-2-7 0-11M32 24c2-4-2-7 0-11M42 25c2-4-2-7 0-11" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
          <path d="M36 30l16-14" stroke={color} strokeWidth="2.3" strokeLinecap="round" />
        </svg>
      );
    case "pizza":
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none">
          <path d="M32 10L53 48a34 34 0 0 1-42 0L32 10Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M14.5 43.5a30 30 0 0 0 35 0" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="32" cy="29" r="3.2" fill={color} />
          <circle cx="24" cy="39" r="2.6" fill={color} fillOpacity="0.9" />
          <circle cx="40" cy="38" r="2.6" fill={color} fillOpacity="0.9" />
        </svg>
      );
    case "cup":
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none">
          <path d="M16 26h26v13a13 13 0 0 1-26 0V26Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.2" />
          <path d="M42 29h4a5 5 0 0 1 0 10h-4" stroke={color} strokeWidth="2.2" />
          <path d="M23 20c1.5-3-1.5-5 0-8M31 20c1.5-3-1.5-5 0-8" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
          <path d="M14 52h32" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case "flame":
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none">
          <path d="M14 34h36l-3 15H17l-3-15Z" fill={color} fillOpacity="0.25" stroke={color} strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M32 10c7 7 8 13 0 18-8-5-7-11 0-18Z" fill={color} fillOpacity="0.38" stroke={color} strokeWidth="2" />
          <path d="M11 34h42" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 64 64" className="w-full h-full" fill="none">
          <circle cx="32" cy="34" r="20" fill={color} fillOpacity="0.18" stroke={color} strokeWidth="2.2" />
          <circle cx="24" cy="28" r="5" fill={color} fillOpacity="0.38" stroke={color} strokeWidth="1.8" />
          <circle cx="39" cy="27" r="4.5" fill={color} fillOpacity="0.38" stroke={color} strokeWidth="1.8" />
          <circle cx="31" cy="41" r="6" fill={color} fillOpacity="0.32" stroke={color} strokeWidth="1.8" />
        </svg>
      );
  }
}

export function CuisineArt({
  cuisine,
  compact = false,
}: {
  cuisine: string;
  compact?: boolean;
}) {
  const theme = resolveCuisineTheme(cuisine);
  return (
    <div
      className={`relative overflow-hidden rounded-xl bg-gradient-to-br ${theme.gradient} ${
        compact ? "h-16 w-16 shrink-0" : "h-24 w-full"
      } flex items-center justify-center`}
    >
      <div
        className="absolute inset-0 opacity-20"
        style={{ backgroundImage: "radial-gradient(#fff 1px, transparent 1px)", backgroundSize: "10px 10px" }}
      />
      <div className={compact ? "relative w-11 h-11" : "relative w-16 h-16 drop-shadow-sm"}>
        <DishGlyph icon={theme.icon} color={theme.accent} />
      </div>
      {!compact && (
        <span className="absolute bottom-2 left-2.5 text-[10px] font-bold tracking-widest text-white/90 uppercase">
          {cuisine}
        </span>
      )}
    </div>
  );
}

export function RatingBar({ rating }: { rating: number }) {
  const pct = Math.max(0, Math.min(100, (rating / 5) * 100));
  const label =
    rating >= 4.6 ? "Top pick" : rating >= 4.2 ? "Crowd favorite" : rating >= 3.8 ? "Solid choice" : "Listed";
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="font-semibold text-zinc-900 dark:text-zinc-100">{rating.toFixed(1)}/5</span>
      <div className="h-1.5 w-16 rounded-full bg-zinc-200 dark:bg-zinc-700 overflow-hidden">
        <div
          className={`h-full rounded-full ${rating >= 4.5 ? "bg-emerald-500" : rating >= 4.0 ? "bg-amber-500" : "bg-orange-500"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <span className="text-[10px] text-zinc-500 dark:text-zinc-400">{label}</span>
    </div>
  );
}