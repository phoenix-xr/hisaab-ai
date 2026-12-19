"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  AudioLines,
  BatteryFull,
  Check,
  CheckCheck,
  CreditCard,
  Mic,
  Paperclip,
  Phone,
  ReceiptText,
  Send,
  Signal,
  Square,
  Video,
  Wifi,
} from "lucide-react";
import { api, DEFAULT_MERCHANT_ID, getWsUrl } from "@/lib/api";
import { formatInr, formatTime } from "@/lib/format";
import type { ChatMessage, Conversation, Merchant } from "@/types/api";

interface ParsedPaytmLink {
  url: string;
  ref: string;
  inv: string;
  amountPaise: number;
  channel: string;
}

function parsePaytmLink(content: string): ParsedPaytmLink | null {
  const urlMatch = content.match(/https?:\/\/[^\s]+/);
  if (!urlMatch) return null;
  try {
    const parsed = new URL(urlMatch[0]);
    const ref = parsed.searchParams.get("ref");
    const inv = parsed.searchParams.get("inv");
    const amountRaw = parsed.searchParams.get("amount_paise");
    if (!ref || !inv || !amountRaw) return null;
    const amountPaise = Number(amountRaw);
    if (!Number.isFinite(amountPaise) || amountPaise <= 0) return null;
    return {
      url: urlMatch[0],
      ref,
      inv,
      amountPaise,
      channel: parsed.searchParams.get("channel") || "PAYTM_UPI",
    };
  } catch {
    return null;
  }
}

