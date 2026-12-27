"use client";

import { useState } from "react";

export function LogoMark({ size = 32 }: { size?: number }) {
  const [failed, setFailed] = useState(false);

  if (!failed) {
    return (
      <img
        src="/images/logo.png"
        alt="Twiggy Genie"
        width={size}
        height={size}
        onError={() => setFailed(true)}
        className="rounded-lg object-cover border border-white/10 shrink-0"
      />
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className="rounded-lg bg-[#111113] border border-white/10 flex items-center justify-center shrink-0"
      aria-label="Twiggy Genie"
    >
      <svg width={Math.round(size * 0.62)} height={Math.round(size * 0.62)} viewBox="0 0 24 24" fill="none">
        <path d="M4 17h16M5.5 15c0-4.2 3.1-7.5 6.8-7.5 2.1 0 3.7 1.3 5 1.3 1.1 0 2.1-.6 2.8-1.4-.4 1.6-1.4 3.4-2.6 4.7-1 1.1-1.9 2-2.4 2.9" stroke="#FF6A00" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12 2.5l.65 1.55 1.55.65-1.55.65-.65 1.55-.65-1.55-1.55-.65 1.55-.65.65-1.55Z" stroke="#FF6A00" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export function FoodPhoto({
  src,
  alt,
  label,
  className = "",
  eager = false,
}: {
  src: string;
  alt: string;
  label: string;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-[#18181C] via-[#131316] to-[#0B0B0D] text-[#A1A1AA] text-[10px] font-mono uppercase tracking-wider px-2 text-center ${className}`}
      >
        {label}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? "eager" : "lazy"}
      onError={() => setFailed(true)}
      className={`object-cover bg-[#18181C] ${className}`}
    />
  );
}

export function VegDot({ vegType }: { vegType: "veg" | "egg" | "nonveg" }) {
  const tone =
    vegType === "veg"
      ? "border-[#10B981] text-[#10B981]"
      : vegType === "egg"
      ? "border-[#F59E0B] text-[#F59E0B]"
      : "border-[#F43F5E] text-[#F43F5E]";
  return (
    <span
      className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border shrink-0 ${tone}`}
      title={vegType}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
    </span>
  );
}

export function SpicePips({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(5, Math.round(level)));
  return (
    <span className="inline-flex items-center gap-0.5" title={`Spice ${clamped}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className={`h-1.5 w-1.5 rounded-full ${i <= clamped ? "bg-[#FF6A00]" : "bg-[#27272A]"}`}
        />
      ))}
    </span>
  );
}

export function RatingMeter({ rating }: { rating: number }) {
  const pct = Math.max(0, Math.min(100, (rating / 5) * 100));
  const barColor =
    rating >= 4.5 ? "bg-[#10B981]" : rating >= 4.0 ? "bg-[#FF6A00]" : "bg-[#F59E0B]";
  return (
    <div className="inline-flex items-center gap-2 text-[11px] font-mono tabular-nums">
      <span className="text-[#F4F4F5] font-medium">{rating.toFixed(1)}</span>
      <div className="h-1 w-14 rounded-full bg-[#27272A] overflow-hidden">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function SafetyTag({
  tone,
  children,
}: {
  tone: "safe" | "danger" | "warn" | "neutral" | "accent";
  children: React.ReactNode;
}) {
  const styles: Record<typeof tone, string> = {
    safe: "bg-[#0B2920] text-[#6EE7B7] border-[#10B981]/30",
    danger: "bg-[#2E1018] text-[#FDA4AF] border-[#F43F5E]/30",
    warn: "bg-[#2C200B] text-[#FCD34D] border-[#F59E0B]/30",
    accent: "bg-[#FF6A00]/15 text-[#FF9B54] border-[#FF6A00]/35",
    neutral: "bg-[#18181C] text-[#A1A1AA] border-white/10",
  };
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide whitespace-nowrap ${styles[tone]}`}>
      {children}
    </span>
  );
}