"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bell,
  Calendar,
  ChevronDown,
  ExternalLink,
  MonitorPlay,
  RotateCcw,
  Search,
  Terminal,
} from "lucide-react";
import type { NavId } from "@/components/Sidebar";
import { getCategoryLabels } from "@/lib/categories";
import { formatShortDate, formatTimeAgo, getInitials } from "@/lib/format";
import type { Dispute, Merchant, OrderChangeRequest } from "@/types/api";

const PAGE_LABELS: Record<NavId, string> = {
  overview: "Overview",
  orders: "Orders & Deliveries",
  subscribers: "Subscribers",
  plans: "Subscription Plans",
  approvals: "Approval Requests",
  disputes: "Disputes",
  conversations: "Conversations",
  invoices: "Invoices",
  payments: "Payments",
  cash: "Cash Reconciliation",
  analytics: "Analytics",
  activity: "Activity Log",
  settings: "Settings",
  profile: "Merchant Profile",
};

interface TopBarProps {
  activePage: NavId;
  merchant: Merchant | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedDate: string;
  todayDate?: string;
  tomorrowDate?: string;
  fridayDate?: string;
  onDateChange: (d: string) => void;
  pendingApprovals: OrderChangeRequest[];
  openDisputes: Dispute[];
  onNavigate: (id: NavId) => void;
  onEnterPresentation: () => void;
  onResetDemo: () => Promise<void>;
  onOpenDiagnostics: () => void;
  resetting: boolean;
}

