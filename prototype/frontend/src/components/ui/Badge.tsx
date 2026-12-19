"use client";

type Tone = "neutral" | "blue" | "success" | "warning" | "danger";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "bg-slate-100 text-slate-700 border-slate-200",
  blue: "bg-blue-50 text-[#0066FF] border-blue-200/80",
  success: "bg-emerald-50 text-[#059669] border-emerald-200/80",
  warning: "bg-amber-50 text-[#D97706] border-amber-200/80",
  danger: "bg-red-50 text-[#DC2626] border-red-200/80",
};

const DOT_CLASSES: Record<Tone, string> = {
  neutral: "bg-slate-400",
  blue: "bg-[#0066FF]",
  success: "bg-[#059669]",
  warning: "bg-[#D97706]",
  danger: "bg-[#DC2626]",
};

export function Badge({
  children,
  tone = "neutral",
  dot = false,
}: {
  children: React.ReactNode;
  tone?: Tone;
  dot?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-5 ${TONE_CLASSES[tone]}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_CLASSES[tone]}`} />}
      {children}
    </span>
  );
}

export function deliveryTone(status: string): Tone {
  if (status === "CUSTOMER_CONFIRMED" || status === "RESOLVED") return "success";
  if (status === "DISPUTED") return "danger";
  if (status === "RIDER_REPORTED_DELIVERED" || status === "OUT_FOR_DELIVERY" || status === "RESCHEDULED")
    return "warning";
  if (status === "ACCEPTED" || status === "PREPARING" || status === "PACKED") return "blue";
  return "neutral";
}
