export interface HealthResponse {
  status: string;
  app_name: string;
  ai_mode: "gemini" | "deterministic_fallback";
  llm_model: string;
  whatsapp_live_enabled: boolean;
  payment_provider: string;
  timezone: string;
  current_time_ist: string;
}

export interface Merchant {
  id: string;
  join_code: string;
  business_name: string;
  owner_name: string;
  category: string;
  phone: string;
  service_area: string;
  business_hours: string;
  payment_preferences: Record<string, unknown>;
  is_active: boolean;
  invite_message: string;
  whatsapp_invite_link: string;
}

export interface DashboardOverview {
  merchant_id: string;
  business_name: string;
  total_active_subscribers: number;
  today_date: string;
  today_preparation_count: number;
  tomorrow_date: string;
  tomorrow_preparation_count: number;
  friday_date: string;
  friday_preparation_count: number;
  today_revenue_paise: number;
  monthly_billed_paise: number;
  total_collected_paise: number;
  outstanding_amount_paise: number;
  cash_collections_paise: number;
  paytm_collections_paise: number;
  pending_cash_handovers_paise: number;
  pending_disputes: number;
  pending_approval_requests: number;
}

export interface AnalyticsSummary {
  merchant_id: string;
  paytm_collections_paise: number;
  cash_collections_paise: number;
  total_collected_paise: number;
  paytm_mix_percent: number;
  cash_mix_percent: number;
  monthly_billed_paise: number;
  outstanding_amount_paise: number;
  saas_plan_inr_per_month: number;
}

export interface SubscriptionPlan {
  id: string;
  merchant_id: string;
  name: string;
  meal_slot: string;
  price_paise: number;
  delivery_days: number[];
  delivery_time: string;
  modification_cutoff_time: string;
  billing_cycle: string;
  billing_type: string;
  payment_modes: string[];
  is_active: boolean;
}

export interface Subscription {
  id: string;
  merchant_id: string;
  customer_id: string;
  plan_id: string;
  default_quantity: number;
  start_date: string;
  status: string;
  paused_from: string | null;
  paused_until: string | null;
}

export interface Customer {
  id: string;
  merchant_id: string;
  name: string;
  phone: string;
  address: string;
  preferred_payment_mode: string;
  advance_balance_paise: number;
  is_onboarded: boolean;
}

export interface Delivery {
  id: string;
  merchant_id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  subscription_id: string;
  delivery_date: string;
  meal_slot: string;
  planned_quantity: number;
  unit_price_paise: number;
  rider_reported_quantity: number | null;
  customer_confirmed_quantity: number | null;
  billable_quantity: number;
  status: string;
  rescheduled_to_date?: string | null;
  rescheduled_from_date?: string | null;
  rider_name: string | null;
  notes: string | null;
}

export interface PlanRescheduleResponse {
  ok: boolean;
  plan_id: string;
  plan_name: string;
  from_date: string;
  to_date: string;
  shifted_count: number;
  notified_customers: number;
  message: string;
}

export interface OrderChangeRequest {
  id: string;
  merchant_id: string;
  customer_id: string;
  customer_name: string;
  subscription_id: string;
  delivery_id: string | null;
  request_type: string;
  target_date: string;
  end_date: string | null;
  original_quantity: number;
  requested_quantity: number;
  reason: string;
  status: string;
  merchant_note: string | null;
  created_at: string;
}

export interface DisputeEvidence {
  id: string;
  evidence_type: string;
  source: string;
  payload: Record<string, unknown>;
  is_sample: boolean;
  created_at: string;
}

export interface Dispute {
  id: string;
  merchant_id: string;
  customer_id: string;
  customer_name: string;
  delivery_id: string;
  order_date?: string | null;
  invoice_id: string | null;
  ordered_quantity: number;
  rider_claimed_quantity: number;
  customer_claimed_quantity: number;
  disputed_amount_paise: number;
  customer_complaint: string;
  rider_response: string | null;
  ai_summary: string;
  ai_suggested_action: string;
  status: string;
  resolution_action: string | null;
  resolution_note: string | null;
  resolved_billable_quantity: number | null;
  evidence: DisputeEvidence[];
  created_at: string;
}

export interface InvoiceItem {
  id: string;
  delivery_id: string | null;
  item_type: string;
  description: string;
  quantity: number;
  unit_price_paise: number;
  amount_paise: number;
  is_on_hold: boolean;
}

export interface Invoice {
  id: string;
  invoice_number: string;
  merchant_id: string;
  customer_id: string;
  customer_name: string;
  billing_period: string;
  scope: string;
  subtotal_paise: number;
  credit_paise: number;
  advance_applied_paise: number;
  disputed_hold_paise: number;
  total_payable_paise: number;
  paid_paise: number;
  outstanding_paise: number;
  status: string;
  payment_reference: string | null;
  payment_link: string | null;
  items: InvoiceItem[];
  updated_at: string;
}

export interface PaymentRecord {
  id: string;
  customer_id: string;
  customer_name: string;
  invoice_id: string;
  payment_reference: string;
  provider_transaction_id: string | null;
  payment_channel: string;
  mode: string;
  amount_paise: number;
  status: string;
  is_digital_paytm_volume: boolean;
  created_at: string;
  verified_at: string | null;
}

export interface CashCollection {
  id: string;
  customer_id: string;
  customer_name: string;
  invoice_id: string | null;
  collector_name: string;
  expected_amount_paise: number;
  collected_amount_paise: number;
  status: string;
  notes: string | null;
  created_at: string;
}

export interface Conversation {
  id: string;
  merchant_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_phone: string;
  channel: string;
  last_message_at: string;
}

export interface ChatMessage {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  channel: string;
  message_type: string;
  content: string;
  metadata_json: {
    buttons?: { id: string; title: string }[];
    intent?: string;
    tool_executed?: string;
    voice_transcript_source?: string;
  };
  created_at: string;
}

export interface AuditLog {
  id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

export interface SimulatorResponse {
  ok: boolean;
  merchant_id: string;
  customer_id: string | null;
  customer_phone: string;
  ai_mode: string;
  intent: string;
  reply_text: string;
  reply_buttons: { id: string; title: string }[];
  tool_executed: string | null;
  needs_clarification: boolean;
  awaiting_confirmation: boolean;
}