export default function StandaloneWhatsAppPage() {
  const merchantId = DEFAULT_MERCHANT_ID;
  const [activePhone, setActivePhone] = useState("demo_customer_01");
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [pendingLocalMsg, setPendingLocalMsg] = useState<string | null>(null);
  const [awaitingReply, setAwaitingReply] = useState(false);
  const [recording, setRecording] = useState(false);
  const [payModal, setPayModal] = useState<ParsedPaytmLink | null>(null);
  const [payChannel, setPayChannel] = useState<"PAYTM_UPI" | "GPAY_VIA_PAYTM">("PAYTM_UPI");
  const [paying, setPaying] = useState(false);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const qPhone = new URLSearchParams(window.location.search).get("phone");
      if (qPhone?.trim()) setActivePhone(qPhone.trim());
    }
  }, []);

  const loadConversations = useCallback(async () => {
    try {
      const [m, convs] = await Promise.all([
        api.getMerchant(merchantId),
        api.getConversations(merchantId),
      ]);
      setMerchant(m);
      setConversations(convs);
    } catch {
      // ignore transient poll error
    }
  }, [merchantId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.customer_phone === activePhone) || null,
    [conversations, activePhone]
  );

  const loadMessages = useCallback(async () => {
    if (!activeConv) {
      setMessages([]);
      return;
    }
    try {
      const rows = await api.getMessages(activeConv.id);
      setMessages(rows);
    } catch {
      // ignore transient error
    }
  }, [activeConv]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages, activeConv?.last_message_at]);

  // Real-time WebSocket sync for merchant replies & updates
  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;

    function connect() {
      if (stopped) return;
      try {
        ws = new WebSocket(getWsUrl(merchantId));
        ws.onmessage = () => {
          loadConversations();
        };
        ws.onclose = () => {
          if (!stopped) timer = setTimeout(connect, 10000);
        };
      } catch {
        // ignore
      }
    }

    connect();
    const fallbackPoll = setInterval(() => {
      if (!stopped && (!ws || ws.readyState !== WebSocket.OPEN)) {
        loadConversations();
      }
    }, 5000);
    return () => {
      stopped = true;
      clearInterval(fallbackPoll);
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [merchantId, loadConversations]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, awaitingReply, pendingLocalMsg]);

  async function sendTextMessage(
    text: string,
    opts?: {
      buttonId?: string;
      messageType?: "text" | "audio" | "interactive";
      audioTranscript?: string;
    }
  ) {
    const trimmed = text.trim();
    if (!trimmed && !opts?.buttonId) return;

    setInput("");
    setPendingLocalMsg(trimmed || opts?.buttonId || "");
    setAwaitingReply(true);
    try {
      await api.sendSimulatorMessage({
        merchant_id: merchantId,
        phone: activePhone,
        message: trimmed,
        message_type: opts?.messageType || "text",
        button_id: opts?.buttonId || null,
        audio_transcript: opts?.audioTranscript || null,
      });
      const convs = await api.getConversations(merchantId);
      setConversations(convs);
      const updated = convs.find((c) => c.customer_phone === activePhone);
      if (updated) {
        setMessages(await api.getMessages(updated.id));
      }
    } finally {
      setPendingLocalMsg(null);
      setAwaitingReply(false);
    }
  }

  async function uploadVoiceFile(blob: Blob, filename: string) {
    const form = new FormData();
    form.append("merchant_id", merchantId);
    form.append("phone", activePhone);
    form.append("fallback_transcript", input.trim() || "Friday ko do bhejna");
    form.append("audio", blob, filename);

    setInput("");
    setPendingLocalMsg("[Voice Note]");
    setAwaitingReply(true);
    try {
      await api.sendSimulatorVoice(form);
      const convs = await api.getConversations(merchantId);
      setConversations(convs);
      const updated = convs.find((c) => c.customer_phone === activePhone);
      if (updated) {
        setMessages(await api.getMessages(updated.id));
      }
    } finally {
      setPendingLocalMsg(null);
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
        await uploadVoiceFile(blob, "voice-note.webm");
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      // ignore if permission denied
    }
  }

  async function handleCompletePaytmPayment() {
    if (!payModal) return;
    setPaying(true);
    try {
      await api.simulatePaytmWebhook({
        payment_reference: payModal.ref,
        invoice_number: payModal.inv,
        transaction_id: `TXN_${Date.now().toString().slice(-8)}`,
        amount_paise: payModal.amountPaise,
        status: "SUCCESS",
        payment_channel: payChannel,
      });
      setPayModal(null);
      const convs = await api.getConversations(merchantId);
      setConversations(convs);
      const updated = convs.find((c) => c.customer_phone === activePhone);
      if (updated) {
        setMessages(await api.getMessages(updated.id));
      }
    } finally {
      setPaying(false);
    }
  }

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[#F1F5F9] p-4">
      {/* Smartphone Frame */}
      <div className="relative flex h-[min(780px,calc(100vh-32px))] w-full max-w-[385px] flex-col rounded-[46px] border-[4px] border-[#1E293B] bg-[#0B1324] p-[11px] shadow-[0_24px_60px_rgba(15,23,42,0.22)]">
        <div className="relative flex flex-1 flex-col overflow-hidden rounded-[35px] bg-[#EFEAE2]">
          {/* Phone Status Bar */}
          <div className="relative flex h-8 shrink-0 items-center justify-between bg-[#075E54] px-6 pt-1 text-[11px] font-semibold text-white">
            <span>9:41</span>
            <div className="absolute left-1/2 top-1.5 h-4 w-22 -translate-x-1/2 rounded-full bg-[#090D16]" />
            <div className="flex items-center gap-1.5">
              <Signal className="h-3 w-3" />
              <Wifi className="h-3 w-3" />
              <BatteryFull className="h-3.5 w-3.5" />
            </div>
          </div>

          {/* WhatsApp Header */}
          <div className="flex h-13 shrink-0 items-center justify-between bg-[#075E54] px-4 pb-1.5 text-white">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FDE68A] text-xs font-bold text-[#78350F]">
                AT
              </div>
              <div>
                <div className="text-[14px] font-semibold leading-tight">
                  {merchant?.business_name || "Anita's Tiffins"}
                </div>
                <div className="text-[11px] text-emerald-100">
                  {awaitingReply ? "typing..." : "Business Account"}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3.5 text-white/90">
              <Video className="h-4 w-4" />
              <Phone className="h-3.5 w-3.5" />
            </div>
          </div>

          {/* WhatsApp Chat Thread */}
          <div
            className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3"
            style={{ backgroundImage: "url('/pattern.svg')" }}
          >
            <div className="mx-auto w-fit rounded-md bg-white/90 px-2.5 py-0.5 text-[10.5px] font-medium text-[#64748B] shadow-2xs">
              Today
            </div>

            {messages.map((m) => {
              const isCustomer = m.direction === "INBOUND";
              const buttons = m.metadata_json?.buttons || [];
              const paymentInfo = !isCustomer ? parsePaytmLink(m.content) : null;
              const cleanBody = paymentInfo
                ? m.content
                    .replace(paymentInfo.url, "")
                    .replace(/Pay via Paytm(?:\s+link)?:\s*$/i, "")
                    .trim()
                : m.content;

              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16 }}
                  className={`flex flex-col ${isCustomer ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3 py-2 text-[13px] leading-[1.4] text-[#111827] shadow-2xs ${
                      isCustomer ? "rounded-tr-xs bg-[#D9FDD3]" : "rounded-tl-xs bg-white"
                    }`}
                  >
                    {m.message_type === "audio" && (
                      <div className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#075E54]">
                        <AudioLines className="h-3 w-3" /> Voice note
                      </div>
                    )}

                    <div className="whitespace-pre-wrap">{cleanBody}</div>

                    {paymentInfo && (
                      <div className="mt-2 rounded-lg border border-[#DBEAFE] bg-[#F4F8FF] p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#0B1F3A]">
                            <ReceiptText className="h-3.5 w-3.5 text-[#0066FF]" />
                            {paymentInfo.inv}
                          </span>
                          <span className="text-[12.5px] font-bold text-[#0066FF]">
                            {formatInr(paymentInfo.amountPaise)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPayModal(paymentInfo)}
                          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md bg-[#002970] px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-[#001E54]"
                        >
                          <CreditCard className="h-3 w-3 text-[#00BAF2]" />
                          <span>Pay with Paytm</span>
                        </button>
                      </div>
                    )}

                    <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#516554]">
                      <span>{formatTime(m.created_at)}</span>
                      {isCustomer && <CheckCheck className="h-3 w-3 text-[#53BDEB]" />}
                    </div>
                  </div>

                  {!isCustomer && buttons.length > 0 && (
                    <div className="mt-1.5 flex max-w-[85%] flex-wrap gap-1.5">
                      {buttons.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          disabled={awaitingReply}
                          onClick={() =>
                            sendTextMessage(b.title, {
                              buttonId: b.id,
                              messageType: "interactive",
                            })
                          }
                          className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[12px] font-semibold text-[#075E54] shadow-2xs hover:bg-emerald-50 disabled:opacity-50"
                        >
                          {b.title}
                        </button>
                      ))}
                    </div>
                  )}
                </motion.div>
              );
            })}

            {pendingLocalMsg && (
              <div className="flex flex-col items-end">
                <div className="max-w-[85%] rounded-xl rounded-tr-xs bg-[#D9FDD3] px-3 py-2 text-[13px] text-[#111827] shadow-2xs">
                  <div className="whitespace-pre-wrap">{pendingLocalMsg}</div>
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#516554]">
                    <Check className="h-3 w-3" />
                  </div>
                </div>
              </div>
            )}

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

          {/* WhatsApp Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendTextMessage(input);
            }}
            className="flex shrink-0 items-center gap-1.5 bg-[#F0F2F5] px-2.5 py-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  uploadVoiceFile(file, file.name);
                  e.target.value = "";
                }
              }}
            />

            <div className="flex min-w-0 flex-1 items-center gap-1 rounded-full bg-white px-2.5 py-1 shadow-2xs">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Message"
                disabled={awaitingReply}
                className="h-7 min-w-0 flex-1 bg-transparent px-1 text-[13px] text-[#111827] placeholder-[#64748B] outline-none"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={awaitingReply}
                aria-label="Attach audio"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#64748B] hover:bg-[#F0F2F5]"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={toggleMic}
                disabled={awaitingReply}
                aria-label={recording ? "Stop voice note" : "Record voice note"}
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  recording ? "bg-red-100 text-[#DC2626]" : "text-[#64748B] hover:bg-[#F0F2F5]"
                }`}
              >
                {recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-4 w-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={awaitingReply || !input.trim()}
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#008069] text-white transition-colors hover:bg-[#016B58] disabled:opacity-45"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>

          {/* In-Phone Paytm Payment Sheet */}
          <AnimatePresence>
            {payModal && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 z-20 flex items-end bg-black/45"
                onClick={() => !paying && setPayModal(null)}
              >
                <motion.div
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 40, opacity: 0 }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full rounded-t-2xl bg-white p-4 shadow-xl"
                >
                  <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-3">
                    <div>
                      <div className="text-[11px] font-medium text-[#64748B]">Paytm UPI</div>
                      <div className="text-[15px] font-semibold text-[#111827]">
                        {merchant?.business_name || "Anita's Tiffins"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-[#64748B]">{payModal.inv}</div>
                      <div className="text-[18px] font-bold text-[#0066FF]">
                        {formatInr(payModal.amountPaise)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E5E7EB] p-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="payChannel"
                          checked={payChannel === "PAYTM_UPI"}
                          onChange={() => setPayChannel("PAYTM_UPI")}
                        />
                        <span className="text-[13px] font-medium text-[#111827]">Paytm UPI</span>
                      </div>
                      <span className="text-[11px] font-semibold text-[#00BAF2]">Instant</span>
                    </label>
                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#E5E7EB] p-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="payChannel"
                          checked={payChannel === "GPAY_VIA_PAYTM"}
                          onChange={() => setPayChannel("GPAY_VIA_PAYTM")}
                        />
                        <span className="text-[13px] font-medium text-[#111827]">Google Pay</span>
                      </div>
                      <span className="text-[11px] text-[#64748B]">UPI</span>
                    </label>
                  </div>

                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      disabled={paying}
                      onClick={() => setPayModal(null)}
                      className="h-9 flex-1 rounded-lg border border-[#E5E7EB] text-[13px] font-medium text-[#374151]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={paying}
                      onClick={handleCompletePaytmPayment}
                      className="h-9 flex-1 rounded-lg bg-[#0066FF] text-[13px] font-semibold text-white disabled:opacity-50"
                    >
                      {paying ? "Paying..." : `Pay ${formatInr(payModal.amountPaise)}`}
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
