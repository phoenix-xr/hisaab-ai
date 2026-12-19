"use client";

import { ArrowUpRight, LayoutDashboard, MessageCircle, Globe } from "lucide-react";

const LINKS = [
  {
    title: "Merchant Dashboard",
    subtitle: "Live operations, approvals, disputes, and Paytm finance ledger",
    href: "https://frontend-bay-eight-lbfvweqbk9.vercel.app",
    icon: LayoutDashboard,
    accent: "bg-[#EFF6FF] text-[#0066FF]",
  },
  {
    title: "WhatsApp Chatbot Demo",
    subtitle: "Customer WhatsApp phone simulator connected to Vertex AI agent",
    href: "https://frontend-bay-eight-lbfvweqbk9.vercel.app/whatsapp",
    icon: MessageCircle,
    accent: "bg-[#ECFDF5] text-[#059669]",
  },
  {
    title: "Landing Page",
    subtitle: "Product overview and Hisaab AI showcase",
    href: "https://hisaab-ai-landing-three.vercel.app/",
    icon: Globe,
    accent: "bg-[#ECFEFF] text-[#00BAF2]",
  },
];

export default function DemoLinksPage() {
  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-[#F7F8FA] p-6">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center">
          <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-white shadow-xs ring-1 ring-[#E5E7EB]">
            <img src="/mark.svg" alt="Hisaab AI" className="h-6 w-6" />
          </div>
          <h1 className="text-[22px] font-semibold tracking-tight text-[#0B1F3A]">
            Hisaab <span className="text-[#0066FF]">AI</span>
          </h1>
          <p className="mt-1 text-[13.5px] text-[#64748B]">
            Team XO · Live Hackathon Demo Links
          </p>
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
                className="group flex items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#0066FF] hover:shadow-md"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${item.accent}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold text-[#111827] group-hover:text-[#0066FF]">
                      {item.title}
                    </div>
                    <div className="truncate text-[12.5px] text-[#64748B]">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <ArrowUpRight className="h-4.5 w-4.5 shrink-0 text-[#94A3B8] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#0066FF]" />
              </a>
            );
          })}
        </div>
      </div>
    </main>
  );
}
