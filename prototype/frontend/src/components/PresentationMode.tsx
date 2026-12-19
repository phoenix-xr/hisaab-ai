"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  AudioLines,
  BatteryFull,
  Check,
  CheckCheck,
  CreditCard,
  Mic,
  Phone,
  ReceiptText,
  RotateCcw,
  Send,
  Signal,
  Smartphone,
  Square,
  Truck,
  Video,
  Wifi,
  X,
} from "lucide-react";
import { AnimatedValue } from "@/components/ui/AnimatedNumber";
import { Badge } from "@/components/ui/Badge";
import { api } from "@/lib/api";
import {
  formatInr,
  formatShortDate,
  formatTime,
} from "@/lib/format";
import type {
  ChatMessage,
  Conversation,
  DashboardOverview,
  Delivery,
  Dispute,
  Invoice,
  Merchant,
  OrderChangeRequest,
  Subscription,
  SubscriptionPlan,
} from "@/types/api";

interface PresentationModeProps {
  merchantId: string;
  merchant: Merchant | null;
  overview: DashboardOverview | null;
  conversations: Conversation[];
  approvals: OrderChangeRequest[];
  deliveries: Delivery[];
  disputes: Dispute[];
  invoices: Invoice[];
  plans: SubscriptionPlan[];
  subscriptions: Subscription[];
  onRefresh: () => Promise<void>;
  onResetDemo: () => Promise<void>;
  onExit: () => void;
  onNotify: (msg: string) => void;
  resetting: boolean;
}

const DEMO_PROMPTS = [
  { label: "Friday ko do bhejna", text: "Friday ko do bhejna" },
  { label: "Sirf ek aaya hai", text: "Sirf ek aaya hai" },
  { label: "Is mahine ka bill bhejo", text: "Is mahine ka bill bhejo" },
  { label: "Kal lunch mat bhejna (Voice)", text: "Kal lunch mat bhejna", voice: true },
];

const FLOW_STAGES = [
  "Order",
  "Clarify",
  "Approve",
  "Deliver",
  "Dispute",
  "Correct",
  "Paid",
];

function renderWhatsAppBubbleBody(content: string) {
  const urlMatch = content.match(/https?:\/\/[^\s]+/);
  if (!urlMatch) {
    return <div className="whitespace-pre-wrap">{content}</div>;
  }
  const cleanText = content
    .replace(urlMatch[0], "")
    .replace(/Pay via Paytm(?:\s+link)?:\s*$/i, "")
    .trim();
  const amountMatch = cleanText.match(/₹[\d,]+/);
  return (
    <div className="space-y-2">
      <div className="whitespace-pre-wrap">{cleanText}</div>
      <div className="rounded-lg border border-blue-200 bg-[#F2F7FF] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0B1F3A]">
            <ReceiptText className="h-3.5 w-3.5 text-[#0066FF]" />
            Paytm Statement
          </span>
          {amountMatch && (
            <span className="text-[12.5px] font-semibold text-[#0066FF]">{amountMatch[0]}</span>
          )}
        </div>
        <div className="mt-1.5 border-t border-blue-100 pt-1.5 text-center text-[11.5px] font-semibold">
          <span className="text-[#07347B]">Pay with pay</span>
          <span className="text-[#00BAF2]">tm</span>
        </div>
      </div>
    </div>
  );
}

