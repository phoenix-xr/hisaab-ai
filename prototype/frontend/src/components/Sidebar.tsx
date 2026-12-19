"use client";

import {
  Activity,
  BarChart3,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileText,
  LayoutDashboard,
  Layers,
  MessageSquare,
  Package,
  Settings,
  ShieldAlert,
  Store,
  Users,
  Wallet,
} from "lucide-react";
import { getCategoryLabels } from "@/lib/categories";
import { getInitials } from "@/lib/format";
import type { Merchant } from "@/types/api";

export type NavId =
  | "overview"
  | "orders"
  | "subscribers"
  | "plans"
  | "approvals"
  | "disputes"
  | "conversations"
  | "invoices"
  | "payments"
  | "cash"
  | "analytics"
  | "activity"
  | "settings"
  | "profile";

interface SidebarProps {
  active: NavId;
  onSelect: (id: NavId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  merchant: Merchant | null;
  pendingApprovals: number;
  openDisputes: number;
}

interface NavGroup {
  label: string;
  items: { id: NavId; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[];
}

export function Sidebar({
  active,
  onSelect,
  collapsed,
  onToggleCollapse,
  merchant,
  pendingApprovals,
  openDisputes,
}: SidebarProps) {
  const cat = getCategoryLabels(merchant?.category);
  const groups: NavGroup[] = [
    {
      label: "WORKSPACE",
      items: [
        { id: "overview", label: "Overview", icon: LayoutDashboard },
        { id: "orders", label: cat.ordersNav, icon: Package },
        { id: "subscribers", label: "Subscribers", icon: Users },
        { id: "plans", label: "Subscription Plans", icon: Layers },
      ],
    },
    {
      label: "MANAGE",
      items: [
        { id: "approvals", label: "Approval Requests", icon: CheckSquare, badge: pendingApprovals },
        { id: "disputes", label: "Disputes", icon: ShieldAlert, badge: openDisputes },
        { id: "conversations", label: "Conversations", icon: MessageSquare },
      ],
    },
    {
      label: "FINANCE",
      items: [
        { id: "invoices", label: "Invoices", icon: FileText },
        { id: "payments", label: "Payments", icon: CreditCard },
        { id: "cash", label: "Cash Reconciliation", icon: Wallet },
      ],
    },
    {
      label: "INSIGHTS",
      items: [
        { id: "analytics", label: "Analytics", icon: BarChart3 },
        { id: "activity", label: "Activity Log", icon: Activity },
      ],
    },
  ];

  const bottomItems: { id: NavId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: "settings", label: "Settings", icon: Settings },
    { id: "profile", label: "Merchant Profile", icon: Store },
  ];

  return (
    <aside
      className={`flex shrink-0 flex-col border-r border-[#E5E7EB] bg-white transition-all duration-200 ${
        collapsed ? "w-[68px]" : "w-[225px]"
      }`}
    >
      {/* Logo & Collapse */}
      <div className="flex h-14 items-center justify-between border-b border-[#E5E7EB] px-3.5">
        <button
          type="button"
          onClick={() => onSelect("overview")}
          className="flex items-center gap-2.5 overflow-hidden text-left"
        >
          <img src="/mark.svg" alt="Hisaab AI" className="h-7 w-7 shrink-0" />
          {!collapsed && (
            <span className="text-[16px] font-semibold tracking-tight text-[#0B1F3A]">
              Hisaab <span className="text-[#0066FF]">AI</span>
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="rounded-md p-1 text-[#64748B] transition-colors hover:bg-slate-100 hover:text-[#111827]"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {/* Business Switcher */}
      <div className="border-b border-[#E5E7EB] px-3 py-3">
        <button
          type="button"
          onClick={() => onSelect("profile")}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[#F7F8FA] ${
            collapsed ? "justify-center px-0" : ""
          }`}
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#0B1F3A] text-xs font-semibold text-white">
            {getInitials(merchant?.business_name || "Hisaab AI")}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-[#111827]">
                {merchant?.business_name || "Loading..."}
              </div>
              <div className="truncate text-[11.5px] text-[#64748B]">
                {cat.label} · {merchant?.service_area || "—"}
              </div>
            </div>
          )}
        </button>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3" aria-label="Merchant Navigation">
        {groups.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <div className="mb-1 px-2.5 text-[10.5px] font-semibold tracking-wider text-[#64748B]">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelect(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`group flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13.5px] font-medium transition-colors ${
                      isActive
                        ? "bg-[#EFF6FF] text-[#0066FF]"
                        : "text-[#475569] hover:bg-[#F7F8FA] hover:text-[#111827]"
                    } ${collapsed ? "justify-center px-0" : ""}`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? "text-[#0066FF]" : "text-[#64748B] group-hover:text-[#111827]"
                        }`}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && item.badge !== undefined && item.badge > 0 && (
                      <span
                        className={`ml-2 inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none ${
                          item.id === "disputes"
                            ? "bg-red-100 text-[#DC2626]"
                            : "bg-blue-100 text-[#0066FF]"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom */}
      <div className="border-t border-[#E5E7EB] px-2.5 py-2.5">
        {bottomItems.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              title={collapsed ? item.label : undefined}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] font-medium transition-colors ${
                isActive
                  ? "bg-[#EFF6FF] text-[#0066FF]"
                  : "text-[#475569] hover:bg-[#F7F8FA] hover:text-[#111827]"
              } ${collapsed ? "justify-center px-0" : ""}`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${isActive ? "text-[#0066FF]" : "text-[#64748B]"}`} />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
