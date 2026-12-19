"use client";

import { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, FileSearch, Search, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Drawer } from "@/components/ui/Drawer";
import { api } from "@/lib/api";
import {
  formatInr,
  formatShortDate,
  formatTimeAgo,
  getInitials,
  humanizeDisputeAction,
  humanizeDisputeStatus,
} from "@/lib/format";
import type { Dispute } from "@/types/api";

interface DisputesPageProps {
  disputes: Dispute[];
  selectedDispute: Dispute | null;
  onSelectDispute: (d: Dispute | null) => void;
  onOpenSubscriber: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function DisputesPage({
  disputes,
  selectedDispute,
  onSelectDispute,
  onOpenSubscriber,
  onRefresh,
  onNotify,
}: DisputesPageProps) {
  const [statusFilter, setStatusFilter] = useState<"ALL" | "OPEN" | "RESOLVED">("ALL");
  const [search, setSearch] = useState("");

  const openList = disputes.filter(
    (d) =>
      d.status === "OPEN" ||
      d.status === "AWAITING_RIDER_INFO" ||
      d.status === "AWAITING_CUSTOMER_INFO"
  );
  const resolvedList = disputes.filter((d) => d.status === "RESOLVED" || d.status === "REJECTED");
  const totalHeldPaise = openList.reduce((acc, d) => acc + d.disputed_amount_paise, 0);

  const filtered = useMemo(() => {
    return disputes.filter((d) => {
      const isClosed = d.status === "RESOLVED" || d.status === "REJECTED";
      if (statusFilter === "OPEN" && isClosed) return false;
      if (statusFilter === "RESOLVED" && !isClosed) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        d.customer_name.toLowerCase().includes(q) ||
        d.customer_complaint.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q)
      );
    });
  }, [disputes, statusFilter, search]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">Dispute Centre</h1>
        <p className="text-[14px] text-[#64748B]">
          Review delivery discrepancies, rider handover evidence, and adjust customer invoices
        </p>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Ongoing Disputes</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#DC2626]">
            {openList.length}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Amount Held Pending Review</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#D97706]">
            {formatInr(totalHeldPaise)}
          </div>
        </div>
        <div className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3">
          <div className="text-[12px] text-[#64748B]">Resolved Tickets</div>
          <div className="mt-1 text-[20px] font-semibold tabular-nums text-[#059669]">
            {resolvedList.length}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] px-5 py-3">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer or complaint..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF] focus:bg-white"
            />
          </div>
          <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-[#F7F8FA] p-0.5 text-[12.5px]">
            {(
              [
                { id: "ALL", label: `All (${disputes.length})` },
                { id: "OPEN", label: `Open (${openList.length})` },
                { id: "RESOLVED", label: `Resolved (${resolvedList.length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  statusFilter === f.id ? "bg-white text-[#0066FF] shadow-2xs" : "text-[#64748B]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <CheckCircle2 className="mx-auto h-6 w-6 text-[#059669]" />
            <div className="mt-2 text-[14px] font-medium text-[#111827]">No disputes found</div>
            <div className="mt-0.5 text-[13px] text-[#64748B]">
              Delivery shortage or missing meal claims appear here.
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-[#E5E7EB] bg-[#F7F8FA] text-[12px] font-medium text-[#64748B]">
                  <th className="px-5 py-2.5">Dispute</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Order date</th>
                  <th className="px-4 py-2.5">Reason</th>
                  <th className="px-4 py-2.5">Disputed amount</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Opened</th>
                  <th className="px-5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {filtered.map((d) => {
                  const resolved = d.status === "RESOLVED" || d.status === "REJECTED";
                  return (
                    <tr
                      key={d.id}
                      onClick={() => onSelectDispute(d)}
                      className="cursor-pointer transition-colors hover:bg-[#F7F8FA]"
                    >
                      <td className="px-5 py-3 font-mono text-[12px] text-[#64748B]">
                        DSP-{d.id.slice(0, 6).toUpperCase()}
                      </td>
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
                      <td className="px-4 py-3 text-[13px] text-[#111827]">
                        {d.order_date ? formatShortDate(d.order_date) : "—"}
                      </td>
                      <td className="max-w-[230px] truncate px-4 py-3 text-[13px] text-[#64748B]">
                        {d.customer_complaint}
                      </td>
                      <td className="px-4 py-3 tabular-nums font-medium text-[#111827]">
                        {formatInr(d.disputed_amount_paise)}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={resolved ? "success" : "danger"} dot>
                          {humanizeDisputeStatus(d.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-[13px] text-[#64748B]">
                        {formatTimeAgo(d.created_at)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1 text-[12.5px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF]"
                        >
                          {resolved ? "View" : "Resolve"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DisputeDrawer
        dispute={selectedDispute}
        onClose={() => onSelectDispute(null)}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}

export function DisputeDrawer({
  dispute,
  onClose,
  onRefresh,
  onNotify,
}: {
  dispute: Dispute | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [updatedDispute, setUpdatedDispute] = useState<Dispute | null>(null);

  const active = updatedDispute && dispute && updatedDispute.id === dispute.id ? updatedDispute : dispute;
  const resolved = active ? active.status === "RESOLVED" || active.status === "REJECTED" : false;

  async function requestRider() {
    if (!active) return;
    setBusy(true);
    try {
      const next = await api.requestRiderDetails(active.id);
      setUpdatedDispute(next);
      await onRefresh();
      onNotify("Rider handover statement and PIN retrieved.");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to request rider info");
    } finally {
      setBusy(false);
    }
  }

  async function resolve(action: string) {
    if (!active) return;
    setBusy(true);
    try {
      const res = await api.resolveDispute(
        active.id,
        action,
        `Merchant decision: ${humanizeDisputeAction(action)}`
      );
      setUpdatedDispute(res.dispute);
      await onRefresh();
      if (res.payment_link?.ok) {
        onNotify(
          `Dispute resolved. Corrected Paytm link (${formatInr(
            res.payment_link.amount_paise || 0
          )}) sent to ${active.customer_name}.`
        );
      } else {
        onNotify(`Dispute resolved: ${humanizeDisputeAction(action)}.`);
      }
      if (action !== "REQUEST_ADDITIONAL_INFO") onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to resolve dispute");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={Boolean(active)}
      onClose={() => {
        setUpdatedDispute(null);
        onClose();
      }}
      title={active ? `Dispute · ${active.customer_name}` : "Dispute Details"}
      subtitle={
        active
          ? `DSP-${active.id.slice(0, 6).toUpperCase()}${
              active.order_date ? ` · Order ${formatShortDate(active.order_date)}` : ""
            } · Opened ${formatTimeAgo(active.created_at)}`
          : undefined
      }
      widthClass="max-w-[560px]"
    >
      {active && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
            <div>
              <div className="text-[12px] text-[#64748B]">Ordered</div>
              <div className="mt-0.5 text-[18px] font-semibold text-[#111827]">
                {active.ordered_quantity} meals
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[#64748B]">Rider claimed</div>
              <div className="mt-0.5 text-[18px] font-semibold text-[#111827]">
                {active.rider_claimed_quantity} meals
              </div>
            </div>
            <div>
              <div className="text-[12px] text-[#64748B]">Customer received</div>
              <div className="mt-0.5 text-[18px] font-semibold text-[#DC2626]">
                {active.customer_claimed_quantity} meals
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#64748B]">
                <AlertCircle className="h-3.5 w-3.5 text-[#DC2626]" />
                Customer complaint
              </div>
              <p className="mt-1 text-[13.5px] text-[#111827]">
                &ldquo;{active.customer_complaint}&rdquo;
              </p>
            </div>

            <div className="rounded-xl border border-[#E5E7EB] bg-white p-4">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-[#64748B]">
                  <FileSearch className="h-3.5 w-3.5" />
                  Rider response &amp; evidence
                </span>
                {!resolved && !active.rider_response && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={requestRider}
                    className="text-[12.5px] font-medium text-[#0066FF] hover:underline disabled:opacity-50"
                  >
                    Request rider details
                  </button>
                )}
              </div>
              {active.rider_response ? (
                <p className="mt-1 text-[13.5px] text-[#111827]">{active.rider_response}</p>
              ) : (
                <p className="mt-1 text-[13px] text-[#64748B]">
                  No rider statement collected yet.
                </p>
              )}

              {active.evidence.length > 0 && (
                <div className="mt-3 space-y-1.5 border-t border-[#E5E7EB] pt-3">
                  {active.evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex items-center justify-between text-[12.5px] text-[#64748B]"
                    >
                      <span className="capitalize">
                        {ev.evidence_type.replace(/_/g, " ")} ({ev.source})
                      </span>
                      <span className="max-w-[260px] truncate text-[#111827]">
                        {String(
                          ev.payload.location_note ||
                            ev.payload.pin ||
                            ev.payload.rider_response ||
                            ev.payload.complaint ||
                            "Verified"
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-blue-200 bg-[#EFF6FF]/60 p-4">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0066FF]">
              <Sparkles className="h-3.5 w-3.5" />
              AI Recommendation (Advisory Only)
            </div>
            <p className="mt-1.5 text-[13px] text-[#111827]">{active.ai_summary}</p>
            <div className="mt-2 text-[12.5px] font-medium text-[#0B1F3A]">
              Suggested action: {humanizeDisputeAction(active.ai_suggested_action)} · Financial impact:{" "}
              {formatInr(active.disputed_amount_paise)} held
            </div>
          </div>

          {!resolved ? (
            <div className="space-y-2.5 border-t border-[#E5E7EB] pt-4">
              <div className="text-[13px] font-semibold text-[#111827]">Merchant Final Decision</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => resolve("BILL_ONLY_RECEIVED_QUANTITY")}
                  className="rounded-lg bg-[#0066FF] px-3.5 py-2.5 text-[13px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
                >
                  Adjust quantity (Bill {active.customer_claimed_quantity})
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => resolve("SEND_REPLACEMENT")}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-[13px] font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50"
                >
                  Send replacement
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => resolve("REMOVE_DISPUTED_CHARGE")}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-[13px] font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50"
                >
                  Waive charge (₹0)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => resolve("REQUEST_ADDITIONAL_INFO")}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-[13px] font-medium text-[#111827] hover:bg-[#F7F8FA] disabled:opacity-50"
                >
                  Request more information
                </button>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => resolve("REJECT_CLAIM")}
                className="w-full rounded-lg border border-red-200 bg-white px-3.5 py-2 text-[13px] font-medium text-[#DC2626] hover:bg-red-50 disabled:opacity-50"
              >
                Reject claim &amp; keep original charge
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-[13px]">
              <div className="font-semibold text-[#059669]">
                Resolved · {humanizeDisputeAction(active.resolution_action || "")}
              </div>
              {active.resolution_note && (
                <div className="mt-1 text-[#64748B]">{active.resolution_note}</div>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
