"use client";

import { useEffect, useState } from "react";
import { CalendarClock, Send } from "lucide-react";
import { Drawer } from "@/components/ui/Drawer";
import { api } from "@/lib/api";
import type { PlanRescheduleResponse, SubscriptionPlan } from "@/types/api";

interface ReschedulePlanModalProps {
  open: boolean;
  onClose: () => void;
  plans: SubscriptionPlan[];
  initialPlanId?: string | null;
  defaultFromDate?: string;
  onCompleted: (res: PlanRescheduleResponse) => Promise<void>;
  onError: (msg: string) => void;
}

function addDaysIso(isoDate: string, days: number): string {
  const base = isoDate ? new Date(`${isoDate}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setDate(base.getDate() + days);
  return base.toISOString().slice(0, 10);
}

export function ReschedulePlanModal({
  open,
  onClose,
  plans,
  initialPlanId,
  defaultFromDate,
  onCompleted,
  onError,
}: ReschedulePlanModalProps) {
  const [planId, setPlanId] = useState(initialPlanId || plans[0]?.id || "");
  const [fromDate, setFromDate] = useState(defaultFromDate || "");
  const [toDate, setToDate] = useState(defaultFromDate ? addDaysIso(defaultFromDate, 2) : "");
  const [reason, setReason] = useState("");
  const [notifyCustomers, setNotifyCustomers] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPlanId(initialPlanId || plans[0]?.id || "");
    const fromVal = defaultFromDate || new Date().toISOString().slice(0, 10);
    setFromDate(fromVal);
    setToDate(addDaysIso(fromVal, 2));
    setReason("");
    setNotifyCustomers(true);
  }, [open, initialPlanId, defaultFromDate, plans]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!planId || !fromDate || !toDate) return;
    setSubmitting(true);
    try {
      const res = await api.reschedulePlan(planId, {
        from_date: fromDate,
        to_date: toDate,
        reason,
        notify_customers: notifyCustomers,
      });
      await onCompleted(res);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not reschedule batch");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Shift Schedule & Broadcast"
      subtitle="Move scheduled orders or sessions from one date to another without double-billing"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <label className="block text-[13px] font-medium text-[#111827]">
          Subscription plan / batch
          <select
            value={planId}
            onChange={(e) => setPlanId(e.target.value)}
            required
            className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] bg-white px-3 text-[13.5px] outline-none focus:border-[#0066FF]"
          >
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.delivery_time})
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block text-[13px] font-medium text-[#111827]">
            From date
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              required
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] outline-none focus:border-[#0066FF]"
            />
          </label>
          <label className="block text-[13px] font-medium text-[#111827]">
            Shift to date
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              required
              className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] outline-none focus:border-[#0066FF]"
            />
          </label>
        </div>

        <label className="block text-[13px] font-medium text-[#111827]">
          Reason / broadcast note (optional)
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Shifting Saturday batch to Monday 5 PM"
            className="mt-1.5 h-9 w-full rounded-lg border border-[#E5E7EB] px-3 text-[13.5px] outline-none focus:border-[#0066FF]"
          />
        </label>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3">
          <input
            type="checkbox"
            checked={notifyCustomers}
            onChange={(e) => setNotifyCustomers(e.target.checked)}
            className="h-4 w-4 accent-[#0066FF]"
          />
          <div>
            <div className="text-[13px] font-medium text-[#111827]">
              Broadcast WhatsApp update to affected subscribers
            </div>
            <div className="text-[11.5px] text-[#64748B]">
              Sends schedule change notice and lets subscribers reply to skip if unavailable.
            </div>
          </div>
        </label>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="h-9 rounded-lg border border-[#E5E7EB] px-4 text-[13px] font-medium text-[#374151] hover:bg-[#F7F8FA]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !planId}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0066FF] px-4 text-[13px] font-medium text-white hover:bg-[#0052CC] disabled:opacity-50"
          >
            {notifyCustomers ? <Send className="h-3.5 w-3.5" /> : <CalendarClock className="h-3.5 w-3.5" />}
            <span>{submitting ? "Shifting..." : "Shift Schedule"}</span>
          </button>
        </div>
      </form>
    </Drawer>
  );
}
