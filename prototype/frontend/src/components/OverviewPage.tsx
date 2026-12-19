"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  FileSearch,
  FileWarning,
  IndianRupee,
  Package,
  ShieldAlert,
  Users,
  Wallet,
} from "lucide-react";
import { AnimatedValue } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { api } from "@/lib/api";
import { getCategoryLabels } from "@/lib/categories";
import {
  formatInr,
  formatShortDate,
  formatTimeAgo,
  getGreetingByHour,
  getInitials,
  humanizeDisputeAction,
  humanizeDisputeStatus,
} from "@/lib/format";
import type {
  AnalyticsSummary,
  CashCollection,
  DashboardOverview,
  Dispute,
  Invoice,
  Merchant,
  OrderChangeRequest,
  PaymentRecord,
  Subscription,
  SubscriptionPlan,
} from "@/types/api";

interface OverviewPageProps {
  merchant: Merchant;
  overview: DashboardOverview;
  analytics: AnalyticsSummary | null;
  approvals: OrderChangeRequest[];
  disputes: Dispute[];
  cashCollections: CashCollection[];
  invoices: Invoice[];
  payments: PaymentRecord[];
  plans: SubscriptionPlan[];
  subscriptions: Subscription[];
  selectedDate: string;
  onDateChange: (d: string) => void;
  onReviewApproval: (req: OrderChangeRequest) => void;
  onReviewDispute: (d: Dispute) => void;
  onReviewInvoice: (inv: Invoice) => void;
  onOpenSubscriber: (customerId: string) => void;
  onConfirmCashHandover: (cc: CashCollection) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onGoToOrders: () => void;
}

type RangeFilter = "7d" | "30d" | "month";

