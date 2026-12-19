"use client";

import { useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  FileText,
  Link2,
  Plus,
  Search,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Drawer } from "@/components/ui/Drawer";
import { api } from "@/lib/api";
import {
  formatInr,
  formatShortDate,
  formatTime,
  humanizeCashStatus,
  humanizeInvoiceStatus,
  humanizePaymentChannel,
} from "@/lib/format";
import type { CashCollection, Customer, Invoice, PaymentRecord } from "@/types/api";

export function InvoicesPage({
  merchantId,
  invoices,
  customers,
  selectedInvoice,
  onSelectInvoice,
  onOpenSubscriber,
  onRefresh,
  onNotify,
}: {
  merchantId: string;
  invoices: Invoice[];
  customers: Customer[];
  selectedInvoice: Invoice | null;
  onSelectInvoice: (inv: Invoice | null) => void;
  onOpenSubscriber: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [scopeFilter, setScopeFilter] = useState<"ALL" | "MONTHLY" | "DAILY">("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const filtered = useMemo(() => {
    return invoices.filter((i) => {
      if (scopeFilter !== "ALL" && i.scope !== scopeFilter) return false;
      if (statusFilter !== "ALL" && i.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        i.customer_name.toLowerCase().includes(q) ||
        i.invoice_number.toLowerCase().includes(q)
      );
    });
  }, [invoices, scopeFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const monthlyList = invoices.filter((i) => i.scope === "MONTHLY");
  const summary = {
    billed: monthlyList.reduce((acc, i) => acc + i.total_payable_paise, 0),
    collected: monthlyList.reduce((acc, i) => acc + i.paid_paise, 0),
    held: monthlyList.reduce((acc, i) => acc + i.disputed_hold_paise, 0),
    outstanding: monthlyList.reduce((acc, i) => acc + i.outstanding_paise, 0),
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Invoices</h1>
          <p className="text-[14px] text-[#64748B]">
            Monthly statements, daily orders, advances, dispute holds, and Paytm payment links
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5 text-[13px]">
          {(["ALL", "MONTHLY", "DAILY"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setPage(1);
                setScopeFilter(s);
              }}
              className={`rounded-md px-3 py-1.5 font-medium ${
                scopeFilter === s ? "bg-[#EFF6FF] text-[#0066FF]" : "text-[#64748B]"
              }`}
            >
              {s === "ALL" ? "All" : s === "MONTHLY" ? "Monthly" : "Order"}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Monthly Billed</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#111827]">
            {formatInr(summary.billed)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Collected</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#059669]">
            {formatInr(summary.collected)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Disputed Hold</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#DC2626]">
            {formatInr(summary.held)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Total Unpaid</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#D97706]">
            {formatInr(summary.outstanding)}
          </div>
        </div>
      </div>

      {/* Search & Status Filter */}
      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search customer or invoice..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF] focus:bg-white"
            />
          </div>
          <select
            aria-label="Filter by invoice status"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[13px] outline-none"
          >
            <option value="ALL">All statuses</option>
            <option value="ISSUED">Unpaid</option>
            <option value="PARTIALLY_PAID">Partially paid</option>
            <option value="ON_HOLD">On hold</option>
            <option value="PAID">Paid</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[12px] font-medium text-[#64748B]">
                <th className="px-5 py-2.5">Invoice</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Period</th>
                <th className="px-4 py-2.5">Payable</th>
                <th className="px-4 py-2.5">Paid</th>
                <th className="px-4 py-2.5">Balance due</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-5 py-2.5 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {paginated.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-[13px] text-[#64748B]">
                    No invoices match your filter.
                  </td>
                </tr>
              ) : (
                paginated.map((inv) => (
                  <tr
                    key={inv.id}
                    onClick={() => onSelectInvoice(inv)}
                    className="cursor-pointer transition-colors hover:bg-[#F7F8FA]"
                  >
                    <td className="px-5 py-3 font-medium text-[#111827]">{inv.invoice_number}</td>
                    <td
                      className="px-4 py-3 text-[#111827]"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSubscriber(inv.customer_id);
                      }}
                    >
                      <span className="hover:text-[#0066FF] hover:underline">
                        {inv.customer_name}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[13px] text-[#64748B]">{inv.billing_period}</td>
                    <td className="px-4 py-3 tabular-nums text-[#111827]">
                      {formatInr(inv.total_payable_paise)}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-[#059669]">
                      {formatInr(inv.paid_paise)}
                    </td>
                    <td className="px-4 py-3 tabular-nums font-semibold text-[#111827]">
                      {formatInr(inv.outstanding_paise)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        tone={
                          inv.status === "PAID"
                            ? "success"
                            : inv.status === "ON_HOLD"
                            ? "danger"
                            : inv.status === "PARTIALLY_PAID"
                            ? "blue"
                            : "warning"
                        }
                        dot
                      >
                        {humanizeInvoiceStatus(inv.status)}
                      </Badge>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        type="button"
                        className="text-[13px] font-medium text-[#0066FF] hover:underline"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-[#E5E7EB] px-5 py-3 text-[13px] text-[#64748B]">
          <span>
            Showing {(page - 1) * pageSize + (filtered.length > 0 ? 1 : 0)}–
            {Math.min(page * pageSize, filtered.length)} of {filtered.length} invoices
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

      <InvoiceDrawer
        merchantId={merchantId}
        invoice={selectedInvoice}
        customers={customers}
        onClose={() => onSelectInvoice(null)}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}

export function InvoiceDrawer({
  merchantId,
  invoice,
  customers = [],
  onClose,
  onRefresh,
  onNotify,
}: {
  merchantId?: string;
  invoice: Invoice | null;
  customers?: Customer[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const cust = invoice ? customers.find((c) => c.id === invoice.customer_id) : undefined;

  async function generateLink() {
    if (!invoice) return;
    setBusy(true);
    try {
      const res = await api.generatePaymentLink(invoice.id, "PAYTM_UPI");
      await onRefresh();
      onNotify(`Paytm payment link created (${res.payment_reference}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not generate link");
    } finally {
      setBusy(false);
    }
  }

  async function simulatePayment() {
    if (!invoice || !invoice.payment_reference) return;
    setBusy(true);
    try {
      await api.simulatePaytmWebhook({
        payment_reference: invoice.payment_reference,
        invoice_number: invoice.invoice_number,
        transaction_id: `GPAY-TXN-${Date.now()}`,
        amount_paise: invoice.outstanding_paise,
        status: "SUCCESS",
        payment_channel: "GPAY_VIA_PAYTM",
      });
      await onRefresh();
      onNotify(`Payment verified for ${invoice.invoice_number}. Balance is ₹0.`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Payment simulation failed");
    } finally {
      setBusy(false);
    }
  }

  async function assignCashCollection() {
    if (!invoice || !merchantId) return;
    setBusy(true);
    try {
      await api.createCashCollection(merchantId, {
        customer_id: invoice.customer_id,
        invoice_id: invoice.id,
        expected_amount_paise: invoice.outstanding_paise,
        collector_name: "Ramesh Rider",
        notes: `Assigned from invoice ${invoice.invoice_number}`,
      });
      await onRefresh();
      onNotify(`Assigned cash collection of ${formatInr(invoice.outstanding_paise)} to rider.`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not assign cash collection");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={Boolean(invoice)}
      onClose={onClose}
      title={invoice ? invoice.invoice_number : "Invoice"}
      subtitle={
        invoice
          ? `${invoice.customer_name}${cust ? ` · ${cust.phone}` : ""} · ${invoice.billing_period}`
          : undefined
      }
      widthClass="max-w-[540px]"
      footer={
        invoice && invoice.outstanding_paise > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {merchantId && (
              <button
                type="button"
                disabled={busy}
                onClick={assignCashCollection}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-medium text-[#111827] hover:bg-slate-50 disabled:opacity-50"
              >
                <Wallet className="h-3.5 w-3.5 text-[#D97706]" /> Collect in Cash
              </button>
            )}
            <div className="ml-auto flex items-center gap-2">
              {!invoice.payment_reference ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={generateLink}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
                >
                  <Link2 className="h-3.5 w-3.5" /> Generate Paytm Link
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={simulatePayment}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#059669] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#047857] disabled:opacity-50"
                >
                  <CreditCard className="h-3.5 w-3.5" /> Verify GPay → Paytm (
                  {formatInr(invoice.outstanding_paise)})
                </button>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {invoice && (
        <div className="space-y-4">
          {cust && (
            <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] px-4 py-3 text-[13px] text-[#64748B]">
              Delivery address: <strong className="text-[#111827]">{cust.address}</strong>
            </div>
          )}

          {invoice.payment_link && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-[#EFF6FF]/70 px-4 py-2.5 text-[12.5px]">
              <span className="truncate font-mono text-[#0B1F3A]">{invoice.payment_link}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(invoice.payment_link || "");
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="inline-flex shrink-0 items-center gap-1 font-medium text-[#0066FF]"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          )}

          {/* Summary */}
          <div className="divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex justify-between px-4 py-2.5 text-[13.5px]">
              <span className="text-[#64748B]">Meal charges (subtotal)</span>
              <span className="tabular-nums font-medium text-[#111827]">
                {formatInr(invoice.subtotal_paise)}
              </span>
            </div>
            <div className="flex justify-between px-4 py-2.5 text-[13.5px]">
              <span className="text-[#64748B]">Credits &amp; adjustments</span>
              <span className="tabular-nums font-medium text-[#059669]">
                -{formatInr(invoice.credit_paise)}
              </span>
            </div>
            <div className="flex justify-between px-4 py-2.5 text-[13.5px]">
              <span className="text-[#64748B]">Verified advance applied</span>
              <span className="tabular-nums font-medium text-[#059669]">
                -{formatInr(invoice.advance_applied_paise)}
              </span>
            </div>
            {invoice.disputed_hold_paise > 0 && (
              <div className="flex justify-between px-4 py-2.5 text-[13.5px]">
                <span className="text-[#DC2626]">Disputed amount on hold</span>
                <span className="tabular-nums font-medium text-[#DC2626]">
                  -{formatInr(invoice.disputed_hold_paise)}
                </span>
              </div>
            )}
            <div className="flex justify-between px-4 py-2.5 text-[13.5px]">
              <span className="text-[#64748B]">Payments received</span>
              <span className="tabular-nums font-medium text-[#059669]">
                -{formatInr(invoice.paid_paise)}
              </span>
            </div>
            <div className="flex justify-between bg-[#F7F8FA] px-4 py-3 text-[14px] font-semibold">
              <span className="text-[#111827]">Final outstanding balance</span>
              <span className="tabular-nums text-[#111827]">
                {formatInr(invoice.outstanding_paise)}
              </span>
            </div>
          </div>

          {/* Itemised Records */}
          <div>
            <h3 className="mb-2 flex items-center gap-1.5 text-[13.5px] font-semibold text-[#111827]">
              <FileText className="h-4 w-4 text-[#64748B]" /> Itemised Deliveries (
              {invoice.items.length})
            </h3>
            <div className="max-h-56 divide-y divide-[#E5E7EB] overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white">
              {invoice.items.map((it) => (
                <div key={it.id} className="flex items-center justify-between px-4 py-2 text-[13px]">
                  <div>
                    <div className="text-[#111827]">{it.description}</div>
                    {it.is_on_hold && (
                      <span className="text-[11.5px] text-[#DC2626]">Held pending dispute review</span>
                    )}
                  </div>
                  <span className="tabular-nums font-medium text-[#111827]">
                    {formatInr(it.amount_paise)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Drawer>
  );
}

export function PaymentsPage({
  payments,
  invoices,
  onOpenSubscriber,
}: {
  payments: PaymentRecord[];
  invoices: Invoice[];
  onOpenSubscriber: (customerId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState("ALL");
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const invById = useMemo(() => new Map(invoices.map((i) => [i.id, i])), [invoices]);

  const filtered = useMemo(() => {
    return payments.filter((p) => {
      if (channelFilter !== "ALL" && p.payment_channel !== channelFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        p.customer_name.toLowerCase().includes(q) ||
        (p.provider_transaction_id || p.payment_reference).toLowerCase().includes(q)
      );
    });
  }, [payments, channelFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const paytmSum = payments
    .filter((p) => p.status === "SUCCESS" && p.is_digital_paytm_volume)
    .reduce((acc, p) => acc + p.amount_paise, 0);
  const cashSum = payments
    .filter((p) => p.status === "SUCCESS" && p.mode === "CASH")
    .reduce((acc, p) => acc + p.amount_paise, 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Transactions</h1>
        <p className="text-[14px] text-[#64748B]">
          Verified Paytm digital settlements and recorded cash receipts
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#DCE6F4] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Paytm Digital Volume</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#0066FF]">
            {formatInr(paytmSum)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Cash Receipts</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#D97706]">
            {formatInr(cashSum)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Verified Transactions</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#111827]">
            {payments.filter((p) => p.status === "SUCCESS").length}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search customer or transaction..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF] focus:bg-white"
            />
          </div>
          <select
            aria-label="Filter by payment channel"
            value={channelFilter}
            onChange={(e) => {
              setPage(1);
              setChannelFilter(e.target.value);
            }}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-[13px] outline-none"
          >
            <option value="ALL">All channels</option>
            <option value="PAYTM_UPI">Paytm UPI</option>
            <option value="GPAY_VIA_PAYTM">Google Pay (Paytm)</option>
            <option value="CASH">Cash</option>
          </select>
        </div>

        <table className="w-full border-collapse text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[12px] font-medium text-[#64748B]">
              <th className="px-5 py-2.5">Customer</th>
              <th className="px-4 py-2.5">Invoice</th>
              <th className="px-4 py-2.5">Payment method</th>
              <th className="px-4 py-2.5">Reference</th>
              <th className="px-4 py-2.5">Amount</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-5 py-2.5 text-right">Date &amp; Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB]">
            {paginated.map((p) => {
              const inv = invById.get(p.invoice_id);
              return (
                <tr key={p.id} className="hover:bg-[#F7F8FA]">
                  <td className="px-5 py-3">
                    <button
                      type="button"
                      onClick={() => onOpenSubscriber(p.customer_id)}
                      className="font-medium text-[#111827] hover:text-[#0066FF] hover:underline"
                    >
                      {p.customer_name}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-[13px] text-[#64748B]">
                    {inv?.invoice_number || "—"}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-[13px] text-[#111827]">
                      {p.mode === "CASH" ? (
                        <Wallet className="h-3.5 w-3.5 text-[#D97706]" />
                      ) : (
                        <CreditCard className="h-3.5 w-3.5 text-[#0066FF]" />
                      )}
                      {humanizePaymentChannel(p.payment_channel)}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[#64748B]">
                    {p.provider_transaction_id || p.payment_reference}
                  </td>
                  <td className="px-4 py-3 tabular-nums font-medium text-[#111827]">
                    {formatInr(p.amount_paise)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge
                      tone={
                        p.status === "SUCCESS"
                          ? "success"
                          : p.status === "FAILED"
                          ? "danger"
                          : "warning"
                      }
                      dot
                    >
                      {p.status === "SUCCESS" ? "Verified" : p.status === "FAILED" ? "Failed" : "Pending"}
                    </Badge>
                  </td>
                  <td className="px-5 py-3 text-right text-[13px] text-[#64748B]">
                    {formatShortDate((p.verified_at || p.created_at).slice(0, 10))} ·{" "}
                    {formatTime(p.verified_at || p.created_at)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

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
    </div>
  );
}

export function CashReconciliationPage({
  merchantId,
  cashCollections,
  customers,
  invoices,
  onOpenSubscriber,
  onRefresh,
  onNotify,
}: {
  merchantId: string;
  cashCollections: CashCollection[];
  customers: Customer[];
  invoices: Invoice[];
  onOpenSubscriber: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [custId, setCustId] = useState(customers[0]?.id || "");
  const [amountInr, setAmountInr] = useState("300");
  const [collector, setCollector] = useState("Ramesh Rider");
  const [creating, setCreating] = useState(false);

  async function recordCash(cc: CashCollection) {
    setBusyId(cc.id);
    try {
      await api.recordCashCollected(cc.id, cc.expected_amount_paise, cc.collector_name);
      await onRefresh();
      onNotify(`Recorded ${formatInr(cc.expected_amount_paise)} cash from ${cc.customer_name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to record cash");
    } finally {
      setBusyId(null);
    }
  }

  async function reconcile(cc: CashCollection) {
    setBusyId(cc.id);
    try {
      await api.reconcileCash(cc.id);
      await onRefresh();
      onNotify(`Handover reconciled for ${formatInr(cc.collected_amount_paise)}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to reconcile handover");
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateCash(e: React.FormEvent) {
    e.preventDefault();
    if (!custId) return;
    setCreating(true);
    try {
      const inv = invoices.find((i) => i.customer_id === custId && i.scope === "MONTHLY");
      await api.createCashCollection(merchantId, {
        customer_id: custId,
        invoice_id: inv?.id || null,
        expected_amount_paise: Math.max(100, Math.round(Number(amountInr) * 100)),
        collector_name: collector.trim() || "Ramesh Rider",
        notes: "Assigned from cash reconciliation",
      });
      await onRefresh();
      onNotify("Assigned cash collection to rider.");
      setModalOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not assign cash collection");
    } finally {
      setCreating(false);
    }
  }

  const awaitingSum = cashCollections
    .filter((c) => c.status === "PENDING")
    .reduce((acc, c) => acc + c.expected_amount_paise, 0);
  const withRiderSum = cashCollections
    .filter((c) => c.status === "COLLECTED_BY_RIDER")
    .reduce((acc, c) => acc + c.collected_amount_paise, 0);
  const reconciledSum = cashCollections
    .filter((c) => c.status === "RECONCILED")
    .reduce((acc, c) => acc + c.collected_amount_paise, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">
            Cash Reconciliation
          </h1>
          <p className="text-[14px] text-[#64748B]">
            Track cash collected by riders and confirm handovers separately from Paytm digital volume
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 text-[13px] font-medium text-white hover:bg-[#0052CC]"
        >
          <Plus className="h-4 w-4" /> Assign Cash Collection
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Awaiting Rider Collection</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#111827]">
            {formatInr(awaitingSum)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Held by Riders (Handover Due)</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#D97706]">
            {formatInr(withRiderSum)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Reconciled Cash</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#059669]">
            {formatInr(reconciledSum)}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <table className="w-full border-collapse text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[12px] font-medium text-[#64748B]">
              <th className="px-5 py-2.5">Customer</th>
              <th className="px-4 py-2.5">Assigned collector</th>
              <th className="px-4 py-2.5">Expected</th>
              <th className="px-4 py-2.5">Collected</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Notes</th>
              <th className="px-5 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E7EB]">
            {cashCollections.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-10 text-center text-[13px] text-[#64748B]">
                  No cash collections recorded yet.
                </td>
              </tr>
            ) : (
              cashCollections.map((cc) => (
                <tr key={cc.id} className="hover:bg-[#F7F8FA]">
                  <td className="px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() => onOpenSubscriber(cc.customer_id)}
                      className="font-medium text-[#111827] hover:text-[#0066FF] hover:underline"
                    >
                      {cc.customer_name}
                    </button>
                  </td>
                  <td className="px-4 py-3.5 text-[#64748B]">{cc.collector_name}</td>
                  <td className="px-4 py-3.5 tabular-nums text-[#111827]">
                    {formatInr(cc.expected_amount_paise)}
                  </td>
                  <td className="px-4 py-3.5 tabular-nums font-medium text-[#111827]">
                    {formatInr(cc.collected_amount_paise)}
                  </td>
                  <td className="px-4 py-3.5">
                    <Badge
                      tone={
                        cc.status === "RECONCILED"
                          ? "success"
                          : cc.status === "COLLECTED_BY_RIDER"
                          ? "warning"
                          : "neutral"
                      }
                      dot
                    >
                      {humanizeCashStatus(cc.status)}
                    </Badge>
                  </td>
                  <td className="max-w-[200px] truncate px-4 py-3.5 text-[12.5px] text-[#64748B]">
                    {cc.notes || "—"}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {cc.status === "PENDING" && (
                      <button
                        type="button"
                        disabled={busyId === cc.id}
                        onClick={() => recordCash(cc)}
                        className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1 text-[12.5px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF]"
                      >
                        Record receipt
                      </button>
                    )}
                    {cc.status === "COLLECTED_BY_RIDER" && (
                      <button
                        type="button"
                        disabled={busyId === cc.id}
                        onClick={() => reconcile(cc)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0066FF] px-3 py-1 text-[12.5px] font-medium text-white hover:bg-[#0052CC]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Confirm handover
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Drawer
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Assign Cash Collection"
        subtitle="Schedule a rider to collect cash from a subscriber"
      >
        <form onSubmit={handleCreateCash} className="space-y-4">
          <label className="block text-[13px] font-medium text-[#111827]">
            Subscriber
            <select
              value={custId}
              onChange={(e) => setCustId(e.target.value)}
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[14px] outline-none focus:border-[#0066FF]"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.phone})
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[13px] font-medium text-[#111827]">
              Expected amount (₹)
              <input
                type="number"
                min={1}
                value={amountInr}
                onChange={(e) => setAmountInr(e.target.value)}
                required
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
              />
            </label>
            <label className="block text-[13px] font-medium text-[#111827]">
              Assigned rider
              <input
                value={collector}
                onChange={(e) => setCollector(e.target.value)}
                required
                className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[14px] outline-none focus:border-[#0066FF]"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-lg bg-[#0066FF] py-2.5 text-[13.5px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
          >
            {creating ? "Assigning..." : "Create Cash Collection"}
          </button>
        </form>
      </Drawer>
    </div>
  );
}