export function TopBar({
  activePage,
  merchant,
  searchQuery,
  onSearchChange,
  selectedDate,
  todayDate,
  tomorrowDate,
  fridayDate,
  onDateChange,
  pendingApprovals,
  openDisputes,
  onNavigate,
  onEnterPresentation,
  onResetDemo,
  onOpenDiagnostics,
  resetting,
}: TopBarProps) {
  const [bellOpen, setBellOpen] = useState(false);
  const [demoMenuOpen, setDemoMenuOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);
  const demoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false);
      if (demoRef.current && !demoRef.current.contains(e.target as Node)) setDemoMenuOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const cat = getCategoryLabels(merchant?.category);
  const pageTitle = activePage === "orders" ? cat.ordersNav : PAGE_LABELS[activePage];
  const notifCount = pendingApprovals.length + openDisputes.length;

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-6">
      {/* Breadcrumb / Page Title */}
      <div className="flex items-center gap-2 text-sm">
        <span className="text-[#64748B]">Workspace</span>
        <span className="text-[#CBD5E1]">/</span>
        <span className="font-semibold text-[#111827]">{pageTitle}</span>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-2.5">
        {/* Search */}
        <div className="relative hidden md:block">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search customers, orders..."
            className="h-8 w-56 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] text-[#111827] placeholder-[#64748B] outline-none transition-colors focus:border-[#0066FF] focus:bg-white"
          />
        </div>

        {/* Date Selector */}
        <div className="flex h-8 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[13px] text-[#111827]">
          <Calendar className="h-3.5 w-3.5 text-[#64748B]" />
          <select
            aria-label="Select business date"
            value={selectedDate}
            onChange={(e) => onDateChange(e.target.value)}
            className="bg-transparent text-[13px] font-medium outline-none"
          >
            {fridayDate && (
              <option value={fridayDate}>Friday, {formatShortDate(fridayDate)}</option>
            )}
            {todayDate && todayDate !== fridayDate && (
              <option value={todayDate}>Today, {formatShortDate(todayDate)}</option>
            )}
            {tomorrowDate && tomorrowDate !== fridayDate && (
              <option value={tomorrowDate}>Tomorrow, {formatShortDate(tomorrowDate)}</option>
            )}
            {selectedDate &&
              selectedDate !== fridayDate &&
              selectedDate !== todayDate &&
              selectedDate !== tomorrowDate && (
                <option value={selectedDate}>{formatShortDate(selectedDate)}</option>
              )}
          </select>
        </div>

        {/* Notifications Bell */}
        <div className="relative" ref={bellRef}>
          <button
            type="button"
            onClick={() => setBellOpen((v) => !v)}
            aria-label="Notifications"
            className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#64748B] transition-colors hover:bg-[#F7F8FA] hover:text-[#111827]"
          >
            <Bell className="h-4 w-4" />
            {notifCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0066FF] px-1 text-[10px] font-semibold text-white">
                {notifCount}
              </span>
            )}
          </button>

          {bellOpen && (
            <div className="absolute right-0 mt-2 w-80 rounded-xl border border-[#E5E7EB] bg-white p-2 shadow-lg">
              <div className="flex items-center justify-between px-2.5 py-1.5">
                <span className="text-xs font-semibold text-[#111827]">Notifications</span>
                <span className="text-[11px] text-[#64748B]">{notifCount} pending</span>
              </div>
              <div className="max-h-72 space-y-1 overflow-y-auto">
                {notifCount === 0 ? (
                  <div className="px-3 py-6 text-center text-[13px] text-[#64748B]">
                    You&apos;re all caught up.
                  </div>
                ) : (
                  <>
                    {pendingApprovals.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => {
                          setBellOpen(false);
                          onNavigate("approvals");
                        }}
                        className="flex w-full items-start justify-between rounded-lg px-2.5 py-2 text-left hover:bg-[#F7F8FA]"
                      >
                        <div>
                          <div className="text-[13px] font-medium text-[#111827]">{a.customer_name}</div>
                          <div className="text-[12px] text-[#64748B]">
                            Requested {a.requested_quantity} meals for {formatShortDate(a.target_date)}
                          </div>
                        </div>
                        <span className="text-[11px] text-[#64748B]">{formatTimeAgo(a.created_at)}</span>
                      </button>
                    ))}
                    {openDisputes.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setBellOpen(false);
                          onNavigate("disputes");
                        }}
                        className="flex w-full items-start justify-between rounded-lg px-2.5 py-2 text-left hover:bg-[#F7F8FA]"
                      >
                        <div>
                          <div className="text-[13px] font-medium text-[#DC2626]">{d.customer_name}</div>
                          <div className="text-[12px] text-[#64748B]">
                            Delivery dispute · Received {d.customer_claimed_quantity}/{d.ordered_quantity}
                          </div>
                        </div>
                        <span className="text-[11px] text-[#64748B]">{formatTimeAgo(d.created_at)}</span>
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Compact Demo Mode Menu */}
        <div className="relative" ref={demoRef}>
          <div className="flex items-center">
            <button
              type="button"
              onClick={onEnterPresentation}
              className="flex h-8 items-center gap-1.5 rounded-l-lg border border-[#0066FF] bg-[#0066FF] px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-[#0052CC]"
            >
              <MonitorPlay className="h-3.5 w-3.5" />
              <span>Demo Mode</span>
            </button>
            <button
              type="button"
              onClick={() => setDemoMenuOpen((v) => !v)}
              aria-label="Demo options"
              className="flex h-8 items-center justify-center rounded-r-lg border border-l-0 border-[#0066FF] bg-[#0066FF] px-1.5 text-white transition-colors hover:bg-[#0052CC]"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>

          {demoMenuOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-xl border border-[#E5E7EB] bg-white p-1.5 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setDemoMenuOpen(false);
                  onEnterPresentation();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#111827] hover:bg-[#F7F8FA]"
              >
                <MonitorPlay className="h-4 w-4 text-[#0066FF]" />
                <span>Presentation Split View</span>
              </button>
              <a
                href="/whatsapp"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setDemoMenuOpen(false)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#111827] hover:bg-[#F7F8FA]"
              >
                <ExternalLink className="h-4 w-4 text-[#059669]" />
                <span>Standalone WhatsApp UI</span>
              </a>
              <button
                type="button"
                disabled={resetting}
                onClick={async () => {
                  setDemoMenuOpen(false);
                  await onResetDemo();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4 text-[#64748B]" />
                <span>{resetting ? "Resetting..." : "Reset Demo State"}</span>
              </button>
              <div className="my-1 border-t border-[#E5E7EB]" />
              <button
                type="button"
                onClick={() => {
                  setDemoMenuOpen(false);
                  onOpenDiagnostics();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-[#64748B] hover:bg-[#F7F8FA] hover:text-[#111827]"
              >
                <Terminal className="h-4 w-4" />
                <span>Developer Diagnostics</span>
              </button>
            </div>
          )}
        </div>

        {/* Merchant Avatar */}
        <button
          type="button"
          onClick={() => onNavigate("profile")}
          title={merchant?.owner_name || "Merchant Profile"}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0B1F3A] text-xs font-semibold text-white"
        >
          {getInitials(merchant?.owner_name || "M")}
        </button>
      </div>
    </header>
  );
}
