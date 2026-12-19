"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Check, Clock, MapPin, MessageSquare, Phone, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Drawer } from "@/components/ui/Drawer";
import { api } from "@/lib/api";
import {
  formatFullDate,
  formatInr,
  formatShortDate,
  formatTimeAgo,
  getInitials,
  humanizeRequestType,
} from "@/lib/format";
import type { Customer, OrderChangeRequest, Subscription, SubscriptionPlan } from "@/types/api";

interface ApprovalsPageProps {
  approvals: OrderChangeRequest[];
  customers: Customer[];
  subscriptions: Subscription[];
  plans: SubscriptionPlan[];
  selectedApproval: OrderChangeRequest | null;
  onSelectApproval: (req: OrderChangeRequest | null) => void;
  onOpenSubscriber: (customerId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

function getPlanForReq(
  req: OrderChangeRequest,
  subscriptions: Subscription[],
  plans: SubscriptionPlan[]
): SubscriptionPlan | undefined {
  const sub = subscriptions.find((s) => s.id === req.subscription_id);
  return sub ? plans.find((p) => p.id === sub.plan_id) : plans[0];
}

export function ApprovalsPage({
  approvals,
  customers,
  subscriptions,
  plans,
  selectedApproval,
  onSelectApproval,
  onOpenSubscriber,
  onRefresh,
  onNotify,
}: ApprovalsPageProps) {
  const [filter, setFilter] = useState<"PENDING" | "ALL">("PENDING");
  const [search, setSearch] = useState("");
  const visible = approvals.filter((a) => {
    if (filter === "PENDING" && a.status !== "PENDING") return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return a.customer_name.toLowerCase().includes(q) || a.reason.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-tight text-[#111827]">
            Approval Requests
          </h1>
          <p className="text-[14px] text-[#64748B]">
            Kitchen prep and billing update only after your approval
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer or note..."
              className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white pl-8 pr-3 text-[13px] outline-none focus:border-[#0066FF]"
            />
          </div>
          <div className="inline-flex rounded-lg border border-[#E5E7EB] bg-white p-0.5 text-[13px]">
            <button
              type="button"
              onClick={() => setFilter("PENDING")}
              className={`rounded-md px-3 py-1.5 font-medium ${
                filter === "PENDING" ? "bg-[#EFF6FF] text-[#0066FF]" : "text-[#64748B]"
              }`}
            >
              Pending ({approvals.filter((a) => a.status === "PENDING").length})
            </button>
            <button
              type="button"
              onClick={() => setFilter("ALL")}
              className={`rounded-md px-3 py-1.5 font-medium ${
                filter === "ALL" ? "bg-[#EFF6FF] text-[#0066FF]" : "text-[#64748B]"
              }`}
            >
              All History ({approvals.length})
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
        {visible.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <Clock className="mx-auto h-6 w-6 text-[#94A3B8]" />
            <div className="mt-2 text-[14px] font-medium text-[#111827]">You&apos;re all caught up.</div>
            <div className="mt-0.5 text-[13px] text-[#64748B]">
              New customer requests will appear here.
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[#E5E7EB]">
            {visible.map((req) => (
              <motion.div
                key={req.id}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                onClick={() => onSelectApproval(req)}
                className="flex cursor-pointer flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-[#F7F8FA]"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-[#0B1F3A]">
                    {getInitials(req.customer_name)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenSubscriber(req.customer_id);
                        }}
                        className="text-[14px] font-semibold text-[#111827] hover:text-[#0066FF] hover:underline"
                      >
                        {req.customer_name}
                      </button>
                      <Badge
                        tone={
                          req.status === "APPROVED"
                            ? "success"
                            : req.status === "REJECTED"
                            ? "danger"
                            : "warning"
                        }
                      >
                        {req.status === "PENDING"
                          ? "Awaiting approval"
                          : req.status === "APPROVED"
                          ? "Approved"
                          : "Declined"}
                      </Badge>
                    </div>
                    <div className="mt-0.5 text-[13px] text-[#64748B]">
                      {humanizeRequestType(req.request_type)} for {formatShortDate(req.target_date)} ·{" "}
                      {req.original_quantity} → {req.requested_quantity} meals · {formatTimeAgo(req.created_at)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  {(() => {
                    const unitPrice = getPlanForReq(req, subscriptions, plans)?.price_paise ?? 0;
                    return (
                      <span className="tabular-nums text-[14px] font-medium text-[#111827]">
                        {formatInr(req.original_quantity * unitPrice)} →{" "}
                        {formatInr(req.requested_quantity * unitPrice)}
                      </span>
                    );
                  })()}
                  <button
                    type="button"
                    className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-[13px] font-medium text-[#111827] hover:border-[#0066FF] hover:text-[#0066FF]"
                  >
                    Review request
                  </button>
                </div>
              </motion.div>
            ))}
          </div>
        )}
      </div>

      <ApprovalDrawer
        approval={selectedApproval}
        customers={customers}
        subscriptions={subscriptions}
        plans={plans}
        onClose={() => onSelectApproval(null)}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />
    </div>
  );
}

export function ApprovalDrawer({
  approval,
  customers = [],
  subscriptions,
  plans,
  onClose,
  onRefresh,
  onNotify,
}: {
  approval: OrderChangeRequest | null;
  customers?: Customer[];
  subscriptions: Subscription[];
  plans: SubscriptionPlan[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const plan = approval ? getPlanForReq(approval, subscriptions, plans) : undefined;
  const cust = approval ? customers.find((c) => c.id === approval.customer_id) : undefined;
  const unitPrice = plan?.price_paise ?? 0;

  async function decide(approve: boolean, note: string) {
    if (!approval) return;
    setBusy(true);
    try {
      await api.decideApproval(approval.id, approve, note);
      await onRefresh();
      onNotify(
        approve
          ? `Approved ${approval.customer_name}'s request. Kitchen prep updated.`
          : `Sent clarification/decline update to ${approval.customer_name}.`
      );
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not process decision");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={Boolean(approval)}
      onClose={onClose}
      title={approval ? approval.customer_name : "Request Details"}
      subtitle={approval ? `Submitted ${formatTimeAgo(approval.created_at)}` : undefined}
      footer={
        approval && approval.status === "PENDING" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => decide(false, "Request declined by merchant")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-medium text-[#DC2626] hover:bg-red-50 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" /> Reject
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  decide(false, "Please clarify your exact meal count on WhatsApp so we can confirm.")
                }
                className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-medium text-[#111827] hover:bg-slate-50 disabled:opacity-50"
              >
                Ask for clarification
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => decide(true, "Approved on merchant dashboard")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" /> Approve
              </button>
            </div>
          </div>
        ) : undefined
      }
    >
      {approval && (
        <div className="space-y-4">
          {cust && (
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-[12.5px] text-[#64748B]">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5" /> {cust.phone}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5" /> {cust.address}
              </span>
            </div>
          )}

          {/* Original Message */}
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-4">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#64748B]">
              <MessageSquare className="h-3.5 w-3.5" />
              Original WhatsApp message
            </div>
            <div className="mt-1.5 text-[14px] font-medium text-[#111827]">
              &ldquo;{approval.reason}&rdquo;
            </div>
            <div className="mt-2 text-[12.5px] text-[#64748B]">
              AI interpretation: {humanizeRequestType(approval.request_type)} for{" "}
              {formatFullDate(approval.target_date)}
            </div>
          </div>

          {/* Order Comparison */}
          <div className="divide-y divide-[#E5E7EB] rounded-xl border border-[#E5E7EB] bg-white">
            <div className="flex items-center justify-between px-4 py-3 text-[13.5px]">
              <span className="text-[#64748B]">Current quantity</span>
              <span className="font-semibold text-[#111827]">{approval.original_quantity}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-3 text-[13.5px]">
              <span className="text-[#64748B]">Requested quantity</span>
              <span className="font-semibold text-[#0066FF]">{approval.requested_quantity}</span>
            </div>
            <div className="flex items-center justify-between px-4 py-3 text-[13.5px]">
              <span className="text-[#64748B]">Previous amount</span>
              <span className="tabular-nums font-medium text-[#111827]">
                {formatInr(approval.original_quantity * unitPrice)}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-3 text-[13.5px]">
              <span className="text-[#64748B]">Updated amount</span>
              <span className="tabular-nums font-semibold text-[#111827]">
                {formatInr(approval.requested_quantity * unitPrice)}
              </span>
            </div>
            <div className="flex items-center justify-between px-4 py-3 text-[13.5px]">
              <span className="text-[#64748B]">Price difference</span>
              <span className="tabular-nums font-medium text-[#059669]">
                {approval.requested_quantity >= approval.original_quantity ? "+" : ""}
                {formatInr((approval.requested_quantity - approval.original_quantity) * unitPrice)}
              </span>
            </div>
          </div>

          {/* Merchant Policy */}
          <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 text-[13px]">
            <div className="font-medium text-[#111827]">Applicable Merchant Policy</div>
            <p className="mt-1 text-[#64748B]">
              Same-day modification cutoff for {plan?.name || "this plan"} is{" "}
              {plan?.modification_cutoff_time || "09:00"} IST. Requests submitted before cutoff can
              be approved directly into the kitchen preparation schedule.
            </p>
          </div>
        </div>
      )}
    </Drawer>
  );
}
