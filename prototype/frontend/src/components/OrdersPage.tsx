"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Package,
  Search,
  Truck,
} from "lucide-react";
import { ReschedulePlanModal } from "@/components/ReschedulePlanModal";
import { Badge, deliveryTone } from "@/components/ui/Badge";
import { Drawer } from "@/components/ui/Drawer";
import { api } from "@/lib/api";
import { getCategoryLabels } from "@/lib/categories";
import {
  formatFullDate,
  formatInr,
  formatShortDate,
  getInitials,
  humanizeDeliveryStatus,
} from "@/lib/format";
import type { DashboardOverview, Delivery, Merchant, Subscription, SubscriptionPlan } from "@/types/api";

interface OrdersPageProps {
  merchantId: string;
  merchant: Merchant | null;
  overview: DashboardOverview;
  subscriptions: Subscription[];
  plans: SubscriptionPlan[];
  selectedDate: string;
  onDateChange: (d: string) => void;
  globalSearch: string;
  onOpenSubscriber: (customerId: string) => void;
  onParentRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const TIMELINE_STEPS = [
  { key: "ACCEPTED", label: "Order confirmed", desc: "Scheduled in daily kitchen prep list" },
  { key: "PREPARING", label: "Preparing", desc: "Meal preparation underway in kitchen" },
  { key: "PACKED", label: "Packed", desc: "Tiffin box sealed and labelled" },
  { key: "OUT_FOR_DELIVERY", label: "Out for delivery", desc: "Handed over to delivery rider" },
  { key: "RIDER_REPORTED_DELIVERED", label: "Rider reported delivery", desc: "Rider marked order delivered" },
  { key: "CUSTOMER_CONFIRMED", label: "Customer confirmed", desc: "Recipient confirmed meal receipt" },
];

const STEP_RANK: Record<string, number> = {
  SCHEDULED: 0,
  ACCEPTED: 0,
  PREPARING: 1,
  PACKED: 2,
  OUT_FOR_DELIVERY: 3,
  RIDER_REPORTED_DELIVERED: 4,
  CUSTOMER_CONFIRMED: 5,
  RESOLVED: 5,
  DISPUTED: 4,
};

export function OrdersPage({
  merchantId,
  merchant,
  overview,
  subscriptions,
  plans,
  selectedDate,
  onDateChange,
  globalSearch,
  onOpenSubscriber,
  onParentRefresh,
  onNotify,
}: OrdersPageProps) {
  const cat = getCategoryLabels(merchant?.category);
  const subById = useMemo(() => new Map(subscriptions.map((s) => [s.id, s])), [subscriptions]);
  const planById = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
  function getPlanName(d: Delivery): string {
    const sub = subById.get(d.subscription_id);
    const plan = sub ? planById.get(sub.plan_id) : undefined;
    return plan?.name || `Daily ${d.meal_slot}`;
  }
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [localSearch, setLocalSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [activeOrder, setActiveOrder] = useState<Delivery | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [shiftOpen, setShiftOpen] = useState(false);
  const pageSize = 12;

  async function fetchForDate(targetDate: string) {
    setLoading(true);
    try {
      const rows = await api.getDeliveries(merchantId, targetDate);
      setDeliveries(rows);
      if (activeOrder) {
        const updated = rows.find((r) => r.id === activeOrder.id);
        if (updated) setActiveOrder(updated);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to load deliveries");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    fetchForDate(selectedDate);
  }, [merchantId, selectedDate]);

  const totalMealsToPrepare = useMemo(
    () =>
      deliveries
        .filter((d) => !["SKIPPED", "CANCELLED", "RESCHEDULED"].includes(d.status))
        .reduce((acc, d) => acc + d.planned_quantity, 0),
    [deliveries]
  );

  const counts = useMemo(() => {
    return {
      scheduled: deliveries.filter((d) => d.status === "SCHEDULED" || d.status === "ACCEPTED").length,
      preparing: deliveries.filter((d) => d.status === "PREPARING" || d.status === "PACKED").length,
      out: deliveries.filter((d) => d.status === "OUT_FOR_DELIVERY").length,
      delivered: deliveries.filter(
        (d) =>
          d.status === "RIDER_REPORTED_DELIVERED" ||
          d.status === "CUSTOMER_CONFIRMED" ||
          d.status === "RESOLVED"
      ).length,
      disputed: deliveries.filter((d) => d.status === "DISPUTED").length,
    };
  }, [deliveries]);

  const query = (localSearch || globalSearch).trim().toLowerCase();
  const filtered = useMemo(() => {
    return deliveries.filter((d) => {
      if (statusFilter === "SCHEDULED" && !["SCHEDULED", "ACCEPTED"].includes(d.status)) return false;
      if (statusFilter === "PREPARING" && !["PREPARING", "PACKED"].includes(d.status)) return false;
      if (statusFilter === "OUT" && d.status !== "OUT_FOR_DELIVERY") return false;
      if (
        statusFilter === "DELIVERED" &&
        !["RIDER_REPORTED_DELIVERED", "CUSTOMER_CONFIRMED", "RESOLVED"].includes(d.status)
      )
        return false;
      if (statusFilter === "DISPUTED" && d.status !== "DISPUTED") return false;
      if (!query) return true;
      return (
        d.customer_name.toLowerCase().includes(query) ||
        d.delivery_address.toLowerCase().includes(query) ||
        (d.rider_name || "").toLowerCase().includes(query)
      );
    });
  }, [deliveries, statusFilter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  async function updateStatus(d: Delivery, status: string) {
    setBusyId(d.id);
    try {
      await api.updateDeliveryStatus(d.id, status);
      await fetchForDate(selectedDate);
      await onParentRefresh();
      onNotify(`Updated ${d.customer_name}'s order to ${humanizeDeliveryStatus(status)}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update order");
    } finally {
      setBusyId(null);
    }
  }

  async function markDeliveredByRider(d: Delivery) {
    setBusyId(d.id);
    try {
      await api.riderReportDelivery(d.id, d.planned_quantity, d.rider_name || "Ramesh Rider");
      await fetchForDate(selectedDate);
      await onParentRefresh();
      onNotify(`Rider reported ${d.planned_quantity} delivered to ${d.customer_name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not report delivery");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">
            {cat.ordersHeading}
          </h1>
          <p className="text-[14px] text-[#64748B]">
            {totalMealsToPrepare} total {totalMealsToPrepare === 1 ? cat.itemSingular : cat.itemPlural} across {deliveries.length} entries for{" "}
            {formatFullDate(selectedDate)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onDateChange(overview.today_date)}
            className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium ${
              selectedDate === overview.today_date
                ? "border-[#0066FF] bg-[#EFF6FF] text-[#0066FF]"
                : "border-[#E5E7EB] bg-white text-[#64748B] hover:text-[#111827]"
            }`}
          >
            Today ({formatShortDate(overview.today_date)})
          </button>
          <button
            type="button"
            onClick={() => onDateChange(overview.friday_date)}
            className={`rounded-lg border px-3 py-1.5 text-[13px] font-medium ${
              selectedDate === overview.friday_date
                ? "border-[#0066FF] bg-[#EFF6FF] text-[#0066FF]"
                : "border-[#E5E7EB] bg-white text-[#64748B] hover:text-[#111827]"
            }`}
          >
            Friday ({formatShortDate(overview.friday_date)})
          </button>
          <input
            type="date"
            aria-label="Filter by date"
            value={selectedDate}
            onChange={(e) => e.target.value && onDateChange(e.target.value)}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[13px] text-[#111827] outline-none focus:border-[#0066FF]"
          />
          {plans.length > 0 && (
            <button
              type="button"
              onClick={() => setShiftOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0066FF] px-3 text-[12.5px] font-medium text-white hover:bg-[#0052CC]"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              <span>Shift Date</span>
            </button>
          )}
        </div>
      </div>

      {/* Top Status Summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { id: "SCHEDULED", label: "Scheduled", count: counts.scheduled },
          { id: "PREPARING", label: "Preparing", count: counts.preparing },
          { id: "OUT", label: "Out for delivery", count: counts.out },
          { id: "DELIVERED", label: "Delivered", count: counts.delivered },
          { id: "DISPUTED", label: "Disputed", count: counts.disputed },
        ].map((s) => {
          const active = statusFilter === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setPage(1);
                setStatusFilter(active ? "ALL" : s.id);
              }}
              className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                active
                  ? "border-[#0066FF] bg-[#EFF6FF]"
                  : "border-[#E5E7EB] bg-white hover:bg-[#F7F8FA]"
              }`}
            >
              <div className="text-[12px] font-medium text-[#64748B]">{s.label}</div>
              <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#111827]">
                {s.count}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter Bar + Table */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={localSearch}
              onChange={(e) => {
                setPage(1);
                setLocalSearch(e.target.value);
              }}
              placeholder="Search customer or address..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF] focus:bg-white"
            />
          </div>

          <div className="flex items-center gap-2 text-[13px] text-[#64748B]">
            <span>
              Showing <strong className="text-[#111827]">{filtered.length}</strong> orders
            </span>
            {statusFilter !== "ALL" && (
              <button
                type="button"
                onClick={() => setStatusFilter("ALL")}
                className="text-[#0066FF] hover:underline"
              >
                Clear filter
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[12px] font-medium text-[#64748B]">
                <th className="px-4 py-2.5">Customer</th>
                {cat.showAddress && <th className="px-3 py-2.5">{cat.locationHeader}</th>}
                <th className="px-3 py-2.5">{cat.planColumnLabel}</th>
                <th className="px-3 py-2.5">Qty</th>
                <th className="px-3 py-2.5">Amount</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">{cat.runnerLabel}</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {loading ? (
                <tr>
                  <td colSpan={cat.showAddress ? 8 : 7} className="px-5 py-10 text-center text-[13px] text-[#64748B]">
                    Loading schedule...
                  </td>
                </tr>
              ) : paginated.length === 0 ? (
                <tr>
                  <td colSpan={cat.showAddress ? 8 : 7} className="px-5 py-12 text-center">
                    <div className="text-[14px] font-medium text-[#111827]">
                      No entries scheduled for {formatShortDate(selectedDate)}
                    </div>
                    <div className="mt-1 text-[13px] text-[#64748B]">
                      {cat.emptyHint}
                    </div>
                  </td>
                </tr>
              ) : (
                paginated.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => setActiveOrder(d)}
                    className="cursor-pointer transition-colors hover:bg-[#F7F8FA]"
                  >
                    <td
                      className="px-4 py-3"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSubscriber(d.customer_id);
                      }}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-[#0B1F3A]">
                          {getInitials(d.customer_name)}
                        </div>
                        <span className="font-medium text-[#111827] hover:text-[#0066FF] hover:underline">
                          {d.customer_name}
                        </span>
                      </div>
                    </td>
                    {cat.showAddress && (
                      <td className="max-w-[190px] truncate px-3 py-3 text-[13px] text-[#64748B]">
                        {d.delivery_address}
                      </td>
                    )}
                    <td className="px-3 py-3 text-[13px] text-[#111827]">
                      <div>{getPlanName(d)}</div>
                      {d.rescheduled_from_date && (
                        <div className="text-[11px] font-medium text-[#0066FF]">
                          Shifted from {formatShortDate(d.rescheduled_from_date)}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 tabular-nums font-medium text-[#111827]">
                      {d.planned_quantity}
                    </td>
                    <td className="px-3 py-3 tabular-nums text-[#111827]">
                      {formatInr(d.billable_quantity * d.unit_price_paise)}
                    </td>
                    <td className="px-3 py-3">
                      <Badge tone={deliveryTone(d.status)} dot>
                        {d.status === "RESCHEDULED" && d.rescheduled_to_date
                          ? `Moved to ${formatShortDate(d.rescheduled_to_date)}`
                          : humanizeDeliveryStatus(d.status)}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 text-[13px] text-[#64748B]">
                      {d.rider_name || "Unassigned"}
                    </td>
                    <td
                      className="px-4 py-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {["SCHEDULED", "ACCEPTED", "PREPARING", "PACKED", "OUT_FOR_DELIVERY"].includes(
                        d.status
                      ) ? (
                        <button
                          type="button"
                          disabled={busyId === d.id}
                          onClick={() => markDeliveredByRider(d)}
                          className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[12px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF] disabled:opacity-50"
                        >
                          {cat.actionCompleteLabel}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setActiveOrder(d)}
                          className="text-[12.5px] font-medium text-[#0066FF] hover:underline"
                        >
                          Details
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5E7EB] px-5 py-3 text-[13px] text-[#64748B]">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E7EB] bg-white disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E7EB] bg-white disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Order Details Drawer with Vertical Timeline */}
      <Drawer
        open={Boolean(activeOrder)}
        onClose={() => setActiveOrder(null)}
        title={activeOrder ? activeOrder.customer_name : "Order Details"}
        subtitle={
          activeOrder
            ? `${formatFullDate(activeOrder.delivery_date)} · ${getPlanName(activeOrder)}`
            : undefined
        }
        footer={
          activeOrder &&
          !["CUSTOMER_CONFIRMED", "DISPUTED", "SKIPPED", "CANCELLED", "RESOLVED"].includes(
            activeOrder.status
          ) ? (
            <div className="flex flex-wrap justify-end gap-2">
              {activeOrder.status === "SCHEDULED" || activeOrder.status === "ACCEPTED" ? (
                <button
                  type="button"
                  disabled={busyId === activeOrder.id}
                  onClick={() => updateStatus(activeOrder, "PREPARING")}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-slate-50"
                >
                  Start Preparing
                </button>
              ) : null}
              {["SCHEDULED", "ACCEPTED", "PREPARING"].includes(activeOrder.status) && (
                <button
                  type="button"
                  disabled={busyId === activeOrder.id}
                  onClick={() => updateStatus(activeOrder, "PACKED")}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-slate-50"
                >
                  Mark Packed
                </button>
              )}
              {["SCHEDULED", "ACCEPTED", "PREPARING", "PACKED"].includes(activeOrder.status) && (
                <button
                  type="button"
                  disabled={busyId === activeOrder.id}
                  onClick={() => updateStatus(activeOrder, "OUT_FOR_DELIVERY")}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-[13px] font-medium text-[#111827] hover:bg-slate-50"
                >
                  Out for Delivery
                </button>
              )}
              {activeOrder.status !== "RIDER_REPORTED_DELIVERED" && (
                <button
                  type="button"
                  disabled={busyId === activeOrder.id}
                  onClick={() => markDeliveredByRider(activeOrder)}
                  className="rounded-lg bg-[#0066FF] px-3.5 py-2 text-[13px] font-medium text-white hover:bg-[#0052CC]"
                >
                  Mark Rider Delivered
                </button>
              )}
            </div>
          ) : undefined
        }
      >
        {activeOrder && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
              <div>
                <div className="text-[12px] text-[#64748B]">Planned quantity</div>
                <div className="mt-0.5 text-[18px] font-semibold text-[#111827]">
                  {activeOrder.planned_quantity} {activeOrder.meal_slot}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[#64748B]">Billable total</div>
                <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-[#111827]">
                  {formatInr(activeOrder.billable_quantity * activeOrder.unit_price_paise)}
                </div>
              </div>
              <div className="col-span-2 flex items-start gap-2 border-t border-[#E5E7EB] pt-2.5 text-[13px] text-[#64748B]">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{activeOrder.delivery_address}</span>
              </div>
            </div>

            {/* Vertical Timeline */}
            <div>
              <h3 className="mb-4 text-[14px] font-semibold text-[#111827]">Delivery Timeline</h3>
              <div className="relative space-y-5 pl-7">
                <div className="absolute bottom-2 left-[11px] top-2 w-px bg-[#E5E7EB]" />
                {TIMELINE_STEPS.map((step, idx) => {
                  const rank = STEP_RANK[activeOrder.status] ?? 0;
                  const done = idx <= rank;
                  const isCurrent = idx === rank;
                  return (
                    <div key={step.key} className="relative flex items-start gap-3">
                      <div
                        className={`absolute -left-7 flex h-6 w-6 items-center justify-center rounded-full border ${
                          done
                            ? "border-[#059669] bg-[#059669] text-white"
                            : "border-[#E5E7EB] bg-white text-[#94A3B8]"
                        }`}
                      >
                        {done ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : idx === 3 ? (
                          <Truck className="h-3 w-3" />
                        ) : idx === 5 ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : idx === 2 ? (
                          <Package className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                      </div>
                      <div>
                        <div
                          className={`text-[13.5px] font-medium ${
                            isCurrent ? "text-[#111827]" : done ? "text-[#111827]" : "text-[#94A3B8]"
                          }`}
                        >
                          {step.label}
                        </div>
                        <div className="text-[12.5px] text-[#64748B]">{step.desc}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Drawer>

      <ReschedulePlanModal
        open={shiftOpen}
        onClose={() => setShiftOpen(false)}
        plans={plans}
        defaultFromDate={selectedDate}
        onCompleted={async (res) => {
          await fetchForDate(selectedDate);
          await onParentRefresh();
          onNotify(res.message);
        }}
        onError={(msg) => onNotify(msg)}
      />
    </div>
  );
}