export function PresentationMode({
  merchantId,
  merchant,
  overview,
  conversations,
  approvals,
  deliveries,
  disputes,
  invoices,
  plans,
  subscriptions,
  onRefresh,
  onResetDemo,
  onExit,
  onNotify,
  resetting,
}: PresentationModeProps) {
  const [phone, setPhone] = useState("demo_customer_01");
  const [input, setInput] = useState("");
  const [awaitingReply, setAwaitingReply] = useState(false);
  const [recording, setRecording] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Include both default demo options AND any real WhatsApp phone conversations
  const phoneOptions = useMemo(() => {
    const map = new Map<string, { phone: string; label: string; isLive: boolean }>();
    map.set("demo_customer_01", {
      phone: "demo_customer_01",
      label: "Riya Sharma (Simulator)",
      isLive: false,
    });
    map.set("+919999888877", {
      phone: "+919999888877",
      label: "New Customer (JOIN ANITA01)",
      isLive: false,
    });
    for (const c of conversations) {
      if (!map.has(c.customer_phone)) {
        map.set(c.customer_phone, {
          phone: c.customer_phone,
          label: `${c.customer_name || c.customer_phone} (Live WhatsApp)`,
          isLive: c.channel === "WHATSAPP",
        });
      }
    }
    return Array.from(map.values());
  }, [conversations]);

  const activeConv = conversations.find((c) => c.customer_phone === phone);
  const isLiveWhatsAppThread = activeConv?.channel === "WHATSAPP";

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!activeConv) {
        setMessages([]);
        return;
      }
      try {
        const rows = await api.getMessages(activeConv.id);
        if (!cancelled) setMessages(rows);
      } catch {
        // ignore
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [activeConv?.id, activeConv?.last_message_at, conversations]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, awaitingReply]);

  async function sendChat(
    text: string,
    opts?: { buttonId?: string; messageType?: "text" | "audio" | "interactive"; audioTranscript?: string }
  ) {
    if (!text.trim() && !opts?.buttonId) return;
    setAwaitingReply(true);
    setInput("");
    try {
      await api.sendSimulatorMessage({
        merchant_id: merchantId,
        phone,
        message: text,
        message_type: opts?.messageType || "text",
        button_id: opts?.buttonId || null,
        audio_transcript: opts?.audioTranscript || null,
      });
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setAwaitingReply(false);
    }
  }

  async function toggleMic() {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      await sendChat("Friday ko do bhejna", {
        messageType: "audio",
        audioTranscript: "Friday ko do bhejna",
      });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const form = new FormData();
        form.append("merchant_id", merchantId);
        form.append("phone", phone);
        form.append("fallback_transcript", input.trim() || "Friday ko do bhejna");
        form.append("audio", blob, "voice-note.webm");
        setAwaitingReply(true);
        try {
          await api.sendSimulatorVoice(form);
          setInput("");
          await onRefresh();
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Voice upload failed");
        } finally {
          setAwaitingReply(false);
        }
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      onNotify("Microphone permission unavailable. Use the voice prompt chip below.");
    }
  }

  const activeCustomerId = activeConv?.customer_id || "cust_001";
  const pendingApprovals = approvals.filter((a) => a.status === "PENDING");
  const openDisputes = disputes.filter(
    (d) =>
      d.status === "OPEN" ||
      d.status === "AWAITING_RIDER_INFO" ||
      d.status === "AWAITING_CUSTOMER_INFO"
  );

  const focusedApproval =
    pendingApprovals.find((a) => a.customer_id === activeCustomerId) || pendingApprovals[0] || null;
  const focusedDispute =
    openDisputes.find((d) => d.customer_id === activeCustomerId) || openDisputes[0] || null;
  const customerDisputes = disputes.filter((d) => d.customer_id === activeCustomerId);

  const fridayDelivery = deliveries.find(
    (d) =>
      d.customer_id === activeCustomerId &&
      (!overview?.friday_date || d.delivery_date === overview.friday_date)
  );
  const dailyInvoice = invoices.find((i) => i.customer_id === activeCustomerId && i.scope === "DAILY");
  const monthlyInvoice = invoices.find((i) => i.customer_id === activeCustomerId && i.scope === "MONTHLY");

  // Single video-style stage headline & state
  const stageMeta = useMemo(() => {
    const prep = overview?.friday_preparation_count ?? 48;
    const ordered = fridayDelivery?.planned_quantity ?? 1;
    const billable = fridayDelivery?.billable_quantity ?? ordered;
    const lastBotMsg = [...messages].reverse().find((m) => m.direction === "OUTBOUND");
    const hasClarifyButtons = Boolean(
      lastBotMsg?.metadata_json?.buttons?.some((b) => b.id === "CLARIFY_EXTRA")
    );

    if (dailyInvoice && dailyInvoice.status === "PAID") {
      return {
        index: 6,
        headline: "One payment closes the order",
        title: "Paid",
        tone: "success" as const,
        balanceDisplay: "₹0",
        callout: `Paytm receipt verified · ${formatInr(dailyInvoice.paid_paise)} received`,
      };
    }
    if (dailyInvoice && customerDisputes.some((d) => d.status === "RESOLVED")) {
      return {
        index: 5,
        headline: "Customer can check every rupee",
        title: "Corrected bill",
        tone: "blue" as const,
        balanceDisplay: formatInr(dailyInvoice.outstanding_paise),
        callout: `${ordered} ordered · ${billable} received · ${Math.max(0, ordered - billable)} excluded`,
      };
    }
    if (focusedDispute || fridayDelivery?.status === "DISPUTED") {
      return {
        index: 4,
        headline: "The merchant fixes the bill",
        title: "Disputed",
        tone: "danger" as const,
        balanceDisplay: "On hold",
        callout: "The original order stays visible after the correction.",
      };
    }
    if (fridayDelivery?.status === "RIDER_REPORTED_DELIVERED") {
      return {
        index: 3,
        headline: "Did all meals arrive?",
        title: "Awaiting confirmation",
        tone: "warning" as const,
        balanceDisplay: "Pending",
        callout: "The rider marked the order delivered.",
      };
    }
    if (ordered >= 3 || fridayDelivery?.status === "ACCEPTED") {
      return {
        index: 2,
        headline: "The kitchen accepts the change",
        title: "Accepted",
        tone: "success" as const,
        balanceDisplay: "Pending",
        callout: `${prep - ordered} other lunches plus ${ordered} makes ${prep}.`,
      };
    }
    if (focusedApproval) {
      return {
        index: 1,
        headline: `Confirm ${focusedApproval.requested_quantity} lunches for ${focusedApproval.customer_name}`,
        title: "Awaiting approval",
        tone: "warning" as const,
        balanceDisplay: "Pending",
        callout: `The prep list stays at ${prep} until the kitchen accepts.`,
      };
    }
    if (hasClarifyButtons) {
      return {
        index: 1,
        headline: 'What does "do" mean?',
        title: "Needs clarification",
        tone: "blue" as const,
        balanceDisplay: "Pending",
        callout: "No change has been applied yet.",
      };
    }
    const ownerFirst = merchant?.owner_name.split(" ")[0] || "Owner";
    return {
      index: 0,
      headline: "Can one message change a bill?",
      title: "Regular order",
      tone: "blue" as const,
      balanceDisplay: "Pending",
      callout: `${ownerFirst} has ${Math.max(0, prep - ordered)} other lunches to prepare.`,
    };
  }, [
    merchant,
    overview,
    fridayDelivery,
    dailyInvoice,
    customerDisputes,
    focusedDispute,
    focusedApproval,
    messages,
  ]);

  async function runAction(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    try {
      await fn();
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  const targetPayableInv = dailyInvoice && dailyInvoice.outstanding_paise > 0
    ? dailyInvoice
    : monthlyInvoice && monthlyInvoice.outstanding_paise > 0 && stageMeta.index >= 5
    ? monthlyInvoice
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-[#F4F8FF] via-[#F7FAFF] to-[#E6F0FF]">
      {/* Presentation Top Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#DCE6F4] bg-white/95 px-6 backdrop-blur-xs">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE6F4] bg-white px-3 py-1.5 text-[13px] font-medium text-[#0B1F3A] hover:border-[#0066FF] hover:text-[#0066FF]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Dashboard</span>
          </button>
          <div className="flex items-center gap-2">
            <img src="/mark.svg" alt="Hisaab AI" className="h-6 w-6" />
            <span className="text-[14px] font-semibold text-[#0B1F3A]">Hisaab AI</span>
            <Badge tone={isLiveWhatsAppThread ? "success" : "blue"} dot>
              {isLiveWhatsAppThread ? "Live Phone Connected" : "WhatsApp Simulation"}
            </Badge>
          </div>
        </div>

        {/* 7-Step Flow Tracker */}
        <div className="hidden items-center gap-1 xl:flex">
          {FLOW_STAGES.map((label, idx) => {
            const done = idx < stageMeta.index;
            const current = idx === stageMeta.index;
            return (
              <div key={label} className="flex items-center gap-1">
                <span
                  className={`rounded-md px-2.5 py-0.5 text-[11.5px] font-semibold ${
                    current
                      ? "bg-[#0066FF] text-white"
                      : done
                      ? "bg-emerald-50 text-[#059669]"
                      : "text-[#64748B]"
                  }`}
                >
                  {label}
                </span>
                {idx < FLOW_STAGES.length - 1 && (
                  <span className="text-[10px] text-[#94A3B8]">→</span>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Select customer WhatsApp thread"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="h-8 rounded-lg border border-[#DCE6F4] bg-white px-2.5 text-[12.5px] font-medium text-[#0B1F3A] outline-none"
          >
            {phoneOptions.map((opt) => (
              <option key={opt.phone} value={opt.phone}>
                {opt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={resetting}
            onClick={onResetDemo}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#DCE6F4] bg-white px-3 text-[12.5px] font-medium text-[#0B1F3A] hover:border-[#0066FF] hover:text-[#0066FF] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#0066FF]" />
            <span>{resetting ? "Resetting..." : "Reset Demo"}</span>
          </button>
        </div>
      </header>

      {/* Main Split Stage */}
      <div className="mx-auto flex w-full max-w-[1260px] flex-1 flex-col justify-center px-6 py-4">
        {/* Stage Headline matching the Video */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-[26px] font-semibold tracking-tight text-[#0B1F3A]">
              {stageMeta.headline}
            </h1>
            <p className="text-[13.5px] text-[#405572]">
              {activeConv?.customer_name || "Riya Sharma"} · Live WhatsApp &amp; Merchant Dashboard Sync
            </p>
          </div>
          <div className="hidden items-center gap-2 text-[12.5px] font-medium text-[#405572] sm:flex">
            <Smartphone className="h-4 w-4 text-[#059669]" />
            <span>Send from simulator or real phone → updates dashboard instantly</span>
          </div>
        </div>

        <div className="grid grid-cols-1 items-start gap-7 lg:grid-cols-12">
          {/* LEFT — Realistic Smartphone (5 cols) */}
          <div className="flex flex-col items-center lg:col-span-5">
            <div className="flex h-[min(570px,calc(100vh-205px))] w-full max-w-[355px] flex-col rounded-[42px] border-[3px] border-[#1E293B] bg-[#0B1324] p-[9px] shadow-[0_24px_55px_rgba(16,92,246,0.16)]">
              <div className="flex flex-1 flex-col overflow-hidden rounded-[33px] bg-[#EFEAE2]">
                {/* Status Bar */}
                <div className="relative flex h-8 shrink-0 items-center justify-between bg-[#075E54] px-5 pt-1 text-[11px] font-semibold text-white">
                  <span>9:41</span>
                  <div className="absolute left-1/2 top-1.5 h-4 w-20 -translate-x-1/2 rounded-full bg-[#090D16]" />
                  <div className="flex items-center gap-1.5">
                    <Signal className="h-3 w-3" />
                    <Wifi className="h-3 w-3" />
                    <BatteryFull className="h-3.5 w-3.5" />
                  </div>
                </div>

                {/* WhatsApp Header */}
                <div className="flex h-12 shrink-0 items-center justify-between bg-[#075E54] px-3.5 pb-1.5 text-white">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FDE68A] text-xs font-bold text-[#78350F]">
                      AT
                    </div>
                    <div>
                      <div className="text-[13.5px] font-semibold leading-tight">
                        {merchant?.business_name || "Anita's Tiffins"}
                      </div>
                      <div className="text-[11px] text-emerald-100">
                        {awaitingReply ? "typing..." : "Business Account"}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 pr-1 text-white/90">
                    <Video className="h-4 w-4" />
                    <Phone className="h-3.5 w-3.5" />
                  </div>
                </div>

                {/* Thread */}
                <div
                  className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3"
                  style={{ backgroundImage: "url('/pattern.svg')" }}
                >
                  <div className="mx-auto w-fit rounded-md bg-white/90 px-2.5 py-0.5 text-[10.5px] font-medium text-[#64748B] shadow-2xs">
                    Today
                  </div>

                  {messages.map((m) => {
                    const isInbound = m.direction === "INBOUND";
                    const buttons = m.metadata_json?.buttons || [];
                    return (
                      <motion.div
                        key={m.id}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className={`flex flex-col ${isInbound ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-xl px-3 py-2 text-[13px] leading-[1.4] text-[#111827] shadow-2xs ${
                            isInbound ? "rounded-tr-xs bg-[#D6FFC9]" : "rounded-tl-xs bg-white"
                          }`}
                        >
                          {m.message_type === "audio" && (
                            <div className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#027558]">
                              <AudioLines className="h-3 w-3" /> Voice note
                            </div>
                          )}
                          {isInbound ? (
                            <div className="whitespace-pre-wrap">{m.content}</div>
                          ) : (
                            renderWhatsAppBubbleBody(m.content)
                          )}
                          <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#516554]">
                            <span>{formatTime(m.created_at)}</span>
                            {isInbound && <CheckCheck className="h-3 w-3 text-[#00BAF2]" />}
                          </div>
                        </div>

                        {!isInbound && buttons.length > 0 && (
                          <div className="mt-1.5 flex max-w-[86%] flex-wrap gap-1.5">
                            {buttons.map((b) => (
                              <button
                                key={b.id}
                                type="button"
                                disabled={awaitingReply}
                                onClick={() =>
                                  sendChat(b.title, { buttonId: b.id, messageType: "interactive" })
                                }
                                className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-[#027558] shadow-2xs transition-colors hover:bg-emerald-50 disabled:opacity-50"
                              >
                                {b.title}
                              </button>
                            ))}
                          </div>
                        )}
                      </motion.div>
                    );
                  })}

                  {awaitingReply && (
                    <div className="flex items-start">
                      <div className="rounded-xl rounded-tl-xs bg-white px-3.5 py-2.5 shadow-2xs">
                        <div className="flex items-center gap-1">
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#64748B] [animation-delay:-0.2s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#64748B] [animation-delay:-0.1s]" />
                          <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#64748B]" />
                        </div>
                      </div>
                    </div>
                  )}
                  <div ref={threadEndRef} />
                </div>

                {/* Composer */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendChat(input);
                  }}
                  className="flex shrink-0 items-center gap-2 bg-[#F0F2F5] px-2.5 py-2"
                >
                  <button
                    type="button"
                    onClick={toggleMic}
                    aria-label={recording ? "Stop voice note" : "Record voice note"}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                      recording ? "bg-red-100 text-[#DC2626]" : "bg-white text-[#075E54]"
                    }`}
                  >
                    {recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
                  </button>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Message in Hinglish / English..."
                    disabled={awaitingReply}
                    className="h-8 min-w-0 flex-1 rounded-full border border-[#DCE6F4] bg-white px-3 text-[13px] text-[#111827] outline-none focus:border-[#027558]"
                  />
                  <button
                    type="submit"
                    disabled={awaitingReply || !input.trim()}
                    aria-label="Send message"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#027558] text-white transition-colors hover:bg-[#015D45] disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            </div>

            {/* Quick Prompt Chips */}
            <div className="mt-2.5 flex max-w-[380px] flex-wrap justify-center gap-1.5">
              {phone === "+919999888877" ? (
                <button
                  type="button"
                  disabled={awaitingReply}
                  onClick={() => sendChat("JOIN ANITA01")}
                  className="rounded-lg border border-[#DCE6F4] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#0066FF] hover:bg-[#EFF6FF]"
                >
                  JOIN ANITA01
                </button>
              ) : (
                DEMO_PROMPTS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={awaitingReply}
                    onClick={() =>
                      p.voice
                        ? sendChat(p.text, { messageType: "audio", audioTranscript: p.text })
                        : sendChat(p.text)
                    }
                    className="rounded-lg border border-[#DCE6F4] bg-white px-2.5 py-1 text-[11.5px] font-medium text-[#405572] transition-colors hover:border-[#0066FF] hover:text-[#0066FF]"
                  >
                    {p.label}
                  </button>
                ))
              )}
            </div>
          </div>

          {/* RIGHT — Clean, Uncluttered Video-Style Merchant Card (7 cols) */}
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-2xl border border-[#D4E3F3] bg-white p-6 shadow-[0_14px_38px_rgba(35,70,118,0.09)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[13.5px] font-medium text-[#64748B]">
                  {merchant?.business_name || "Anita's Tiffins"} /{" "}
                  <span className="font-semibold text-[#0B1F3A]">Merchant view</span>
                </div>
                <span className="text-[13px] font-medium text-[#64748B]">
                  {overview ? formatShortDate(overview.friday_date) : "Friday"}
                </span>
              </div>

              {/* Prominent Video-Style Status Title */}
              <div className="mt-3 flex items-center justify-between gap-3">
                <h2 className="text-[22px] font-semibold tracking-tight text-[#0066FF]">
                  {stageMeta.title}
                </h2>
                <Badge tone={stageMeta.tone} dot>
                  Synced live
                </Badge>
              </div>

              {/* 3 Clean Metric Tiles (Ordered | Prep List | Balance) */}
              <div className="mt-4 grid grid-cols-3 gap-3.5">
                <div className="rounded-xl border border-[#DCE6F4] bg-[#F8FBFF] p-4">
                  <div className="text-[12.5px] font-medium text-[#64748B]">Ordered</div>
                  <div className="mt-1.5 text-[30px] font-semibold leading-none tracking-tight text-[#0B1F3A]">
                    <AnimatedValue value={fridayDelivery?.planned_quantity ?? 1} />
                  </div>
                </div>
                <div className="rounded-xl border border-blue-200 bg-[#EFF6FF] p-4">
                  <div className="text-[12.5px] font-medium text-[#0066FF]">Prep List</div>
                  <div className="mt-1.5 text-[30px] font-semibold leading-none tracking-tight text-[#0066FF]">
                    <AnimatedValue value={overview?.friday_preparation_count ?? 48} />
                  </div>
                </div>
                <div className="rounded-xl border border-[#DCE6F4] bg-[#F8FBFF] p-4">
                  <div className="text-[12.5px] font-medium text-[#64748B]">Balance</div>
                  <div className="mt-1.5 text-[26px] font-semibold leading-none tracking-tight text-[#0B1F3A]">
                    <AnimatedValue value={stageMeta.balanceDisplay} />
                  </div>
                </div>
              </div>

              {/* Dark Navy Callout Bar (exact visual anchor from the video) */}
              <div className="mt-4 rounded-xl bg-[#0A1D40] px-4 py-3 text-[14px] font-medium text-white">
                {stageMeta.callout}
              </div>

              {/* Single Contextual Merchant Action Area */}
              <div className="mt-4">
                {focusedApproval ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3">
                    {(() => {
                      const sub = subscriptions.find((s) => s.id === focusedApproval.subscription_id);
                      const unitPrice =
                        (sub ? plans.find((p) => p.id === sub.plan_id)?.price_paise : undefined) ??
                        fridayDelivery?.unit_price_paise ??
                        plans[0]?.price_paise ??
                        0;
                      return (
                        <div className="text-[13.5px] text-[#0B1F3A]">
                          <strong>{focusedApproval.customer_name}</strong> requested{" "}
                          <strong>{focusedApproval.requested_quantity}</strong> lunches (
                          {formatInr(focusedApproval.original_quantity * unitPrice)} →{" "}
                          {formatInr(focusedApproval.requested_quantity * unitPrice)})
                        </div>
                      );
                    })()}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === focusedApproval.id}
                        onClick={() =>
                          runAction(focusedApproval.id, async () => {
                            await api.decideApproval(focusedApproval.id, false, "Declined by merchant");
                            onNotify("Request declined.");
                          })
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#DCE6F4] bg-white px-3 text-[12.5px] font-semibold text-[#DC2626] hover:bg-red-50"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                      <button
                        type="button"
                        disabled={busyId === focusedApproval.id}
                        onClick={() =>
                          runAction(focusedApproval.id, async () => {
                            await api.decideApproval(focusedApproval.id, true, "Approved by merchant");
                            onNotify("Approved! Prep list updated.");
                          })
                        }
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0066FF] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#0052CC]"
                      >
                        <Check className="h-3.5 w-3.5" /> Accept order
                      </button>
                    </div>
                  </div>
                ) : focusedDispute ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50/60 px-4 py-3">
                    <div className="text-[13.5px] text-[#0B1F3A]">
                      <strong>{focusedDispute.customer_name}</strong> received{" "}
                      <strong>{focusedDispute.customer_claimed_quantity}</strong> of{" "}
                      {focusedDispute.ordered_quantity} ·{" "}
                      <span className="font-semibold text-[#DC2626]">
                        {formatInr(focusedDispute.disputed_amount_paise)} held
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!focusedDispute.rider_response && (
                        <button
                          type="button"
                          disabled={busyId === focusedDispute.id}
                          onClick={() =>
                            runAction(focusedDispute.id, async () => {
                              await api.requestRiderDetails(focusedDispute.id);
                              onNotify("Rider details fetched.");
                            })
                          }
                          className="h-8 rounded-lg border border-[#DCE6F4] bg-white px-3 text-[12.5px] font-semibold text-[#0B1F3A] hover:bg-slate-50"
                        >
                          Rider details
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === focusedDispute.id}
                        onClick={() =>
                          runAction(focusedDispute.id, async () => {
                            await api.resolveDispute(focusedDispute.id, "BILL_ONLY_RECEIVED_QUANTITY");
                            onNotify("Bill corrected & Paytm link sent.");
                          })
                        }
                        className="h-8 rounded-lg bg-[#0066FF] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#0052CC]"
                      >
                        Bill only {focusedDispute.customer_claimed_quantity}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === focusedDispute.id}
                        onClick={() =>
                          runAction(focusedDispute.id, async () => {
                            await api.resolveDispute(focusedDispute.id, "SEND_REPLACEMENT");
                            onNotify("Replacement sent.");
                          })
                        }
                        className="h-8 rounded-lg border border-[#DCE6F4] bg-white px-3 text-[12.5px] font-semibold text-[#0B1F3A] hover:bg-slate-50"
                      >
                        Send replacement
                      </button>
                    </div>
                  </div>
                ) : targetPayableInv ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                    <div className="text-[13.5px] text-[#0B1F3A]">
                      Statement <strong>{targetPayableInv.invoice_number}</strong> ready ·{" "}
                      <strong>{formatInr(targetPayableInv.outstanding_paise)}</strong> due
                    </div>
                    {targetPayableInv.payment_reference ? (
                      <button
                        type="button"
                        disabled={busyId === targetPayableInv.id}
                        onClick={() =>
                          runAction(targetPayableInv.id, async () => {
                            await api.simulatePaytmWebhook({
                              payment_reference: targetPayableInv.payment_reference!,
                              invoice_number: targetPayableInv.invoice_number,
                              transaction_id: `GPAY-DEMO-${Date.now()}`,
                              amount_paise: targetPayableInv.outstanding_paise,
                              status: "SUCCESS",
                              payment_channel: "GPAY_VIA_PAYTM",
                            });
                            onNotify("Paytm payment verified! Balance is ₹0.");
                          })
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#059669] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#047857]"
                      >
                        <CreditCard className="h-3.5 w-3.5" /> Simulate GPay → Paytm Payment
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === targetPayableInv.id}
                        onClick={() =>
                          runAction(targetPayableInv.id, async () => {
                            await api.generatePaymentLink(targetPayableInv.id, "PAYTM_UPI");
                            onNotify("Paytm link generated.");
                          })
                        }
                        className="h-8 rounded-lg bg-[#0066FF] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#0052CC]"
                      >
                        Generate Paytm Link
                      </button>
                    )}
                  </div>
                ) : fridayDelivery &&
                  !["RIDER_REPORTED_DELIVERED", "DISPUTED", "CUSTOMER_CONFIRMED", "RESOLVED"].includes(
                    fridayDelivery.status
                  ) ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DCE6F4] bg-[#F8FBFF] px-4 py-3">
                    <div className="text-[13.5px] text-[#405572]">
                      Kitchen ready to dispatch <strong>{fridayDelivery.planned_quantity}</strong>{" "}
                      {fridayDelivery.planned_quantity === 1 ? "lunch" : "lunches"}
                    </div>
                    <button
                      type="button"
                      disabled={busyId === fridayDelivery.id}
                      onClick={() =>
                        runAction(fridayDelivery.id, async () => {
                          await api.riderReportDelivery(
                            fridayDelivery.id,
                            fridayDelivery.planned_quantity,
                            "Ramesh Rider"
                          );
                          onNotify("Rider reported delivery. Confirmation sent on WhatsApp.");
                        })
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0066FF] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[#0052CC]"
                    >
                      <Truck className="h-3.5 w-3.5" /> Rider marks delivered
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Compact Live Paytm & Subscribers Summary Strip */}
            <div className="grid grid-cols-3 gap-3 rounded-xl border border-[#DCE6F4] bg-white/90 px-5 py-3 text-[13px]">
              <div>
                <span className="text-[#64748B]">Active subscribers</span>
                <div className="font-semibold text-[#0B1F3A]">
                  {overview?.total_active_subscribers ?? 48} customers
                </div>
              </div>
              <div>
                <span className="text-[#64748B]">Paytm digital volume</span>
                <div className="font-semibold text-[#0066FF]">
                  {formatInr(overview?.paytm_collections_paise ?? 0)}
                </div>
              </div>
              <div>
                <span className="text-[#64748B]">Ongoing disputes</span>
                <div className="font-semibold text-[#0B1F3A]">{openDisputes.length} open</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
