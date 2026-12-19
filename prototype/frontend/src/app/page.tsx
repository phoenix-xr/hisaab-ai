"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ApprovalDrawer, ApprovalsPage } from "@/components/ApprovalsPage";
import { DisputeDrawer, DisputesPage } from "@/components/DisputesPage";
import {
  CashReconciliationPage,
  InvoiceDrawer,
  InvoicesPage,
  PaymentsPage,
} from "@/components/FinancePages";
import { OrdersPage } from "@/components/OrdersPage";
import { OverviewPage } from "@/components/OverviewPage";
import { PresentationMode } from "@/components/PresentationMode";
import { type NavId, Sidebar } from "@/components/Sidebar";
import { SubscriberDetailView } from "@/components/SubscriberDetailView";
import { TopBar } from "@/components/TopBar";
import { DashboardSkeleton } from "@/components/ui/Skeleton";
import {
  ActivityLogPage,
  AnalyticsPage,
  ConversationsPage,
  DiagnosticsDrawer,
  PlansPage,
  SettingsProfilePage,
  SubscribersPage,
} from "@/components/WorkspacePages";
import { api, DEFAULT_MERCHANT_ID, getWsUrl } from "@/lib/api";
import type {
  AnalyticsSummary,
  AuditLog,
  CashCollection,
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
  Subscription,
  SubscriptionPlan,
} from "@/types/api";

