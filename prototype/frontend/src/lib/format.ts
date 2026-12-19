export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(rupees);
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso.includes("T") ? iso : `${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

export function formatFullDate(iso: string): string {
  const d = new Date(iso.includes("T") ? iso : `${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTimeAgo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("");
}

export function humanizeDeliveryStatus(status: string): string {
  const map: Record<string, string> = {
    SCHEDULED: "Scheduled",
    ACCEPTED: "Confirmed",
    PREPARING: "Preparing",
    PACKED: "Packed",
    OUT_FOR_DELIVERY: "Out for delivery",
    RIDER_REPORTED_DELIVERED: "Delivered (unconfirmed)",
    CUSTOMER_CONFIRMED: "Confirmed",
    SKIPPED: "Skipped",
    CANCELLED: "Cancelled",
    RESCHEDULED: "Rescheduled",
    DISPUTED: "Disputed",
    RESOLVED: "Resolved",
  };
  return map[status] || "Scheduled";
}

export function humanizeDisputeStatus(status: string): string {
  const map: Record<string, string> = {
    OPEN: "Open",
    AWAITING_RIDER_INFO: "Checking with rider",
    AWAITING_CUSTOMER_INFO: "Awaiting customer",
    RESOLVED: "Resolved",
    REJECTED: "Closed",
  };
  return map[status] || "Open";
}

export function humanizeRequestType(reqType: string): string {
  const map: Record<string, string> = {
    QUANTITY_CHANGE: "Quantity change",
    SKIP: "Skip delivery",
    RESCHEDULE: "Schedule shift",
    PAUSE: "Pause subscription",
    RESUME: "Resume subscription",
    ESCALATION: "Customer inquiry",
  };
  return map[reqType] || "Order update";
}

export function humanizeInvoiceStatus(status: string): string {
  const map: Record<string, string> = {
    DRAFT: "Draft",
    ISSUED: "Unpaid",
    PARTIALLY_PAID: "Partially paid",
    ON_HOLD: "On hold",
    PAID: "Paid",
  };
  return map[status] || "Issued";
}

export function humanizePaymentChannel(channel: string): string {
  const map: Record<string, string> = {
    PAYTM_UPI: "Paytm UPI",
    GPAY_VIA_PAYTM: "Google Pay (Paytm)",
    CASH: "Cash",
  };
  return map[channel] || "Paytm";
}

export function humanizeCashStatus(status: string): string {
  const map: Record<string, string> = {
    PENDING: "Awaiting collection",
    COLLECTED_BY_RIDER: "With rider",
    HANDED_OVER: "Handed over",
    RECONCILED: "Reconciled",
  };
  return map[status] || "Pending";
}

export function humanizeDisputeAction(action: string): string {
  const map: Record<string, string> = {
    BILL_ONLY_RECEIVED_QUANTITY: "Bill only received quantity",
    SEND_REPLACEMENT: "Send replacement meal",
    REMOVE_DISPUTED_CHARGE: "Waive disputed charge",
    REQUEST_ADDITIONAL_INFO: "Request more details",
    ISSUE_CREDIT: "Issue account credit",
    REJECT_CLAIM: "Decline claim",
  };
  return map[action] || "Review order";
}

const SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function formatScheduleDays(days: number[]): string {
  if (!days || days.length === 0) return "Custom";
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.join(",") === "0,1,2,3,4,5,6") return "Daily";
  if (sorted.join(",") === "0,1,2,3,4") return "Mon–Fri";
  if (sorted.join(",") === "0,1,2,3,4,5") return "Mon–Sat";
  if (sorted.join(",") === "5,6") return "Weekends";
  return sorted.map((d) => SHORT_DAYS[d] || "").filter(Boolean).join(", ");
}

export function getGreetingByHour(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}
