import type { ReactNode } from "react";

type BadgeTone =
  "neutral" | "brand" | "veg" | "egg" | "nonveg" | "jain" | "success" | "warn" | "danger";

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-stone-100 text-stone-700 ring-stone-200/80",
  brand: "bg-brand-50 text-brand-700 ring-brand-200/80",
  veg: "bg-emerald-50 text-emerald-700 ring-emerald-200/80",
  egg: "bg-amber-50 text-amber-800 ring-amber-200/80",
  nonveg: "bg-rose-50 text-rose-700 ring-rose-200/80",
  jain: "bg-lime-50 text-lime-800 ring-lime-200/80",
  success: "bg-emerald-50 text-emerald-700 ring-emerald-200/80",
  warn: "bg-amber-50 text-amber-800 ring-amber-200/80",
  danger: "bg-red-50 text-red-700 ring-red-200/80",
};

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
