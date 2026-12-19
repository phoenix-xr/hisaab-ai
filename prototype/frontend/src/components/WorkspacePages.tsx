"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  MessageSquare,
  Plus,
  QrCode,
  Search,
  Send,
  Terminal,
  UserPlus,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ReschedulePlanModal } from "@/components/ReschedulePlanModal";
import { Badge } from "@/components/ui/Badge";
import { Drawer } from "@/components/ui/Drawer";
import { api } from "@/lib/api";
import { CATEGORY_OPTIONS, getCategoryLabels } from "@/lib/categories";
import {
  formatInr,
  formatScheduleDays,
  formatTime,
  formatTimeAgo,
  getInitials,
} from "@/lib/format";
import type {
  AnalyticsSummary,
  AuditLog,
  CashCollection,
  ChatMessage,
  Conversation,
  Customer,
  DashboardOverview,
  Dispute,
  HealthResponse,
  Invoice,
  Merchant,
  PaymentRecord,
  Subscription,
  SubscriptionPlan,
} from "@/types/api";

export function SubscribersPage({
  merchantId,
  customers,
  subscriptions,
  plans,
  invoices,
  disputes,
  globalSearch,
  initialPlanFilter,
  onClearPlanFilter,
  onSelectCustomer,
  onRefresh,
  onNotify,
}: {
  merchantId: string;
  customers: Customer[];
  subscriptions: Subscription[];
  plans: SubscriptionPlan[];
  invoices: Invoice[];
  disputes: Dispute[];
  globalSearch: string;
  initialPlanFilter?: string | null;
  onClearPlanFilter?: () => void;
  onSelectCustomer: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "PAUSED" | "DUE">("ALL");
  const [planFilter, setPlanFilter] = useState<string>(initialPlanFilter || "ALL");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Add Subscriber Modal
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [newPlanId, setNewPlanId] = useState(plans[0]?.id || "");
  const [newQty, setNewQty] = useState("1");
  const [newPayMode, setNewPayMode] = useState("UPI");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialPlanFilter) {
      setPlanFilter(initialPlanFilter);
      setPage(1);
    }
  }, [initialPlanFilter]);

  useEffect(() => {
    if (!newPlanId && plans[0]) setNewPlanId(plans[0].id);
  }, [plans, newPlanId]);

  const q = (search || globalSearch).trim().toLowerCase();
  const planMap = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
  const subByCust = useMemo(() => new Map(subscriptions.map((s) => [s.customer_id, s])), [subscriptions]);
  const monthlyInvByCust = useMemo(() => {
    const m = new Map<string, Invoice>();
    for (const inv of invoices) {
      if (inv.scope === "MONTHLY") m.set(inv.customer_id, inv);
    }
    return m;
  }, [invoices]);
  const openDisputesByCust = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of disputes) {
      if (d.status === "OPEN" || d.status === "AWAITING_RIDER_INFO" || d.status === "AWAITING_CUSTOMER_INFO") {
        m.set(d.customer_id, (m.get(d.customer_id) || 0) + 1);
      }
    }
    return m;
  }, [disputes]);

  const filtered = useMemo(() => {
    return customers.filter((c) => {
      const sub = subByCust.get(c.id);
      const inv = monthlyInvByCust.get(c.id);
      if (statusFilter === "ACTIVE" && sub?.status !== "ACTIVE") return false;
      if (statusFilter === "PAUSED" && sub?.status !== "PAUSED") return false;
      if (statusFilter === "DUE" && (inv?.outstanding_paise ?? 0) <= 0) return false;
      if (planFilter !== "ALL" && sub?.plan_id !== planFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
      );
    });
  }, [customers, subByCust, monthlyInvByCust, statusFilter, planFilter, q]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  async function handleAddSubscriber(e: React.FormEvent) {
    e.preventDefault();
    if (!newPlanId) return;
    setSaving(true);
    try {
      const cust = await api.createCustomer(merchantId, {
        name: newName.trim(),
        phone: newPhone.trim(),
        address: newAddress.trim(),
        preferred_payment_mode: newPayMode,
      });
      const todayIso = new Date().toISOString().slice(0, 10);
      await api.createSubscription(merchantId, {
        customer_id: cust.id,
        plan_id: newPlanId,
        default_quantity: Math.max(1, Number(newQty) || 1),
        start_date: todayIso,
      });
      await onRefresh();
      onNotify(`Added subscriber ${cust.name} and generated upcoming deliveries.`);
      setAddOpen(false);
      setNewName("");
      setNewPhone("");
      setNewAddress("");
      setNewQty("1");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not add subscriber");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Subscribers</h1>
          <p className="text-[14px] text-[#64748B]">
            {customers.length} total subscribers · Click any customer for full billing, payments, and disputes
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 text-[13px] font-medium text-white hover:bg-[#0052CC]"
        >
          <UserPlus className="h-4 w-4" /> Add Subscriber
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-60">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search name, phone, address..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF] focus:bg-white"
            />
          </div>

          <select
            aria-label="Filter by plan"
            value={planFilter}
            onChange={(e) => {
              setPage(1);
              setPlanFilter(e.target.value);
              if (e.target.value === "ALL") onClearPlanFilter?.();
            }}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[13px] outline-none"
          >
            <option value="ALL">All plans</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[12.5px]">
          {(
            [
              { id: "ALL", label: "All" },
              { id: "ACTIVE", label: "Active" },
              { id: "PAUSED", label: "Paused" },
              { id: "DUE", label: "Balance Due" },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setPage(1);
                setStatusFilter(f.id);
              }}
              className={`rounded-md px-2.5 py-1 font-medium ${
                statusFilter === f.id ? "bg-white text-[#0066FF] shadow-2xs" : "text-[#64748B]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[12px] font-medium text-[#64748B]">
                <th className="px-5 py-2.5">Subscriber</th>
                <th className="px-4 py-2.5">Address</th>
                <th className="px-4 py-2.5">Plan</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Disputes</th>
                <th className="px-4 py-2.5">Advance</th>
                <th className="px-5 py-2.5 text-right">Outstanding Bill</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-[13px] text-[#64748B]">
                    No subscribers match your filter.
                  </td>
                </tr>
              ) : (
                paginated.map((c) => {
                  const sub = subByCust.get(c.id);
                  const plan = sub ? planMap.get(sub.plan_id) : undefined;
                  const inv = monthlyInvByCust.get(c.id);
                  const openDisp = openDisputesByCust.get(c.id) || 0;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => onSelectCustomer(c.id)}
                      className="cursor-pointer transition-colors hover:bg-[#F7F8FA]"
                    >
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-[#0B1F3A]">
                            {getInitials(c.name)}
                          </div>
                          <div>
                            <div className="font-medium text-[#111827]">{c.name}</div>
                            <div className="text-[11.5px] text-[#64748B]">{c.phone}</div>
                          </div>
                        </div>
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-3 text-[13px] text-[#64748B]">
                        {c.address}
                      </td>
                      <td className="px-4 py-3 text-[13px] text-[#111827]">
                        {plan?.name || "Unassigned"}
                        {sub ? ` (${sub.default_quantity}/day)` : ""}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={sub?.status === "PAUSED" ? "warning" : "success"} dot>
                          {sub?.status === "PAUSED" ? "Paused" : "Active"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {openDisp > 0 ? (
                          <Badge tone="danger" dot>
                            {openDisp} open
                          </Badge>
                        ) : (
                          <span className="text-[12.5px] text-[#64748B]">None</span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#64748B]">
                        {formatInr(c.advance_balance_paise)}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums font-semibold text-[#111827]">
                        {formatInr(inv?.outstanding_paise ?? 0)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-[#E5E7EB] px-5 py-3 text-[13px] text-[#64748B]">
          <span>
            Showing {(page - 1) * pageSize + (filtered.length > 0 ? 1 : 0)}–
            {Math.min(page * pageSize, filtered.length)} of {filtered.length} subscribers
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E7EB] bg-white disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="px-2 text-[12.5px]">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E7EB] bg-white disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Add Subscriber Modal */}
      <Drawer
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add New Subscriber"
        subtitle="Creates customer profile and active subscription schedule"
      >
        <form onSubmit={handleAddSubscriber} className="space-y-4">
          <label className="block text-[13px] font-medium text-[#111827]">
            Full name
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Aarav Kulkarni"
              required
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
            />
          </label>
          <label className="block text-[13px] font-medium text-[#111827]">
            WhatsApp phone number
            <input
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="+919810012345"
              required
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
            />
          </label>
          <label className="block text-[13px] font-medium text-[#111827]">
            Delivery address
            <input
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder="Flat 204, Sector 62, Noida"
              required
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[13px] font-medium text-[#111827]">
              Plan
              <select
                value={newPlanId}
                onChange={(e) => setNewPlanId(e.target.value)}
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[14px] outline-none focus:border-[#0066FF]"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatInr(p.price_paise)})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[13px] font-medium text-[#111827]">
              Daily meals
              <input
                type="number"
                min={1}
                max={20}
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                required
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
              />
            </label>
          </div>
          <label className="block text-[13px] font-medium text-[#111827]">
            Preferred payment mode
            <select
              value={newPayMode}
              onChange={(e) => setNewPayMode(e.target.value)}
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[14px] outline-none focus:border-[#0066FF]"
            >
              <option value="UPI">UPI / Paytm</option>
              <option value="CASH">Cash</option>
            </select>
          </label>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-[#0066FF] py-2.5 text-[13.5px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
          >
            {saving ? "Adding Subscriber..." : "Create Subscriber & Schedule"}
          </button>
        </form>
      </Drawer>
    </div>
  );
}

export function PlansPage({
  merchant,
  plans,
  subscriptions,
  onViewPlanSubscribers,
  onRefresh,
  onNotify,
}: {
  merchant: Merchant;
  plans: SubscriptionPlan[];
  subscriptions: Subscription[];
  onViewPlanSubscribers: (planId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [name, setName] = useState("Weekend Special Lunch");
  const [slot, setSlot] = useState("lunch");
  const [priceInr, setPriceInr] = useState("120");
  const [deliveryTime, setDeliveryTime] = useState("13:00");
  const [cutoffTime, setCutoffTime] = useState("09:00");
  const [schedulePreset, setSchedulePreset] = useState<"weekdays" | "mon_sat" | "daily" | "weekends">("weekdays");
  const [saving, setSaving] = useState(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [shiftPlanId, setShiftPlanId] = useState<string | null>(null);
  const cat = getCategoryLabels(merchant.category);

  const presetDays: Record<string, number[]> = {
    weekdays: [0, 1, 2, 3, 4],
    mon_sat: [0, 1, 2, 3, 4, 5],
    daily: [0, 1, 2, 3, 4, 5, 6],
    weekends: [5, 6],
  };

  async function savePlan(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createPlan(merchant.id, {
        name,
        meal_slot: slot,
        price_paise: Math.max(100, Math.round(Number(priceInr) * 100)),
        delivery_days: presetDays[schedulePreset] || [0, 1, 2, 3, 4],
        delivery_time: deliveryTime,
        modification_cutoff_time: cutoffTime,
      });
      await onRefresh();
      onNotify(`Created plan "${name}".`);
      setDrawerOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not save plan");
    } finally {
      setSaving(false);
    }
  }

  async function togglePlanActive(p: SubscriptionPlan) {
    setBusyPlanId(p.id);
    try {
      await api.updatePlan(p.id, { is_active: !p.is_active });
      await onRefresh();
      onNotify(`${p.name} marked ${!p.is_active ? "active" : "inactive"}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update plan");
    } finally {
      setBusyPlanId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">
            Subscription Plans
          </h1>
          <p className="text-[14px] text-[#64748B]">
            Pricing, active subscriber counts, delivery schedules, and cutoff rules
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 text-[13px] font-medium text-white hover:bg-[#0052CC]"
        >
          <Plus className="h-4 w-4" /> Create Plan
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {plans.map((p) => {
          const planSubs = subscriptions.filter((s) => s.plan_id === p.id);
          const activeSubs = planSubs.filter((s) => s.status === "ACTIVE");
          const pausedSubs = planSubs.filter((s) => s.status === "PAUSED");
          const dailyMeals = activeSubs.reduce((acc, s) => acc + s.default_quantity, 0);
          const dailyRunRatePaise = dailyMeals * p.price_paise;

          return (
            <div
              key={p.id}
              className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-[17px] font-semibold text-[#111827]">{p.name}</div>
                  <div className="mt-0.5 text-[13px] capitalize text-[#64748B]">
                    {p.meal_slot} · {p.billing_cycle} ({p.billing_type}) ·{" "}
                    {p.payment_modes.join(" & ")}
                  </div>
                </div>
                <Badge tone={p.is_active ? "success" : "neutral"} dot>
                  {p.is_active ? "Active" : "Inactive"}
                </Badge>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5">
                <div>
                  <div className="text-[11.5px] font-medium text-[#64748B]">Price / {cat.itemSingular}</div>
                  <div className="mt-0.5 text-[20px] font-semibold tabular-nums text-[#111827]">
                    {formatInr(p.price_paise)}
                  </div>
                </div>
                <div>
                  <div className="text-[11.5px] font-medium text-[#64748B]">Subscribers</div>
                  <div className="mt-0.5 text-[20px] font-semibold tabular-nums text-[#0066FF]">
                    {activeSubs.length}
                    {pausedSubs.length > 0 && (
                      <span className="text-[12px] font-normal text-[#64748B]">
                        {" "}
                        (+{pausedSubs.length} paused)
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[11.5px] font-medium text-[#64748B]">Daily run-rate</div>
                  <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-[#111827]">
                    {formatInr(dailyRunRatePaise)}
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    {dailyMeals} {dailyMeals === 1 ? cat.itemSingular : cat.itemPlural}/day
                  </div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-3 text-[12.5px] text-[#64748B]">
                <div className="flex flex-wrap gap-3">
                  <span>Time: {p.delivery_time}</span>
                  <span>Cutoff: {p.modification_cutoff_time}</span>
                  <span>Schedule: {formatScheduleDays(p.delivery_days)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShiftPlanId(p.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] px-2.5 py-1 text-[12px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF]"
                  >
                    <CalendarClock className="h-3.5 w-3.5" /> Shift Date
                  </button>
                  <button
                    type="button"
                    onClick={() => onViewPlanSubscribers(p.id)}
                    className="font-medium text-[#0066FF] hover:underline"
                  >
                    View subscribers ({planSubs.length})
                  </button>
                  <button
                    type="button"
                    disabled={busyPlanId === p.id}
                    onClick={() => togglePlanActive(p)}
                    className="rounded-md border border-[#E5E7EB] px-2.5 py-1 text-[12px] font-medium text-[#111827] hover:bg-[#F7F8FA]"
                  >
                    {p.is_active ? "Pause plan" : "Activate"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Create Subscription Plan"
        subtitle="Customers can join this plan via your WhatsApp invite link"
      >
        <form onSubmit={savePlan} className="space-y-4">
          <label className="block text-[13px] font-medium text-[#111827]">
            Plan name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[13px] font-medium text-[#111827]">
              Meal slot
              <select
                value={slot}
                onChange={(e) => setSlot(e.target.value)}
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[14px] outline-none focus:border-[#0066FF]"
              >
                <option value="lunch">Lunch</option>
                <option value="dinner">Dinner</option>
                <option value="breakfast">Breakfast</option>
              </select>
            </label>
            <label className="block text-[13px] font-medium text-[#111827]">
              Price per meal (₹)
              <input
                type="number"
                min={1}
                value={priceInr}
                onChange={(e) => setPriceInr(e.target.value)}
                required
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
              />
            </label>
          </div>
          <label className="block text-[13px] font-medium text-[#111827]">
            Delivery schedule
            <select
              value={schedulePreset}
              onChange={(e) => setSchedulePreset(e.target.value as typeof schedulePreset)}
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[14px] outline-none focus:border-[#0066FF]"
            >
              <option value="weekdays">Mon–Fri (Weekdays)</option>
              <option value="mon_sat">Mon–Sat</option>
              <option value="daily">Daily (All 7 days)</option>
              <option value="weekends">Weekends (Sat–Sun)</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[13px] font-medium text-[#111827]">
              Delivery time
              <input
                type="time"
                value={deliveryTime}
                onChange={(e) => setDeliveryTime(e.target.value)}
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
              />
            </label>
            <label className="block text-[13px] font-medium text-[#111827]">
              Modification cutoff
              <input
                type="time"
                value={cutoffTime}
                onChange={(e) => setCutoffTime(e.target.value)}
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-[#0066FF] py-2.5 text-[13.5px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
          >
            {saving ? "Creating..." : "Save Plan"}
          </button>
        </form>
      </Drawer>

      <ReschedulePlanModal
        open={Boolean(shiftPlanId)}
        onClose={() => setShiftPlanId(null)}
        plans={plans}
        initialPlanId={shiftPlanId}
        onCompleted={async (res) => {
          await onRefresh();
          onNotify(res.message);
        }}
        onError={(msg) => onNotify(msg)}
      />
    </div>
  );
}

export function ConversationsPage({
  merchantId,
  conversations,
  onOpenSubscriber,
  onRefresh,
  onNotify,
}: {
  merchantId: string;
  conversations: Conversation[];
  onOpenSubscriber: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(conversations[0]?.id || null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [search, setSearch] = useState("");
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const filteredConvs = conversations.filter(
    (c) =>
      !search.trim() ||
      (c.customer_name || "").toLowerCase().includes(search.toLowerCase()) ||
      c.customer_phone.toLowerCase().includes(search.toLowerCase())
  );

  const selectedConv = conversations.find((c) => c.id === selectedId) || null;

  useEffect(() => {
    if (!selectedId && conversations[0]) setSelectedId(conversations[0].id);
  }, [conversations, selectedId]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!selectedId) return;
      const rows = await api.getMessages(selectedId);
      if (!cancelled) setMessages(rows);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [selectedId, conversations]);

  async function sendMerchantReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedConv?.customer_id || !replyText.trim()) return;
    setSending(true);
    try {
      await api.sendCustomerMessage(merchantId, selectedConv.customer_id, replyText.trim());
      setReplyText("");
      await onRefresh();
      onNotify(`Sent reply to ${selectedConv.customer_name || selectedConv.customer_phone}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not send reply");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Conversations</h1>
        <p className="text-[14px] text-[#64748B]">
          Customer WhatsApp threads handled by Hisaab AI and direct merchant replies
        </p>
      </div>

      <div className="grid h-[580px] grid-cols-12 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
        <div className="col-span-4 flex flex-col border-r border-[#E5E7EB]">
          <div className="border-b border-[#E5E7EB] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search threads..."
                className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF] focus:bg-white"
              />
            </div>
          </div>
          <div className="flex-1 divide-y divide-[#E5E7EB] overflow-y-auto">
            {filteredConvs.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedId(c.id)}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                  selectedId === c.id ? "bg-[#EFF6FF]" : "hover:bg-[#F7F8FA]"
                }`}
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-[#0B1F3A]">
                  {getInitials(c.customer_name || "CU")}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13.5px] font-medium text-[#111827]">
                      {c.customer_name || c.customer_phone}
                    </span>
                    <Badge tone={c.channel === "WHATSAPP" ? "success" : "neutral"}>
                      {c.channel === "WHATSAPP" ? "WhatsApp" : "Sim"}
                    </Badge>
                  </div>
                  <div className="text-[12px] text-[#64748B]">{formatTimeAgo(c.last_message_at)}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="col-span-8 flex flex-col bg-[#F7F8FA]">
          {selectedConv && (
            <div className="flex items-center justify-between border-b border-[#E5E7EB] bg-white px-5 py-3">
              <div>
                <div className="text-[14px] font-semibold text-[#111827]">
                  {selectedConv.customer_name || selectedConv.customer_phone}
                </div>
                <div className="text-[12px] text-[#64748B]">{selectedConv.customer_phone}</div>
              </div>
              {selectedConv.customer_id && (
                <button
                  type="button"
                  onClick={() => onOpenSubscriber(selectedConv.customer_id!)}
                  className="text-[12.5px] font-medium text-[#0066FF] hover:underline"
                >
                  Open subscriber profile
                </button>
              )}
            </div>
          )}

          {messages.length === 0 ? (
            <div className="m-auto text-center text-[13px] text-[#64748B]">
              <MessageSquare className="mx-auto mb-2 h-5 w-5" />
              Select a conversation to view messages.
            </div>
          ) : (
            <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
              {messages.map((m) => {
                const isCustomer = m.direction === "INBOUND";
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isCustomer ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[75%] rounded-xl border px-3.5 py-2.5 text-[13.5px] ${
                        isCustomer
                          ? "border-emerald-200 bg-[#ECFDF5] text-[#111827]"
                          : "border-[#E5E7EB] bg-white text-[#111827]"
                      }`}
                    >
                      <div className="whitespace-pre-wrap">{m.content}</div>
                      <div className="mt-1 text-right text-[11px] text-[#64748B]">
                        {formatTime(m.created_at)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {selectedConv?.customer_id && (
            <form
              onSubmit={sendMerchantReply}
              className="flex items-center gap-2 border-t border-[#E5E7EB] bg-white px-4 py-3"
            >
              <input
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Reply directly to ${selectedConv.customer_name || "customer"}...`}
                disabled={sending}
                className="h-9 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-[13.5px] outline-none focus:border-[#0066FF] focus:bg-white"
              />
              <button
                type="submit"
                disabled={sending || !replyText.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#059669] px-4 text-[13px] font-medium text-white hover:bg-[#047857] disabled:opacity-45"
              >
                <Send className="h-3.5 w-3.5" />
                Send
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function AnalyticsPage({
  analytics,
  overview,
  invoices,
  payments,
  disputes,
  cashCollections,
}: {
  analytics: AnalyticsSummary | null;
  overview: DashboardOverview | null;
  invoices: Invoice[];
  payments: PaymentRecord[];
  disputes: Dispute[];
  cashCollections: CashCollection[];
}) {
  const totalBilled = analytics?.monthly_billed_paise ?? 0;
  const totalCollected = analytics?.total_collected_paise ?? 0;
  const collectionRate = totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : 0;

  const monthlyInvoices = invoices.filter((i) => i.scope === "MONTHLY");
  const paidInvoicesCount = monthlyInvoices.filter((i) => i.status === "PAID").length;
  const resolvedDisputesCount = disputes.filter((d) => d.status === "RESOLVED").length;
  const openDisputesCount = disputes.filter(
    (d) =>
      d.status === "OPEN" ||
      d.status === "AWAITING_RIDER_INFO" ||
      d.status === "AWAITING_CUSTOMER_INFO"
  ).length;
  const reconciledCashPaise = cashCollections
    .filter((c) => c.status === "RECONCILED")
    .reduce((acc, c) => acc + c.collected_amount_paise, 0);

  const barData = [
    {
      name: "Paytm Digital",
      amount: Math.round((analytics?.paytm_collections_paise ?? 0) / 100),
      color: "#0066FF",
    },
    {
      name: "Cash Collected",
      amount: Math.round((analytics?.cash_collections_paise ?? 0) / 100),
      color: "#D97706",
    },
    {
      name: "Pending Handover",
      amount: Math.round((overview?.pending_cash_handovers_paise ?? 0) / 100),
      color: "#00BAF2",
    },
    {
      name: "Outstanding",
      amount: Math.round((analytics?.outstanding_amount_paise ?? 0) / 100),
      color: "#64748B",
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Analytics</h1>
        <p className="text-[14px] text-[#64748B]">
          Live payment mix, collection efficiency, and dispute resolution metrics
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-[#DCE6F4] bg-white p-5">
          <div className="text-[13px] text-[#64748B]">Paytm Digital Share</div>
          <div className="mt-2 text-[30px] font-semibold tabular-nums text-[#0066FF]">
            {analytics?.paytm_mix_percent ?? 0}%
          </div>
          <div className="mt-1 text-[13px] text-[#64748B]">
            {formatInr(analytics?.paytm_collections_paise ?? 0)} across{" "}
            {payments.filter((p) => p.status === "SUCCESS" && p.is_digital_paytm_volume).length} txns
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="text-[13px] text-[#64748B]">Cash Share</div>
          <div className="mt-2 text-[30px] font-semibold tabular-nums text-[#D97706]">
            {analytics?.cash_mix_percent ?? 0}%
          </div>
          <div className="mt-1 text-[13px] text-[#64748B]">
            {formatInr(analytics?.cash_collections_paise ?? 0)} ({formatInr(reconciledCashPaise)} reconciled)
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="text-[13px] text-[#64748B]">Collection Rate</div>
          <div className="mt-2 text-[30px] font-semibold tabular-nums text-[#059669]">
            {collectionRate}%
          </div>
          <div className="mt-1 text-[13px] text-[#64748B]">
            {paidInvoicesCount} of {monthlyInvoices.length} monthly statements settled
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
          <div className="text-[13px] text-[#64748B]">Dispute Resolution</div>
          <div className="mt-2 text-[30px] font-semibold tabular-nums text-[#111827]">
            {resolvedDisputesCount} / {disputes.length}
          </div>
          <div className="mt-1 text-[13px] text-[#64748B]">{openDisputesCount} ongoing disputes</div>
        </div>
      </div>

      <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[16px] font-semibold text-[#111827]">
              Revenue &amp; Receivables Breakdown
            </h2>
            <p className="text-[13px] text-[#64748B]">
              Live database totals across Paytm digital, cash, rider handovers, and unpaid balances
            </p>
          </div>
          <Badge tone="blue">Live Ledger</Badge>
        </div>
        <div className="mt-4 h-[230px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barData} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
              <CartesianGrid stroke="#F1F5F9" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 12.5, fill: "#64748B" }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 12, fill: "#64748B" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `₹${v}`}
              />
              <Tooltip
                formatter={(val) => [`₹${Number(val || 0).toLocaleString("en-IN")}`, "Amount"]}
                contentStyle={{ borderRadius: 10, borderColor: "#E5E7EB", fontSize: 13 }}
              />
              <Bar dataKey="amount" radius={[8, 8, 0, 0]} maxBarSize={64}>
                {barData.map((entry) => (
                  <Cell key={entry.name} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

const ACTOR_LABELS: Record<string, string> = {
  AI_AGENT: "Hisaab AI",
  MERCHANT: "Merchant",
  CUSTOMER: "Customer",
  RIDER: "Rider",
  PAYMENT_WEBHOOK: "Paytm",
  SYSTEM: "System",
};

export function ActivityLogPage({ logs }: { logs: AuditLog[] }) {
  const [search, setSearch] = useState("");
  const [actorFilter, setActorFilter] = useState("ALL");

  const filtered = logs.filter((log) => {
    if (actorFilter !== "ALL" && log.actor_type !== actorFilter) return false;
    if (!search.trim()) return true;
    return log.summary.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Activity Log</h1>
          <p className="text-[14px] text-[#64748B]">
            Chronological record of order approvals, deliveries, disputes, and verified payments
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search activity..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF]"
            />
          </div>
          <select
            aria-label="Filter by actor"
            value={actorFilter}
            onChange={(e) => setActorFilter(e.target.value)}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[13px] outline-none"
          >
            <option value="ALL">All actors</option>
            <option value="AI_AGENT">Hisaab AI</option>
            <option value="MERCHANT">Merchant</option>
            <option value="CUSTOMER">Customer</option>
            <option value="RIDER">Rider</option>
            <option value="PAYMENT_WEBHOOK">Paytm</option>
          </select>
        </div>
      </div>

      <div className="divide-y divide-[#E5E7EB] overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
        {filtered.length === 0 ? (
          <div className="px-5 py-10 text-center text-[13px] text-[#64748B]">
            No activity matches your filter.
          </div>
        ) : (
          filtered.map((log) => (
            <div key={log.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
              <div className="flex items-start gap-3">
                <Badge
                  tone={
                    log.actor_type === "PAYMENT_WEBHOOK"
                      ? "success"
                      : log.actor_type === "AI_AGENT"
                      ? "blue"
                      : "neutral"
                  }
                >
                  {ACTOR_LABELS[log.actor_type] || "Update"}
                </Badge>
                <span className="text-[13.5px] text-[#111827]">{log.summary}</span>
              </div>
              <span className="shrink-0 text-[12.5px] text-[#64748B]">
                {formatTimeAgo(log.created_at)}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SettingsProfilePage({
  merchant,
  onRefresh,
  onNotify,
}: {
  merchant: Merchant;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [businessName, setBusinessName] = useState(merchant.business_name);
  const [ownerName, setOwnerName] = useState(merchant.owner_name);
  const [category, setCategory] = useState(merchant.category || "tiffin");
  const [phone, setPhone] = useState(merchant.phone);
  const [serviceArea, setServiceArea] = useState(merchant.service_area);
  const [hours, setHours] = useState(merchant.business_hours);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setBusinessName(merchant.business_name);
    setOwnerName(merchant.owner_name);
    setCategory(merchant.category || "tiffin");
    setPhone(merchant.phone);
    setServiceArea(merchant.service_area);
    setHours(merchant.business_hours);
  }, [merchant]);

  function copyInvite() {
    navigator.clipboard?.writeText(merchant.invite_message || `JOIN ${merchant.join_code}`);
    setCopied(true);
    onNotify("Copied WhatsApp join code to clipboard.");
    setTimeout(() => setCopied(false), 2000);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateMerchant(merchant.id, {
        business_name: businessName.trim(),
        owner_name: ownerName.trim(),
        category,
        phone: phone.trim(),
        service_area: serviceArea.trim(),
        business_hours: hours.trim(),
      });
      await onRefresh();
      onNotify("Merchant profile & category preset updated.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not save profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">
          Merchant Profile &amp; Settings
        </h1>
        <p className="text-[14px] text-[#64748B]">
          Edit business details, switch business category labels, and share your WhatsApp onboarding link
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <form onSubmit={saveProfile} className="space-y-3.5 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <h2 className="text-[16px] font-semibold text-[#111827]">Business Details</h2>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[12.5px] font-medium text-[#64748B]">
              Business name
              <input
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] text-[#111827] outline-none focus:border-[#0066FF]"
              />
            </label>
            <label className="block text-[12.5px] font-medium text-[#64748B]">
              Business category
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[13.5px] text-[#111827] outline-none focus:border-[#0066FF]"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[12.5px] font-medium text-[#64748B]">
              Owner name
              <input
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] text-[#111827] outline-none focus:border-[#0066FF]"
              />
            </label>
            <label className="block text-[12.5px] font-medium text-[#64748B]">
              Business phone
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] text-[#111827] outline-none focus:border-[#0066FF]"
              />
            </label>
          </div>
          <label className="block text-[12.5px] font-medium text-[#64748B]">
            Service area
            <input
              value={serviceArea}
              onChange={(e) => setServiceArea(e.target.value)}
              required
              className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] text-[#111827] outline-none focus:border-[#0066FF]"
            />
          </label>
          <label className="block text-[12.5px] font-medium text-[#64748B]">
            Business hours
            <input
              value={hours}
              onChange={(e) => setHours(e.target.value)}
              required
              className="mt-1 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] text-[#111827] outline-none focus:border-[#0066FF]"
            />
          </label>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#0066FF] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        </form>

        <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-white p-5">
          <h2 className="flex items-center gap-2 text-[16px] font-semibold text-[#111827]">
            <QrCode className="h-4 w-4 text-[#0066FF]" />
            WhatsApp Customer Onboarding
          </h2>
          <p className="text-[13px] text-[#64748B]">
            Share this code with new customers so they can subscribe directly on WhatsApp.
          </p>
          <div className="flex items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3.5 py-2.5">
            <span className="font-mono text-[14px] font-semibold text-[#111827]">
              {merchant.invite_message || `JOIN ${merchant.join_code}`}
            </span>
            <button
              type="button"
              onClick={copyInvite}
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#0066FF] hover:underline"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          {merchant.whatsapp_invite_link && (
            <a
              href={merchant.whatsapp_invite_link}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-[13px] font-medium text-[#0066FF] hover:underline"
            >
              Open WhatsApp invite link →
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

export function DiagnosticsDrawer({
  open,
  onClose,
  health,
  wsConnected,
  merchantId,
}: {
  open: boolean;
  onClose: () => void;
  health: HealthResponse | null;
  wsConnected: boolean;
  merchantId: string;
}) {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Developer Diagnostics"
      subtitle="Runtime telemetry and provider configuration"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[#111827]">
            <Terminal className="h-4 w-4 text-[#64748B]" />
            Active AI Runtime
          </div>
          <div className="mt-3 divide-y divide-[#E5E7EB] text-[13px]">
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">AI mode</span>
              <span className="font-mono font-medium text-[#111827]">
                {health?.ai_mode || "unknown"}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">Configured model</span>
              <span className="font-mono text-[#111827]">{health?.llm_model || "—"}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">WebSocket stream</span>
              <span className="font-mono text-[#111827]">
                {wsConnected ? "connected" : "reconnecting"}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">Merchant ID</span>
              <span className="font-mono text-[#111827]">{merchantId}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">Payment provider</span>
              <span className="font-mono text-[#111827]">{health?.payment_provider || "—"}</span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">WhatsApp Cloud API</span>
              <span className="font-mono text-[#111827]">
                {health?.whatsapp_live_enabled ? "live" : "simulator_only"}
              </span>
            </div>
            <div className="flex justify-between py-2">
              <span className="text-[#64748B]">Timezone</span>
              <span className="font-mono text-[#111827]">{health?.timezone || "Asia/Kolkata"}</span>
            </div>
          </div>
        </div>
      </div>
    </Drawer>
  );
}
