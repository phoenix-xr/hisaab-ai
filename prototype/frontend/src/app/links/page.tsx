"use client";

import { ArrowUpRight, Globe, LayoutDashboard, MessageCircle } from "lucide-react";

const LINKS = [
  {
    step: "Step 1",
    stepTone: "bg-[#EFF6FF] text-[#0066FF] border-blue-200",
    title: "Open Merchant Dashboard",
    subtitle: "Keep this window open to watch live orders, approvals, disputes, and Paytm collections update automatically.",
    href: "https://frontend-bay-eight-lbfvweqbk9.vercel.app",
    icon: LayoutDashboard,
    accent: "bg-[#EFF6FF] text-[#0066FF]",
  },
  {
    step: "Step 2",
    stepTone: "bg-[#ECFDF5] text-[#059669] border-emerald-200",
    title: "Open WhatsApp Chatbot Demo (Separate Window)",
    subtitle: "Place side-by-side with Step 1 and chat as a customer to see instant real-time changes on the dashboard.",
    href: "https://frontend-bay-eight-lbfvweqbk9.vercel.app/whatsapp",
    icon: MessageCircle,
    accent: "bg-[#ECFDF5] text-[#059669]",
  },
  {
    step: "Overview",
    stepTone: "bg-slate-100 text-[#64748B] border-slate-200",
    title: "Landing Page",
    subtitle: "Explore the Hisaab AI product vision and merchant overview.",
    href: "https://hisaab-ai-landing-three.vercel.app/",
    icon: Globe,
    accent: "bg-[#ECFEFF] text-[#00BAF2]",
  },
];

export default function DemoLinksPage() {
  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-[#F7F8FA] p-6">
      <div className="w-full max-w-lg space-y-5">
        <div className="text-center">
          <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-white shadow-xs ring-1 ring-[#E5E7EB]">
            <img src="/mark.svg" alt="Hisaab AI" className="h-6 w-6" />
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight text-[#0B1F3A]">
            Hisaab <span className="text-[#0066FF]">AI</span>
          </h1>
          <p className="mt-1 text-[13.5px] text-[#64748B]">
            Team XO · Interactive Judge Demo
          </p>
        </div>

        <div className="rounded-xl border border-blue-200/80 bg-[#EFF6FF]/70 px-4 py-3 text-center text-[13px] leading-relaxed text-[#0B1F3A]">
          <strong>For the best live demo:</strong> Open <strong>Step 1</strong> and{" "}
          <strong>Step 2</strong> simultaneously in two separate side-by-side windows so you can
          watch dashboard numbers, approvals, and bills update instantly as you chat.
        </div>

        <div className="space-y-3">
          {LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-start justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#0066FF] hover:shadow-md"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div
                    className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${item.accent}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <span
                      className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${item.stepTone}`}
                    >
                      {item.step}
                    </span>
                    <div className="mt-1.5 text-[15px] font-semibold text-[#111827] group-hover:text-[#0066FF]">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-[12.5px] leading-snug text-[#64748B]">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <ArrowUpRight className="mt-1 h-4.5 w-4.5 shrink-0 text-[#94A3B8] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#0066FF]" />
              </a>
            );
          })}
        </div>
      </div>
    </main>
  );
}
