import type {
  AnalyticsSummary,
  AuditLog,
  CashCollection,
  ChatMessage,
  Conversation,
  Customer,
  DashboardOverview,
  Delivery,
  Dispute,
  HealthResponse,
  Invoice,
  Merchant,
  OrderChangeRequest,
  PaymentRecord,
  PlanRescheduleResponse,
  SimulatorResponse,
  Subscription,
  SubscriptionPlan,
} from "@/types/api";

export const API_BASE =
  (process.env.NEXT_PUBLIC_API_BASE_URL || "https://prototype-navy-beta.vercel.app").replace(/\/+$/, "");

export const DEFAULT_MERCHANT_ID =
  process.env.NEXT_PUBLIC_MERCHANT_ID || "anita01";

export function formatInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(rupees);
}

export function getWsUrl(merchantId: string): string {
  const base = API_BASE.replace(/^http/, "ws");
  return `${base}/ws/dashboard/${merchantId}`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => apiFetch<HealthResponse>("/health"),
  resetDemo: () => apiFetch<{ message: string }>("/api/v1/demo/reset", { method: "POST" }),
  getMerchant: (merchantId: string) => apiFetch<Merchant>(`/api/v1/merchants/${merchantId}`),
  updateMerchant: (merchantId: string, body: Partial<Merchant>) =>
    apiFetch<Merchant>(`/api/v1/merchants/${merchantId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  getOverview: (merchantId: string) => apiFetch<DashboardOverview>(`/api/v1/merchants/${merchantId}/overview`),
  getAnalytics: (merchantId: string) => apiFetch<AnalyticsSummary>(`/api/v1/merchants/${merchantId}/analytics`),
  getPlans: (merchantId: string) => apiFetch<SubscriptionPlan[]>(`/api/v1/merchants/${merchantId}/plans`),
  createPlan: (merchantId: string, body: Partial<SubscriptionPlan>) =>
    apiFetch<SubscriptionPlan>(`/api/v1/merchants/${merchantId}/plans`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updatePlan: (planId: string, body: Partial<SubscriptionPlan>) =>
    apiFetch<SubscriptionPlan>(`/api/v1/plans/${planId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  reschedulePlan: (
    planId: string,
    body: { from_date: string; to_date: string; reason?: string; notify_customers?: boolean }
  ) =>
    apiFetch<PlanRescheduleResponse>(`/api/v1/plans/${planId}/reschedule`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createCustomer: (
    merchantId: string,
    body: {
      name: string;
      phone: string;
      address: string;
      preferred_payment_mode?: string;
      advance_balance_paise?: number;
    }
  ) =>
    apiFetch<Customer>(`/api/v1/merchants/${merchantId}/customers`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createSubscription: (
    merchantId: string,
    body: { customer_id: string; plan_id: string; default_quantity: number; start_date: string }
  ) =>
    apiFetch<Subscription>(`/api/v1/merchants/${merchantId}/subscriptions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getCustomers: (merchantId: string) => apiFetch<Customer[]>(`/api/v1/merchants/${merchantId}/customers`),
  sendCustomerMessage: (merchantId: string, customerId: string, message: string) =>
    apiFetch<{ ok: boolean; customer_id: string }>(
      `/api/v1/merchants/${merchantId}/customers/${customerId}/message`,
      {
        method: "POST",
        body: JSON.stringify({ message }),
      }
    ),
  getSubscriptions: (merchantId: string) =>
    apiFetch<Subscription[]>(`/api/v1/merchants/${merchantId}/subscriptions`),
  getApprovals: (merchantId: string) => apiFetch<OrderChangeRequest[]>(`/api/v1/merchants/${merchantId}/approvals`),
  decideApproval: (requestId: string, approve: boolean, merchantNote = "") =>
    apiFetch<OrderChangeRequest>(`/api/v1/approvals/${requestId}/decide`, {
      method: "POST",
      body: JSON.stringify({ approve, merchant_note: merchantNote }),
    }),
  getDeliveries: (merchantId: string, targetDate?: string) =>
    apiFetch<Delivery[]>(
      `/api/v1/merchants/${merchantId}/deliveries${targetDate ? `?target_date=${targetDate}` : ""}`
    ),
  getCustomerDeliveries: (merchantId: string, customerId: string) =>
    apiFetch<Delivery[]>(`/api/v1/merchants/${merchantId}/deliveries?customer_id=${customerId}`),
  updateDeliveryStatus: (deliveryId: string, status: string) =>
    apiFetch<Delivery>(`/api/v1/deliveries/${deliveryId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  riderReportDelivery: (deliveryId: string, deliveredQuantity: number, riderName = "Ramesh Rider") =>
    apiFetch<Delivery>(`/api/v1/deliveries/${deliveryId}/rider-report`, {
      method: "POST",
      body: JSON.stringify({
        rider_name: riderName,
        delivered_quantity: deliveredQuantity,
        delivery_pin: "4821",
        location_note: "Tower A Gate, Sector 18, Noida",
      }),
    }),
  getDisputes: (merchantId: string) => apiFetch<Dispute[]>(`/api/v1/merchants/${merchantId}/disputes`),
  requestRiderDetails: (disputeId: string) =>
    apiFetch<Dispute>(`/api/v1/disputes/${disputeId}/request-rider-details`, {
      method: "POST",
      body: JSON.stringify({
        rider_response: "Rider left extra boxes at reception guard desk by mistake.",
        location_note: "Tower A Reception, Sector 18, Noida",
        delivery_pin: "4821",
      }),
    }),
  resolveDispute: (disputeId: string, action: string, resolutionNote = "") =>
    apiFetch<{
      dispute: Dispute;
      payment_link?: { ok: boolean; payment_reference?: string; invoice_number?: string; amount_paise?: number };
    }>(`/api/v1/disputes/${disputeId}/resolve`, {
      method: "POST",
      body: JSON.stringify({ action, resolution_note: resolutionNote }),
    }),
  getInvoices: (merchantId: string) => apiFetch<Invoice[]>(`/api/v1/merchants/${merchantId}/invoices`),
  getInvoice: (invoiceId: string) => apiFetch<Invoice>(`/api/v1/invoices/${invoiceId}`),
  generatePaymentLink: (invoiceId: string, channel = "PAYTM_UPI") =>
    apiFetch<{ ok: boolean; payment_reference: string; invoice_number: string; amount_paise: number; payment_link: string }>(
      `/api/v1/invoices/${invoiceId}/payment-link`,
      {
        method: "POST",
        body: JSON.stringify({ invoice_id: invoiceId, channel }),
      }
    ),
  simulatePaytmWebhook: (body: {
    payment_reference: string;
    invoice_number?: string | null;
    transaction_id: string;
    amount_paise: number;
    status: "SUCCESS" | "FAILED";
    payment_channel: "PAYTM_UPI" | "GPAY_VIA_PAYTM";
  }) =>
    apiFetch<{ ok: boolean; duplicate?: boolean; message?: string; invoice_outstanding_paise?: number }>(
      "/api/v1/payments/paytm/webhook",
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    ),
  getPayments: (merchantId: string) => apiFetch<PaymentRecord[]>(`/api/v1/merchants/${merchantId}/payments`),
  getCashCollections: (merchantId: string) =>
    apiFetch<CashCollection[]>(`/api/v1/merchants/${merchantId}/cash-collections`),
  createCashCollection: (
    merchantId: string,
    body: {
      customer_id: string;
      invoice_id?: string | null;
      expected_amount_paise: number;
      collector_name: string;
      notes?: string;
    }
  ) =>
    apiFetch<CashCollection>(`/api/v1/merchants/${merchantId}/cash-collections`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  recordCashCollected: (collectionId: string, amountPaise: number, collectorName = "Ramesh Rider") =>
    apiFetch<CashCollection>(`/api/v1/cash-collections/${collectionId}/record`, {
      method: "POST",
      body: JSON.stringify({ collected_amount_paise: amountPaise, collector_name: collectorName }),
    }),
  reconcileCash: (collectionId: string) =>
    apiFetch<CashCollection>(`/api/v1/cash-collections/${collectionId}/reconcile`, {
      method: "POST",
      body: JSON.stringify({ merchant_note: "Cash handover verified on merchant dashboard" }),
    }),
  getConversations: (merchantId: string) =>
    apiFetch<Conversation[]>(`/api/v1/merchants/${merchantId}/conversations`),
  getMessages: (conversationId: string) =>
    apiFetch<ChatMessage[]>(`/api/v1/conversations/${conversationId}/messages`),
  getAuditLogs: (merchantId: string) =>
    apiFetch<AuditLog[]>(`/api/v1/merchants/${merchantId}/audit-logs?limit=40`),
  sendSimulatorMessage: (body: {
    merchant_id: string;
    phone: string;
    message: string;
    message_type?: "text" | "audio" | "interactive";
    button_id?: string | null;
    audio_transcript?: string | null;
  }) =>
    apiFetch<SimulatorResponse>("/api/v1/simulator/whatsapp", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  sendSimulatorVoice: (form: FormData) =>
    apiFetch<SimulatorResponse>("/api/v1/simulator/whatsapp/voice", {
      method: "POST",
      body: form,
    }),
};