export function OverviewPage({
  merchant,
  overview,
  analytics,
  approvals,
  disputes,
  cashCollections,
  invoices,
  payments,
  plans,
  subscriptions,
  selectedDate,
  onDateChange,
  onReviewApproval,
  onReviewDispute,
  onReviewInvoice,
  onOpenSubscriber,
  onConfirmCashHandover,
  onRefresh,
  onNotify,
  onGoToOrders,
}: OverviewPageProps) {
  const [range, setRange] = useState<RangeFilter>("7d");
  const [busyCashId, setBusyCashId] = useState<string | null>(null);
  const [disputeIndex, setDisputeIndex] = useState(0);
  const [busyDisputeId, setBusyDisputeId] = useState<string | null>(null);

  const ownerFirstName = merchant.owner_name.split(" ")[0] || merchant.owner_name;
  const cat = getCategoryLabels(merchant.category);
  const planById = useMemo(() => new Map(plans.map((p) => [p.id, p])), [plans]);
  const subById = useMemo(() => new Map(subscriptions.map((s) => [s.id, s])), [subscriptions]);

  function getUnitPriceForApproval(req: OrderChangeRequest): number {
    const sub = subById.get(req.subscription_id);
    const plan = sub ? planById.get(sub.plan_id) : plans[0];
    return plan?.price_paise ?? 0;
  }

  const mealsCount =
    selectedDate === overview.today_date
      ? overview.today_preparation_count
      : selectedDate === overview.tomorrow_date
      ? overview.tomorrow_preparation_count
      : overview.friday_preparation_count;

  const unpaidInvoices = useMemo(
    () => invoices.filter((i) => i.scope === "MONTHLY" && i.outstanding_paise > 0),
    [invoices]
  );

  // Build real time-series from verified backend payments (local IST dates)
  const chartData = useMemo(() => {
    const succeeded = payments.filter((p) => p.status === "SUCCESS");
    const today = new Date(`${overview.today_date}T00:00:00`);
    const daysCount =
      range === "7d" ? 7 : range === "30d" ? 30 : Math.max(7, today.getDate());

    const buckets = new Map<
      string,
      { date: string; label: string; digital: number; cash: number; total: number }
    >();

    for (let i = daysCount - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
        d.getDate()
      ).padStart(2, "0")}`;
      buckets.set(iso, {
        date: iso,
        label: d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
        digital: 0,
        cash: 0,
        total: 0,
      });
    }

    for (const p of succeeded) {
      const ts = p.verified_at || p.created_at;
      const iso = ts.slice(0, 10);
      const bucket = buckets.get(iso);
      if (!bucket) continue;
      const rupees = Math.round(p.amount_paise / 100);
      if (p.is_digital_paytm_volume) {
        bucket.digital += rupees;
      } else {
        bucket.cash += rupees;
      }
      bucket.total = bucket.digital + bucket.cash;
    }

    return Array.from(buckets.values());
  }, [payments, overview.today_date, range]);

  const hasChartActivity = chartData.some((d) => d.total > 0);

  // Donut breakdown directly from verified payments
  const donutData = useMemo(() => {
    const succeeded = payments.filter((p) => p.status === "SUCCESS");
    let paytm = 0;
    let cash = 0;
    let otherDigital = 0;

    for (const p of succeeded) {
      if (p.mode === "CASH") {
        cash += p.amount_paise;
      } else if (p.is_digital_paytm_volume) {
        paytm += p.amount_paise;
      } else {
        otherDigital += p.amount_paise;
      }
    }

    const total = paytm + cash + otherDigital;
    return {
      total,
      slices: [
        { name: "Paytm", value: paytm, color: "#0066FF" },
        { name: "Cash", value: cash, color: "#D97706" },
        ...(otherDigital > 0
          ? [{ name: "Other digital", value: otherDigital, color: "#00BAF2" }]
          : []),
      ].filter((s) => s.value > 0),
    };
  }, [payments]);

  const pendingApprovals = approvals.filter((a) => a.status === "PENDING");
  const openDisputes = disputes.filter(
    (d) =>
      d.status === "OPEN" ||
      d.status === "AWAITING_RIDER_INFO" ||
      d.status === "AWAITING_CUSTOMER_INFO"
  );
  const safeDisputeIndex = openDisputes.length > 0 ? Math.min(disputeIndex, openDisputes.length - 1) : 0;
  const focusedDispute = openDisputes[safeDisputeIndex] || null;
  const pendingCashHandovers = cashCollections.filter((c) => c.status === "COLLECTED_BY_RIDER");

  const hasActions =
    pendingApprovals.length > 0 ||
    pendingCashHandovers.length > 0 ||
    unpaidInvoices.length > 0;

  async function handleDisputeAction(d: Dispute, action: "RIDER" | string) {
    setBusyDisputeId(d.id);
    try {
      if (action === "RIDER") {
        await api.requestRiderDetails(d.id);
        onNotify(`Rider handover evidence attached for ${d.customer_name}.`);
      } else {
        const res = await api.resolveDispute(d.id, action, `Resolved from dashboard (${action})`);
        if (res.payment_link?.ok) {
          onNotify(
            `Resolved ${d.customer_name}'s dispute. Corrected Paytm link (${formatInr(
              res.payment_link.amount_paise || 0
            )}) sent.`
          );
        } else {
          onNotify(`Resolved dispute: ${humanizeDisputeAction(action)}`);
        }
      }
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not process dispute action");
    } finally {
      setBusyDisputeId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-[#111827]">
            {getGreetingByHour()}, {ownerFirstName}
          </h1>
          <p className="mt-0.5 text-[14px] text-[#64748B]">
            Here&apos;s what&apos;s happening at {merchant.business_name} today.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5">
            <button
              type="button"
              onClick={() => onDateChange(overview.today_date)}
              className={`rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors ${
                selectedDate === overview.today_date
                  ? "bg-[#EFF6FF] text-[#0066FF]"
                  : "text-[#64748B] hover:text-[#111827]"
              }`}
            >
              Today ({formatShortDate(overview.today_date)})
            </button>
            <button
              type="button"
              onClick={() => onDateChange(overview.friday_date)}
              className={`rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors ${
                selectedDate === overview.friday_date
                  ? "bg-[#EFF6FF] text-[#0066FF]"
                  : "text-[#64748B] hover:text-[#111827]"
              }`}
            >
              Friday ({formatShortDate(overview.friday_date)})
            </button>
          </div>

          <button
            type="button"
            onClick={onGoToOrders}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#0052CC]"
          >
            <span>View Dispatch List</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 4 Compact Overview Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#DCE6F4] bg-white p-5 shadow-[0_1px_3px_rgba(16,92,246,0.05)]">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#64748B]">
            <span>Total Collections</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#0066FF]">
              <IndianRupee className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-[30px] font-semibold leading-none tracking-tight text-[#0B1F3A]">
            <AnimatedValue value={formatInr(overview.total_collected_paise)} />
          </div>
          <div className="mt-2.5 text-[13px] text-[#64748B]">
            <span className="font-medium text-[#0066FF]">
              {formatInr(overview.paytm_collections_paise)}
            </span>{" "}
            Paytm · {formatInr(overview.cash_collections_paise)} cash
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_3px_rgba(16,24,40,0.04)]">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#64748B]">
            <span>Active Subscribers</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#ECFEFF] text-[#00BAF2]">
              <Users className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-[30px] font-semibold leading-none tracking-tight text-[#0B1F3A]">
            <AnimatedValue value={overview.total_active_subscribers} />
          </div>
          <div className="mt-2.5 text-[13px] text-[#64748B]">
            {plans[0]?.name || "Active plans"} · {merchant.service_area}
          </div>
        </div>

        <div className="rounded-xl border border-blue-200 bg-gradient-to-br from-white to-[#F2F7FF] p-5 shadow-[0_1px_3px_rgba(16,92,246,0.06)]">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#405572]">
            <span>{cat.prepTitle}</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#059669]">
              <Package className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-[30px] font-semibold leading-none tracking-tight text-[#0066FF]">
            <AnimatedValue value={mealsCount} />
          </div>
          <div className="mt-2.5 text-[13px] text-[#405572]">
            {mealsCount} {mealsCount === 1 ? cat.itemSingular : cat.itemPlural} for {formatShortDate(selectedDate)}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_3px_rgba(16,24,40,0.04)]">
          <div className="flex items-center justify-between text-[13px] font-medium text-[#64748B]">
            <span>Outstanding Balance</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFFBEB] text-[#D97706]">
              <CreditCard className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 text-[30px] font-semibold leading-none tracking-tight text-[#0B1F3A]">
            <AnimatedValue value={formatInr(overview.outstanding_amount_paise)} />
          </div>
          <div className="mt-2.5 text-[13px] text-[#64748B]">
            Across {unpaidInvoices.length} unpaid monthly{" "}
            {unpaidInvoices.length === 1 ? "invoice" : "invoices"}
          </div>
        </div>
      </div>

      {/* Analytics Row: 65% Collections Overview / 35% Payment Breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold text-[#111827]">Collections Overview</h2>
              <p className="text-[13px] text-[#64748B]">
                Verified digital and cash payments over time
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[12px]">
              {[
                { id: "7d" as const, label: "7 days" },
                { id: "30d" as const, label: "30 days" },
                { id: "month" as const, label: "This month" },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRange(opt.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    range === opt.id
                      ? "bg-white text-[#111827] shadow-xs"
                      : "text-[#64748B] hover:text-[#111827]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-center gap-5 text-[12.5px] text-[#64748B]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#0066FF]" /> Digital
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#D97706]" /> Cash
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#0B1F3A]" /> Total
            </span>
          </div>

          <div className="mt-3 h-[225px] w-full">
            {!hasChartActivity ? (
              <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-[#E5E7EB] text-[13px] text-[#64748B]">
                No verified payments recorded in this period.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="digitalFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0066FF" stopOpacity={0.14} />
                      <stop offset="95%" stopColor="#0066FF" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#F1F5F9" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 12, fill: "#64748B" }}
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
                    formatter={(val, name) => [
                      `₹${Number(val || 0).toLocaleString("en-IN")}`,
                      name === "digital" ? "Digital" : name === "cash" ? "Cash" : "Total",
                    ]}
                    contentStyle={{
                      borderRadius: 10,
                      borderColor: "#E5E7EB",
                      fontSize: 13,
                      boxShadow: "0 8px 20px rgba(15,23,42,0.08)",
                    }}
                  />
                  <Area type="monotone" dataKey="total" stroke="#0B1F3A" strokeWidth={1.75} fill="none" />
                  <Area
                    type="monotone"
                    dataKey="digital"
                    stroke="#0066FF"
                    strokeWidth={2}
                    fill="url(#digitalFill)"
                  />
                  <Area type="monotone" dataKey="cash" stroke="#D97706" strokeWidth={1.75} fill="none" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:col-span-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[#111827]">Payment Breakdown</h2>
            <p className="text-[13px] text-[#64748B]">Share of collected revenue by mode</p>
          </div>

          {donutData.total === 0 ? (
            <div className="my-auto py-12 text-center text-[13px] text-[#64748B]">
              No collected payments yet.
            </div>
          ) : (
            <>
              <div className="relative mx-auto my-2 h-[170px] w-full max-w-[215px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData.slices}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={54}
                      outerRadius={74}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {donutData.slices.map((s) => (
                        <Cell key={s.name} fill={s.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v) => formatInr(Number(v || 0))}
                      contentStyle={{ borderRadius: 10, borderColor: "#E5E7EB", fontSize: 13 }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[11px] font-medium text-[#64748B]">Collected</span>
                  <span className="text-[18px] font-semibold tabular-nums text-[#111827]">
                    {formatInr(donutData.total)}
                  </span>
                </div>
              </div>

              <div className="space-y-2 border-t border-[#E5E7EB] pt-3">
                {donutData.slices.map((s) => {
                  const pct = Math.round((s.value / donutData.total) * 100);
                  return (
                    <div key={s.name} className="flex items-center justify-between text-[13px]">
                      <span className="flex items-center gap-2 text-[#111827]">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
                        {s.name}
                      </span>
                      <span className="tabular-nums font-medium text-[#111827]">
                        {formatInr(s.value)}{" "}
                        <span className="font-normal text-[#64748B]">({pct}%)</span>
                      </span>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between border-t border-dashed border-[#E5E7EB] pt-2 text-[12.5px] text-[#64748B]">
                  <span>Outstanding balance</span>
                  <span className="tabular-nums font-medium text-[#111827]">
                    {formatInr(analytics?.outstanding_amount_paise ?? overview.outstanding_amount_paise)}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom 2-Column Operations: Video-Style Active Dispute Box + Action Required */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT (5 cols): Video-Style Single-Subscriber Active Dispute Box */}
        <div className="rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldAlert
                className={`h-4 w-4 ${openDisputes.length > 0 ? "text-[#DC2626]" : "text-[#059669]"}`}
              />
              <h2 className="text-[16px] font-semibold text-[#111827]">Dispute Resolution</h2>
              <Badge tone={openDisputes.length > 0 ? "danger" : "success"}>
                {openDisputes.length} ongoing
              </Badge>
            </div>

            {openDisputes.length > 1 && (
              <div className="flex items-center gap-1.5 text-[12.5px] text-[#64748B]">
                <span>
                  {safeDisputeIndex + 1} of {openDisputes.length}
                </span>
                <button
                  type="button"
                  aria-label="Previous dispute"
                  onClick={() =>
                    setDisputeIndex((i) => (i - 1 + openDisputes.length) % openDisputes.length)
                  }
                  className="flex h-6 w-6 items-center justify-center rounded-md border border-[#E5E7EB] hover:bg-[#F7F8FA]"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Next dispute"
                  onClick={() => setDisputeIndex((i) => (i + 1) % openDisputes.length)}
                  className="flex h-6 w-6 items-center justify-center rounded-md border border-[#E5E7EB] hover:bg-[#F7F8FA]"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <AnimatePresence mode="wait">
            {!focusedDispute ? (
              <motion.div
                key="no-disputes"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="px-5 py-12 text-center"
              >
                <CheckCircle2 className="mx-auto h-6 w-6 text-[#059669]" />
                <p className="mt-2 text-[14px] font-medium text-[#111827]">No ongoing disputes</p>
                <p className="mt-0.5 text-[13px] text-[#64748B]">
                  All customer deliveries and bills are reconciled.
                </p>
              </motion.div>
            ) : (
              <motion.div
                key={focusedDispute.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="space-y-4 p-5"
              >
                {/* Subscriber Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0B1F3A] text-xs font-semibold text-white">
                      {getInitials(focusedDispute.customer_name)}
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenSubscriber(focusedDispute.customer_id)}
                        className="text-left text-[15px] font-semibold text-[#111827] hover:text-[#0066FF] hover:underline"
                      >
                        {focusedDispute.customer_name}
                      </button>
                      <div className="text-[12.5px] text-[#64748B]">
                        DSP-{focusedDispute.id.slice(0, 6).toUpperCase()} ·{" "}
                        {formatTimeAgo(focusedDispute.created_at)}
                      </div>
                    </div>
                  </div>
                  <Badge tone="danger" dot>
                    {humanizeDisputeStatus(focusedDispute.status)}
                  </Badge>
                </div>

                {/* Video-style 3-box summary */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-2.5">
                    <div className="text-[11.5px] font-medium text-[#64748B]">Ordered</div>
                    <div className="mt-0.5 text-[20px] font-semibold tabular-nums text-[#111827]">
                      {focusedDispute.ordered_quantity}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-2.5">
                    <div className="text-[11.5px] font-medium text-[#64748B]">Received</div>
                    <div className="mt-0.5 text-[20px] font-semibold tabular-nums text-[#DC2626]">
                      {focusedDispute.customer_claimed_quantity}
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-2.5">
                    <div className="text-[11.5px] font-medium text-[#64748B]">Balance</div>
                    <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-[#111827]">
                      On hold
                    </div>
                    <div className="text-[11px] text-[#64748B]">
                      {formatInr(focusedDispute.disputed_amount_paise)} held
                    </div>
                  </div>
                </div>

                {/* Complaint & Rider Info Callout */}
                <div className="rounded-lg bg-[#0B1F3A] px-3.5 py-2.5 text-[13px] text-white">
                  <div className="font-medium">&ldquo;{focusedDispute.customer_complaint}&rdquo;</div>
                  <div className="mt-1 text-[12px] text-slate-300">
                    {focusedDispute.rider_response
                      ? `Rider: ${focusedDispute.rider_response}`
                      : `Rider reported ${focusedDispute.rider_claimed_quantity} delivered. Original order stays visible after correction.`}
                  </div>
                </div>

                {/* Quick Resolution Actions */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busyDisputeId === focusedDispute.id}
                    onClick={() => handleDisputeAction(focusedDispute, "BILL_ONLY_RECEIVED_QUANTITY")}
                    className="rounded-lg bg-[#0066FF] px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
                  >
                    Bill only {focusedDispute.customer_claimed_quantity}
                  </button>
                  <button
                    type="button"
                    disabled={busyDisputeId === focusedDispute.id}
                    onClick={() => handleDisputeAction(focusedDispute, "SEND_REPLACEMENT")}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50"
                  >
                    Send replacement
                  </button>
                  {!focusedDispute.rider_response && (
                    <button
                      type="button"
                      disabled={busyDisputeId === focusedDispute.id}
                      onClick={() => handleDisputeAction(focusedDispute, "RIDER")}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#64748B] hover:text-[#111827] disabled:opacity-50"
                    >
                      <FileSearch className="h-3.5 w-3.5" /> Rider info
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onReviewDispute(focusedDispute)}
                    className="ml-auto text-[12.5px] font-medium text-[#0066FF] hover:underline"
                  >
                    Full details
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* RIGHT (7 cols): Action Required (Approvals, Cash Handovers, Unpaid Invoices) */}
        <div className="rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
            <div>
              <h2 className="text-[16px] font-semibold text-[#111827]">Action Required</h2>
              <p className="text-[12.5px] text-[#64748B]">
                Order modifications, cash handovers, and open statements
              </p>
            </div>
            <span className="text-[12.5px] font-medium text-[#64748B]">
              {pendingApprovals.length + pendingCashHandovers.length} priority items
            </span>
          </div>

          {!hasActions ? (
            <div className="px-5 py-12 text-center">
              <p className="text-[14px] font-medium text-[#111827]">You&apos;re all caught up.</p>
              <p className="mt-0.5 text-[13px] text-[#64748B]">
                New customer requests and handovers will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E7EB]">
              {pendingApprovals.map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#0066FF]">
                      <Clock className="h-4 w-4" />
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenSubscriber(req.customer_id)}
                        className="text-left text-[14px] font-medium text-[#111827] hover:text-[#0066FF] hover:underline"
                      >
                        {req.customer_name}
                      </button>
                      <div className="text-[12.5px] text-[#64748B]">
                        Requested {req.requested_quantity} meals for {formatShortDate(req.target_date)} ·{" "}
                        {formatTimeAgo(req.created_at)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {(() => {
                      const unitPrice = getUnitPriceForApproval(req);
                      return (
                        <span className="tabular-nums text-[13px] font-medium text-[#111827]">
                          {formatInr(req.original_quantity * unitPrice)} →{" "}
                          {formatInr(req.requested_quantity * unitPrice)}
                        </span>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => onReviewApproval(req)}
                      className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF]"
                    >
                      Review request
                    </button>
                  </div>
                </div>
              ))}

              {pendingCashHandovers.map((cc) => (
                <div
                  key={cc.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-[#D97706]">
                      <Wallet className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="text-[14px] font-medium text-[#111827]">
                        {cc.collector_name} ·{" "}
                        <button
                          type="button"
                          onClick={() => onOpenSubscriber(cc.customer_id)}
                          className="font-medium hover:text-[#0066FF] hover:underline"
                        >
                          {cc.customer_name}
                        </button>
                      </div>
                      <div className="text-[12.5px] text-[#64748B]">
                        Cash collected · awaiting rider handover · {formatTimeAgo(cc.created_at)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="tabular-nums text-[13px] font-medium text-[#111827]">
                      {formatInr(cc.collected_amount_paise)}
                    </span>
                    <button
                      type="button"
                      disabled={busyCashId === cc.id}
                      onClick={async () => {
                        setBusyCashId(cc.id);
                        try {
                          await onConfirmCashHandover(cc);
                        } finally {
                          setBusyCashId(null);
                        }
                      }}
                      className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#111827] hover:border-[#059669] hover:text-[#059669] disabled:opacity-50"
                    >
                      {busyCashId === cc.id ? "Confirming..." : "Confirm handover"}
                    </button>
                  </div>
                </div>
              ))}

              {unpaidInvoices.slice(0, 3).map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-[#F7F8FA]"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#64748B]">
                      <FileWarning className="h-4 w-4" />
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenSubscriber(inv.customer_id)}
                        className="text-left text-[14px] font-medium text-[#111827] hover:text-[#0066FF] hover:underline"
                      >
                        {inv.customer_name}
                      </button>
                      <div className="text-[12.5px] text-[#64748B]">
                        Unpaid statement {inv.invoice_number} · {inv.billing_period}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="tabular-nums text-[13px] font-medium text-[#111827]">
                      {formatInr(inv.outstanding_paise)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onReviewInvoice(inv)}
                      className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[12.5px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF]"
                    >
                      View invoice
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
