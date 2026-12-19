"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  BellRing,
  CheckCircle2,
  CreditCard,
  FileText,
  Link2,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Send,
  Wallet,
} from "lucide-react";
import { Badge, deliveryTone } from "@/components/ui/Badge";
import { api } from "@/lib/api";
import {
  formatInr,
  formatShortDate,
  formatTime,
  formatTimeAgo,
  getInitials,
  humanizeCashStatus,
  humanizeDeliveryStatus,
  humanizeDisputeAction,
  humanizeDisputeStatus,
  humanizeInvoiceStatus,
  humanizePaymentChannel,
  humanizeRequestType,
} from "@/lib/format";
import type {
  CashCollection,
  ChatMessage,
  Conversation,
  Customer,
  Delivery,
  Dispute,
  Invoice,
  Merchant,
  OrderChangeRequest,
  PaymentRecord,
  Subscription,
  SubscriptionPlan,
} from "@/types/api";

interface SubscriberDetailViewProps {
  merchantId: string;
  merchant: Merchant;
  customer: Customer;
  subscription?: Subscription;
  plan?: SubscriptionPlan;
  invoices: Invoice[];
  payments: PaymentRecord[];
  disputes: Dispute[];
  approvals: OrderChangeRequest[];
  cashCollections: CashCollection[];
  conversations: Conversation[];
  onBack: () => void;
  onInspectInvoice: (inv: Invoice) => void;
  onInspectDispute: (d: Dispute) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function SubscriberDetailView({
  merchantId,
  merchant,
  customer,
  subscription,
  plan,
  invoices,
  payments,
  disputes,
  approvals,
  cashCollections,
  conversations,
  onBack,
  onInspectInvoice,
  onInspectDispute,
  onRefresh,
  onNotify,
}: SubscriberDetailViewProps) {
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingDeliveries, setLoadingDeliveries] = useState(true);
  const [customMsg, setCustomMsg] = useState("");
  const [sendingMsg, setSendingMsg] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const custInvoices = useMemo(
    () => invoices.filter((i) => i.customer_id === customer.id),
    [invoices, customer.id]
  );
  const monthlyInvoice = custInvoices.find((i) => i.scope === "MONTHLY");
  const custPayments = useMemo(
    () => payments.filter((p) => p.customer_id === customer.id),
    [payments, customer.id]
  );
  const custDisputes = useMemo(
    () => disputes.filter((d) => d.customer_id === customer.id),
    [disputes, customer.id]
  );
  const ongoingDisputes = custDisputes.filter(
    (d) => d.status === "OPEN" || d.status === "AWAITING_RIDER_INFO" || d.status === "AWAITING_CUSTOMER_INFO"
  );
  const custApprovals = useMemo(
    () => approvals.filter((a) => a.customer_id === customer.id),
    [approvals, customer.id]
  );
  const custCash = useMemo(
    () => cashCollections.filter((c) => c.customer_id === customer.id),
    [cashCollections, customer.id]
  );
  const conv = conversations.find((c) => c.customer_id === customer.id || c.customer_phone === customer.phone);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoadingDeliveries(true);
      try {
        const rows = await api.getCustomerDeliveries(merchantId, customer.id);
        if (!cancelled) setDeliveries(rows);
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoadingDeliveries(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [merchantId, customer.id, invoices, disputes]);

  useEffect(() => {
    let cancelled = false;
    async function loadMsgs() {
      if (!conv) {
        setMessages([]);
        return;
      }
      try {
        const rows = await api.getMessages(conv.id);
        if (!cancelled) setMessages(rows);
      } catch {
        // ignore
      }
    }
    loadMsgs();
    return () => {
      cancelled = true;
    };
  }, [conv?.id, conv?.last_message_at, conversations]);

  const totalPaidPaise = custPayments
    .filter((p) => p.status === "SUCCESS")
    .reduce((acc, p) => acc + p.amount_paise, 0);
  const outstandingPaise = monthlyInvoice?.outstanding_paise ?? 0;
  const billableMeals = deliveries
    .filter((d) => d.status !== "SKIPPED" && d.status !== "CANCELLED")
    .reduce((acc, d) => acc + d.billable_quantity, 0);
  const skippedMeals = deliveries.filter((d) => d.status === "SKIPPED").length;

  async function sendAlert(text: string) {
    if (!text.trim()) return;
    setSendingMsg(true);
    try {
      await api.sendCustomerMessage(merchantId, customer.id, text.trim());
      setCustomMsg("");
      await onRefresh();
      onNotify(`Message sent to ${customer.name} via WhatsApp.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setSendingMsg(false);
    }
  }

  async function sendPaymentReminder() {
    if (!monthlyInvoice || monthlyInvoice.outstanding_paise <= 0) {
      await sendAlert(
        `Hi ${customer.name}, your account with ${merchant.business_name} has ₹0 outstanding balance.`
      );
      return;
    }
    setBusyId("reminder");
    try {
      let ref = monthlyInvoice.payment_reference;
      let link = monthlyInvoice.payment_link;
      if (!ref || !link) {
        const res = await api.generatePaymentLink(monthlyInvoice.id, "PAYTM_UPI");
        ref = res.payment_reference;
        link = res.payment_link;
      }
      await api.sendCustomerMessage(
        merchantId,
        customer.id,
        `Hi ${customer.name}, reminder for your statement ${monthlyInvoice.invoice_number}: ${formatInr(
          monthlyInvoice.outstanding_paise
        )} due. Pay via Paytm / Google Pay: ${link}`
      );
      await onRefresh();
      onNotify(`Payment link reminder sent to ${customer.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to send reminder");
    } finally {
      setBusyId(null);
    }
  }

  async function resolveDisputeQuick(d: Dispute, action: string) {
    setBusyId(d.id);
    try {
      await api.resolveDispute(d.id, action, `Resolved from subscriber view (${action})`);
      await onRefresh();
      onNotify(`Dispute resolved: ${humanizeDisputeAction(action)}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not resolve dispute");
    } finally {
      setBusyId(null);
    }
  }

  const quickAlerts = [
    {
      label: "Confirm next delivery",
      text: `Hi ${customer.name}, your ${plan?.name || "subscription"} tiffin is scheduled as usual for the next delivery day at ${
        plan?.delivery_time || "13:00"
      }.`,
    },
    {
      label: "Holiday schedule notice",
      text: `Hi ${customer.name}, just a heads-up from ${merchant.business_name} — let us know by ${
        plan?.modification_cutoff_time || "09:00"
      } if you want to skip or add extra meals.`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Back + Profile Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#64748B] transition-colors hover:text-[#111827]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Subscribers</span>
          </button>

          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#0B1F3A] text-[15px] font-semibold text-white">
              {getInitials(customer.name)}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">
                  {customer.name}
                </h1>
                <Badge tone={subscription?.status === "PAUSED" ? "warning" : "success"} dot>
                  {subscription?.status === "PAUSED" ? "Paused" : "Active Subscription"}
                </Badge>
                {customer.advance_balance_paise > 0 && (
                  <Badge tone="blue">Advance: {formatInr(customer.advance_balance_paise)}</Badge>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-4 text-[13px] text-[#64748B]">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5" />
                  {customer.address}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5" />
                  {customer.phone}
                </span>
                <span>
                  {plan?.name || "Subscription"} · {subscription?.default_quantity || 1} meal/day (
                  {formatInr(plan?.price_paise ?? 0)}/meal)
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyId === "reminder"}
            onClick={sendPaymentReminder}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0066FF] px-3.5 text-[13px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            {outstandingPaise > 0 ? "Send Paytm Bill Reminder" : "Send Balance Check"}
          </button>
        </div>
      </div>

      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-[#64748B]">
            <span>Outstanding Bill</span>
            <CreditCard className="h-4 w-4 text-[#D97706]" />
          </div>
          <div className="mt-2 text-[26px] font-semibold tabular-nums text-[#111827]">
            {formatInr(outstandingPaise)}
          </div>
          <div className="mt-1 text-[12.5px] text-[#64748B]">
            {monthlyInvoice ? `${monthlyInvoice.invoice_number} · ${humanizeInvoiceStatus(monthlyInvoice.status)}` : "No open statement"}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-[#64748B]">
            <span>Total Paid</span>
            <Wallet className="h-4 w-4 text-[#059669]" />
          </div>
          <div className="mt-2 text-[26px] font-semibold tabular-nums text-[#059669]">
            {formatInr(totalPaidPaise)}
          </div>
          <div className="mt-1 text-[12.5px] text-[#64748B]">
            Across {custPayments.filter((p) => p.status === "SUCCESS").length} verified payments
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-[#64748B]">
            <span>Scheduled & Delivered</span>
            <Package className="h-4 w-4 text-[#0066FF]" />
          </div>
          <div className="mt-2 text-[26px] font-semibold tabular-nums text-[#111827]">
            {billableMeals} meals
          </div>
          <div className="mt-1 text-[12.5px] text-[#64748B]">
            {skippedMeals} skipped · Cutoff {plan?.modification_cutoff_time || "09:00"} IST
          </div>
        </div>

        <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
          <div className="flex items-center justify-between text-[12.5px] font-medium text-[#64748B]">
            <span>Disputes</span>
            <AlertCircle
              className={`h-4 w-4 ${ongoingDisputes.length > 0 ? "text-[#DC2626]" : "text-[#059669]"}`}
            />
          </div>
          <div
            className={`mt-2 text-[26px] font-semibold tabular-nums ${
              ongoingDisputes.length > 0 ? "text-[#DC2626]" : "text-[#111827]"
            }`}
          >
            {ongoingDisputes.length} ongoing
          </div>
          <div className="mt-1 text-[12.5px] text-[#64748B]">
            {custDisputes.length} total dispute records
          </div>
        </div>
      </div>

      {/* Send Direct WhatsApp Message / Alert */}
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827]">
              <BellRing className="h-4 w-4 text-[#0066FF]" />
              Send WhatsApp Message or Alert
            </h2>
            <p className="text-[12.5px] text-[#64748B]">
              Sends directly to {customer.name}&apos;s WhatsApp conversation thread
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {quickAlerts.map((qa) => (
              <button
                key={qa.label}
                type="button"
                disabled={sendingMsg}
                onClick={() => sendAlert(qa.text)}
                className="rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 py-1.5 text-[12px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF] disabled:opacity-50"
              >
                {qa.label}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendAlert(customMsg);
          }}
          className="mt-3 flex gap-2.5"
        >
          <input
            value={customMsg}
            onChange={(e) => setCustomMsg(e.target.value)}
            placeholder={`Write a message or alert to ${customer.name}...`}
            disabled={sendingMsg}
            className="h-9 flex-1 rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] px-3 text-[13.5px] outline-none focus:border-[#0066FF] focus:bg-white"
          />
          <button
            type="submit"
            disabled={sendingMsg || !customMsg.trim()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#059669] px-4 text-[13px] font-medium text-white hover:bg-[#047857] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            {sendingMsg ? "Sending..." : "Send"}
          </button>
        </form>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT: Invoices, Payments & Cash (6 cols) */}
        <div className="space-y-5 lg:col-span-6">
          {/* Invoices */}
          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827]">
                <FileText className="h-4 w-4 text-[#64748B]" />
                Bills & Invoices ({custInvoices.length})
              </h2>
            </div>
            {custInvoices.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-[#64748B]">
                No invoices generated yet for this subscriber.
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB]">
                {custInvoices.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-[#F7F8FA]"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-[#111827]">
                          {inv.invoice_number}
                        </span>
                        <Badge
                          tone={
                            inv.status === "PAID"
                              ? "success"
                              : inv.status === "ON_HOLD"
                              ? "danger"
                              : "warning"
                          }
                        >
                          {humanizeInvoiceStatus(inv.status)}
                        </Badge>
                      </div>
                      <div className="mt-0.5 text-[12.5px] text-[#64748B]">
                        {inv.scope === "MONTHLY" ? "Monthly statement" : "Daily order"} ·{" "}
                        {inv.billing_period} · Payable {formatInr(inv.total_payable_paise)}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="tabular-nums text-[13.5px] font-semibold text-[#111827]">
                        {formatInr(inv.outstanding_paise)} due
                      </span>
                      <button
                        type="button"
                        onClick={() => onInspectInvoice(inv)}
                        className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[12.5px] font-medium text-[#0066FF] hover:border-[#0066FF]"
                      >
                        Inspect
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payment History */}
          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827]">
                <CreditCard className="h-4 w-4 text-[#64748B]" />
                Payment History ({custPayments.length})
              </h2>
            </div>
            {custPayments.length === 0 && custCash.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-[#64748B]">
                No payments recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB]">
                {custPayments.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-5 py-3 text-[13px]">
                    <div>
                      <div className="font-medium text-[#111827]">
                        {humanizePaymentChannel(p.payment_channel)}
                      </div>
                      <div className="text-[12px] text-[#64748B]">
                        {p.provider_transaction_id || p.payment_reference} ·{" "}
                        {formatShortDate((p.verified_at || p.created_at).slice(0, 10))}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="tabular-nums font-semibold text-[#111827]">
                        {formatInr(p.amount_paise)}
                      </span>
                      <Badge
                        tone={
                          p.status === "SUCCESS" ? "success" : p.status === "FAILED" ? "danger" : "warning"
                        }
                      >
                        {p.status === "SUCCESS" ? "Paid" : p.status === "FAILED" ? "Failed" : "Pending"}
                      </Badge>
                    </div>
                  </div>
                ))}
                {custCash.map((cc) => (
                  <div key={cc.id} className="flex items-center justify-between bg-[#FFFBEB]/40 px-5 py-3 text-[13px]">
                    <div>
                      <div className="font-medium text-[#111827]">
                        Cash Collection ({cc.collector_name})
                      </div>
                      <div className="text-[12px] text-[#64748B]">
                        {cc.notes || "Rider cash collection"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="tabular-nums font-semibold text-[#111827]">
                        {formatInr(cc.collected_amount_paise || cc.expected_amount_paise)}
                      </span>
                      <Badge
                        tone={
                          cc.status === "RECONCILED"
                            ? "success"
                            : cc.status === "COLLECTED_BY_RIDER"
                            ? "warning"
                            : "neutral"
                        }
                      >
                        {humanizeCashStatus(cc.status)}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {custApprovals.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
              <div className="border-b border-[#E5E7EB] px-5 py-3.5">
                <h2 className="text-[15px] font-semibold text-[#111827]">
                  Order Change Requests ({custApprovals.length})
                </h2>
              </div>
              <div className="divide-y divide-[#E5E7EB]">
                {custApprovals.slice(0, 5).map((req) => (
                  <div key={req.id} className="flex items-center justify-between px-5 py-3 text-[13px]">
                    <div>
                      <div className="font-medium text-[#111827]">
                        {humanizeRequestType(req.request_type)} · {formatShortDate(req.target_date)}
                      </div>
                      <div className="text-[12px] text-[#64748B]">
                        Qty {req.original_quantity} → {req.requested_quantity} · &ldquo;{req.reason}&rdquo;
                      </div>
                    </div>
                    <Badge
                      tone={
                        req.status === "APPROVED"
                          ? "success"
                          : req.status === "REJECTED"
                          ? "danger"
                          : "warning"
                      }
                    >
                      {req.status === "APPROVED" ? "Approved" : req.status === "REJECTED" ? "Declined" : "Pending"}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT: Disputes, Deliveries & Recent Messages (6 cols) */}
        <div className="space-y-5 lg:col-span-6">
          {/* Ongoing & Past Disputes */}
          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827]">
                <AlertCircle className="h-4 w-4 text-[#DC2626]" />
                Disputes ({custDisputes.length})
              </h2>
              {ongoingDisputes.length > 0 && (
                <Badge tone="danger" dot>
                  {ongoingDisputes.length} ongoing
                </Badge>
              )}
            </div>

            {custDisputes.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-[#64748B]">
                <CheckCircle2 className="mx-auto mb-1.5 h-5 w-5 text-[#059669]" />
                No ongoing or previous disputes.
              </div>
            ) : (
              <div className="divide-y divide-[#E5E7EB]">
                {custDisputes.map((d) => {
                  const isClosed = d.status === "RESOLVED" || d.status === "REJECTED";
                  return (
                    <div key={d.id} className="space-y-2.5 px-5 py-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[12px] text-[#64748B]">
                              DSP-{d.id.slice(0, 6).toUpperCase()}
                            </span>
                            <Badge tone={isClosed ? "success" : "danger"} dot>
                              {humanizeDisputeStatus(d.status)}
                            </Badge>
                          </div>
                          <div className="mt-1 text-[13.5px] font-medium text-[#111827]">
                            Ordered {d.ordered_quantity} · Customer received{" "}
                            {d.customer_claimed_quantity} · Held {formatInr(d.disputed_amount_paise)}
                          </div>
                          <div className="mt-0.5 text-[12.5px] text-[#64748B]">
                            &ldquo;{d.customer_complaint}&rdquo;
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onInspectDispute(d)}
                          className="shrink-0 text-[12.5px] font-medium text-[#0066FF] hover:underline"
                        >
                          Full view
                        </button>
                      </div>

                      {!isClosed && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => resolveDisputeQuick(d, "BILL_ONLY_RECEIVED_QUANTITY")}
                            className="rounded-lg bg-[#0066FF] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#0052CC]"
                          >
                            Bill only {d.customer_claimed_quantity}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => resolveDisputeQuick(d, "SEND_REPLACEMENT")}
                            className="rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-[12px] font-medium text-[#111827] hover:bg-[#F7F8FA]"
                          >
                            Send replacement
                          </button>
                          <button
                            type="button"
                            disabled={busyId === d.id}
                            onClick={() => resolveDisputeQuick(d, "REMOVE_DISPUTED_CHARGE")}
                            className="rounded-lg border border-[#E5E7EB] px-3 py-1.5 text-[12px] font-medium text-[#111827] hover:bg-[#F7F8FA]"
                          >
                            Waive charge
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Delivery Schedule & Order Changes */}
          <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[#111827]">
                <Package className="h-4 w-4 text-[#64748B]" />
                Deliveries & Recent Chats
              </h2>
              {custApprovals.filter((a) => a.status === "PENDING").length > 0 && (
                <Badge tone="warning">
                  {custApprovals.filter((a) => a.status === "PENDING").length} pending change
                </Badge>
              )}
            </div>

            <div className="max-h-56 divide-y divide-[#E5E7EB] overflow-y-auto">
              {loadingDeliveries ? (
                <div className="px-5 py-6 text-center text-[13px] text-[#64748B]">
                  Loading deliveries...
                </div>
              ) : (
                deliveries.slice(-6).reverse().map((d) => (
                  <div key={d.id} className="flex items-center justify-between px-5 py-2.5 text-[13px]">
                    <div>
                      <span className="font-medium text-[#111827]">
                        {formatShortDate(d.delivery_date)}
                      </span>
                      <span className="text-[#64748B]">
                        {" "}
                        · {d.planned_quantity} ordered ({d.billable_quantity} billable)
                      </span>
                    </div>
                    <Badge tone={deliveryTone(d.status)} dot>
                      {humanizeDeliveryStatus(d.status)}
                    </Badge>
                  </div>
                ))
              )}
            </div>

            {messages.length > 0 && (
              <div className="border-t border-[#E5E7EB] bg-[#F7F8FA] px-5 py-3">
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[#64748B]">
                  <MessageSquare className="h-3.5 w-3.5" />
                  Latest WhatsApp activity
                </div>
                <div className="space-y-1.5">
                  {messages.slice(-3).map((m) => (
                    <div key={m.id} className="flex items-baseline justify-between gap-2 text-[12.5px]">
                      <span className="truncate text-[#111827]">
                        <strong>{m.direction === "INBOUND" ? customer.name.split(" ")[0] : "Hisaab AI"}:</strong>{" "}
                        {m.content}
                      </span>
                      <span className="shrink-0 text-[11px] text-[#64748B]">
                        {formatTime(m.created_at) || formatTimeAgo(m.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