export default function HisaabMerchantApp() {
  const merchantId = DEFAULT_MERCHANT_ID;
  const [activePage, setActivePage] = useState<NavId>("overview");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [resetting, setResetting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Domain state
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [approvals, setApprovals] = useState<OrderChangeRequest[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [cashCollections, setCashCollections] = useState<CashCollection[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // In-place drawers & subscriber 360 detail view
  const [selectedSubscriberId, setSelectedSubscriberId] = useState<string | null>(null);
  const [planFilterForSubscribers, setPlanFilterForSubscribers] = useState<string | null>(null);
  const [drawerApproval, setDrawerApproval] = useState<OrderChangeRequest | null>(null);
  const [drawerDispute, setDrawerDispute] = useState<Dispute | null>(null);
  const [drawerInvoice, setDrawerInvoice] = useState<Invoice | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadAll = useCallback(async () => {
    try {
      const [h, m, ov, an, pl, custs, subs, apps, disps, invs, pays, ccs, convs, logs] =
        await Promise.all([
          api.health(),
          api.getMerchant(merchantId),
          api.getOverview(merchantId),
          api.getAnalytics(merchantId),
          api.getPlans(merchantId),
          api.getCustomers(merchantId),
          api.getSubscriptions(merchantId),
          api.getApprovals(merchantId),
          api.getDisputes(merchantId),
          api.getInvoices(merchantId),
          api.getPayments(merchantId),
          api.getCashCollections(merchantId),
          api.getConversations(merchantId),
          api.getAuditLogs(merchantId),
        ]);

      const activeDate = selectedDate || ov.friday_date;
      const dels = await api.getDeliveries(merchantId, activeDate);

      setHealth(h);
      setMerchant(m);
      setOverview(ov);
      setAnalytics(an);
      setPlans(pl);
      setCustomers(custs);
      setSubscriptions(subs);
      setApprovals(apps);
      setDeliveries(dels);
      setDisputes(disps);
      setInvoices(invs);
      setPayments(pays);
      setCashCollections(ccs);
      setConversations(convs);
      setAuditLogs(logs);

      if (!selectedDate) {
        setSelectedDate(ov.friday_date);
      }
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to reach the Hisaab AI service. Please verify the backend is running."
      );
    } finally {
      setLoading(false);
    }
  }, [merchantId, selectedDate]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Live WebSocket updates
  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    function connect() {
      if (closed) return;
      ws = new WebSocket(getWsUrl(merchantId));
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) timer = setTimeout(connect, 10000);
      };
      ws.onerror = () => setWsConnected(false);
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.event === "order_change_requested") {
            notify("New customer order request received.");
          } else if (msg.event === "dispute_opened") {
            notify("New delivery dispute opened.");
          } else if (msg.event === "payment_verified") {
            notify("Paytm payment verified.");
          }
          loadAll();
        } catch {
          loadAll();
        }
      };
    }

    connect();
    // Fallback sync when hosted on serverless environments without WebSockets
    const fallbackPoll = setInterval(() => {
      if (!closed && (!ws || ws.readyState !== WebSocket.OPEN)) {
        loadAll();
      }
    }, 6000);
    return () => {
      closed = true;
      clearInterval(fallbackPoll);
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }, [merchantId, loadAll, notify]);

  async function handleResetDemo() {
    setResetting(true);
    try {
      await api.resetDemo();
      await loadAll();
      notify("Demo data reset to clean baseline.");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setResetting(false);
    }
  }

  async function handleConfirmCashHandover(cc: CashCollection) {
    try {
      await api.reconcileCash(cc.id);
      await loadAll();
      notify(`Cash handover confirmed for ${cc.collector_name}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to confirm handover");
    }
  }

  function openSubscriberDetail(customerId: string) {
    setSelectedSubscriberId(customerId);
    setActivePage("subscribers");
  }

  function openPlanSubscribers(planId: string) {
    setSelectedSubscriberId(null);
    setPlanFilterForSubscribers(planId);
    setActivePage("subscribers");
  }

  function selectNavPage(id: NavId) {
    setSelectedSubscriberId(null);
    if (id !== "subscribers") setPlanFilterForSubscribers(null);
    setActivePage(id);
  }

  const pendingApprovalsList = approvals.filter((a) => a.status === "PENDING");
  const openDisputesList = disputes.filter(
    (d) =>
      d.status === "OPEN" ||
      d.status === "AWAITING_RIDER_INFO" ||
      d.status === "AWAITING_CUSTOMER_INFO"
  );
  const activeSubscriber = selectedSubscriberId
    ? customers.find((c) => c.id === selectedSubscriberId) || null
    : null;
  const activeSubRecord = activeSubscriber
    ? subscriptions.find((s) => s.customer_id === activeSubscriber.id)
    : undefined;
  const activeSubPlan = activeSubRecord
    ? plans.find((p) => p.id === activeSubRecord.plan_id)
    : undefined;

  // PRESENTATION / DEMO MODE
  if (presentationMode) {
    return (
      <>
        <PresentationMode
          merchantId={merchantId}
          merchant={merchant}
          overview={overview}
          conversations={conversations}
          approvals={approvals}
          deliveries={deliveries}
          disputes={disputes}
          invoices={invoices}
          plans={plans}
          subscriptions={subscriptions}
          onRefresh={loadAll}
          onResetDemo={handleResetDemo}
          onExit={() => setPresentationMode(false)}
          onNotify={notify}
          resetting={resetting}
        />
        <ToastBanner toast={toast} />
      </>
    );
  }

  // NORMAL COMMERCIAL MERCHANT MODE
  return (
    <div className="flex min-h-screen bg-[#F7F8FA] text-[#111827]">
      <Sidebar
        active={activePage}
        onSelect={selectNavPage}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        merchant={merchant}
        pendingApprovals={pendingApprovalsList.length}
        openDisputes={openDisputesList.length}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activePage={activePage}
          merchant={merchant}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedDate={selectedDate || overview?.friday_date || ""}
          todayDate={overview?.today_date}
          tomorrowDate={overview?.tomorrow_date}
          fridayDate={overview?.friday_date}
          onDateChange={(d) => setSelectedDate(d)}
          pendingApprovals={pendingApprovalsList}
          openDisputes={openDisputesList}
          onNavigate={selectNavPage}
          onEnterPresentation={() => setPresentationMode(true)}
          onResetDemo={handleResetDemo}
          onOpenDiagnostics={() => setDiagnosticsOpen(true)}
          resetting={resetting}
        />

        <main className="mx-auto w-full max-w-[1360px] flex-1 p-6 lg:p-7">
          {errorMsg && (
            <div className="mb-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13.5px] text-[#DC2626]">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={loadAll}
                className="rounded-lg border border-red-200 bg-white px-3 py-1 text-[12.5px] font-medium text-[#111827] hover:bg-red-50"
              >
                Retry
              </button>
            </div>
          )}

          {loading || !overview || !merchant ? (
            <DashboardSkeleton />
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={activePage}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
              >
                {activePage === "overview" && (
                  <OverviewPage
                    merchant={merchant}
                    overview={overview}
                    analytics={analytics}
                    approvals={approvals}
                    disputes={disputes}
                    cashCollections={cashCollections}
                    invoices={invoices}
                    payments={payments}
                    plans={plans}
                    subscriptions={subscriptions}
                    selectedDate={selectedDate || overview.friday_date}
                    onDateChange={setSelectedDate}
                    onReviewApproval={(req) => setDrawerApproval(req)}
                    onReviewDispute={(d) => setDrawerDispute(d)}
                    onReviewInvoice={(inv) => setDrawerInvoice(inv)}
                    onOpenSubscriber={openSubscriberDetail}
                    onConfirmCashHandover={handleConfirmCashHandover}
                    onRefresh={loadAll}
                    onNotify={notify}
                    onGoToOrders={() => selectNavPage("orders")}
                  />
                )}

                {activePage === "orders" && (
                  <OrdersPage
                    merchantId={merchantId}
                    merchant={merchant}
                    overview={overview}
                    subscriptions={subscriptions}
                    plans={plans}
                    selectedDate={selectedDate || overview.friday_date}
                    onDateChange={setSelectedDate}
                    globalSearch={searchQuery}
                    onOpenSubscriber={openSubscriberDetail}
                    onParentRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "subscribers" &&
                  (activeSubscriber ? (
                    <SubscriberDetailView
                      merchantId={merchantId}
                      merchant={merchant}
                      customer={activeSubscriber}
                      subscription={activeSubRecord}
                      plan={activeSubPlan}
                      invoices={invoices}
                      payments={payments}
                      disputes={disputes}
                      approvals={approvals}
                      cashCollections={cashCollections}
                      conversations={conversations}
                      onBack={() => setSelectedSubscriberId(null)}
                      onInspectInvoice={(inv) => setDrawerInvoice(inv)}
                      onInspectDispute={(d) => setDrawerDispute(d)}
                      onRefresh={loadAll}
                      onNotify={notify}
                    />
                  ) : (
                    <SubscribersPage
                      merchantId={merchantId}
                      customers={customers}
                      subscriptions={subscriptions}
                      plans={plans}
                      invoices={invoices}
                      disputes={disputes}
                      globalSearch={searchQuery}
                      initialPlanFilter={planFilterForSubscribers}
                      onClearPlanFilter={() => setPlanFilterForSubscribers(null)}
                      onSelectCustomer={openSubscriberDetail}
                      onRefresh={loadAll}
                      onNotify={notify}
                    />
                  ))}

                {activePage === "plans" && (
                  <PlansPage
                    merchant={merchant}
                    plans={plans}
                    subscriptions={subscriptions}
                    onViewPlanSubscribers={openPlanSubscribers}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "approvals" && (
                  <ApprovalsPage
                    approvals={approvals}
                    customers={customers}
                    subscriptions={subscriptions}
                    plans={plans}
                    selectedApproval={drawerApproval}
                    onSelectApproval={setDrawerApproval}
                    onOpenSubscriber={openSubscriberDetail}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "disputes" && (
                  <DisputesPage
                    disputes={disputes}
                    selectedDispute={drawerDispute}
                    onSelectDispute={setDrawerDispute}
                    onOpenSubscriber={openSubscriberDetail}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "conversations" && (
                  <ConversationsPage
                    merchantId={merchantId}
                    conversations={conversations}
                    onOpenSubscriber={openSubscriberDetail}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "invoices" && (
                  <InvoicesPage
                    merchantId={merchantId}
                    invoices={invoices}
                    customers={customers}
                    selectedInvoice={drawerInvoice}
                    onSelectInvoice={setDrawerInvoice}
                    onOpenSubscriber={openSubscriberDetail}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "payments" && (
                  <PaymentsPage
                    payments={payments}
                    invoices={invoices}
                    onOpenSubscriber={openSubscriberDetail}
                  />
                )}

                {activePage === "cash" && (
                  <CashReconciliationPage
                    merchantId={merchantId}
                    cashCollections={cashCollections}
                    customers={customers}
                    invoices={invoices}
                    onOpenSubscriber={openSubscriberDetail}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}

                {activePage === "analytics" && (
                  <AnalyticsPage
                    analytics={analytics}
                    overview={overview}
                    invoices={invoices}
                    payments={payments}
                    disputes={disputes}
                    cashCollections={cashCollections}
                  />
                )}

                {activePage === "activity" && <ActivityLogPage logs={auditLogs} />}

                {(activePage === "settings" || activePage === "profile") && (
                  <SettingsProfilePage
                    merchant={merchant}
                    onRefresh={loadAll}
                    onNotify={notify}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Global Modals accessible from Overview and Subscriber Detail */}
      {activePage !== "approvals" && (
        <ApprovalDrawer
          approval={drawerApproval}
          customers={customers}
          subscriptions={subscriptions}
          plans={plans}
          onClose={() => setDrawerApproval(null)}
          onRefresh={loadAll}
          onNotify={notify}
        />
      )}
      {activePage !== "disputes" && (
        <DisputeDrawer
          dispute={drawerDispute}
          onClose={() => setDrawerDispute(null)}
          onRefresh={loadAll}
          onNotify={notify}
        />
      )}
      {activePage !== "invoices" && (
        <InvoiceDrawer
          merchantId={merchantId}
          invoice={drawerInvoice}
          customers={customers}
          onClose={() => setDrawerInvoice(null)}
          onRefresh={loadAll}
          onNotify={notify}
        />
      )}

      <DiagnosticsDrawer
        open={diagnosticsOpen}
        onClose={() => setDiagnosticsOpen(false)}
        health={health}
        wsConnected={wsConnected}
        merchantId={merchantId}
      />

      <ToastBanner toast={toast} />
    </div>
  );
}

function ToastBanner({ toast }: { toast: string | null }) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 12 }}
          transition={{ duration: 0.18 }}
          className="fixed bottom-5 right-5 z-50 rounded-xl border border-[#1E293B] bg-[#0B1F3A] px-4 py-2.5 text-[13px] font-medium text-white shadow-lg"
        >
          {toast}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
