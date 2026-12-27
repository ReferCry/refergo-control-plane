import { useCallback, useEffect, useState } from "react";
import {
  apiClient,
  formatErrorBanner,
  formatTimestamp,
  type AgenciesQuery,
  type AgencyItem,
  type AgencySyncRunItem,
  type AuditLogItem,
  type BotSessionItem,
  type EscalationItem,
  type FailedDeliveryItem,
  type OrderItem,
  type OverviewResponse,
  type PaymentReviewItem,
  type SandboxSessionResponse,
} from "./api/client";
import { AgenciesExplorer } from "./components/AgenciesExplorer";
import { AuditLogDrawer } from "./components/AuditLogDrawer";
import { EscalationsAndSessionsPanel } from "./components/EscalationsAndSessionsPanel";
import { FailedDeliveriesPanel } from "./components/FailedDeliveriesPanel";
import { OrdersPanel } from "./components/OrdersPanel";
import { OverviewCards } from "./components/OverviewCards";
import { PaymentReviewsPanel } from "./components/PaymentReviewsPanel";
import { QuickstartChecklist } from "./components/QuickstartChecklist";
import { SandboxBanner } from "./components/SandboxBanner";
import { useVisibilityPoll } from "./hooks/useVisibilityPoll";
import { MESSAGES, type Locale } from "./i18n/messages";

type TabId = "overview" | "triage" | "orders" | "deliveries" | "agencies" | "payments";

interface BannerNotice {
  kind: "success" | "error";
  title: string;
  detail?: string | undefined;
  requestId?: string | null | undefined;
  retryAfterSeconds?: number | null | undefined;
}

export function App() {
  const [locale, setLocale] = useState<Locale>("es");
  const t = MESSAGES[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const [session, setSession] = useState<SandboxSessionResponse | null>(null);
  const [bootstrapping, setBootstrapping] = useState<boolean>(true);
  const [bootstrapError, setBootstrapError] = useState<BannerNotice | null>(null);

  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [checklistDismissed, setChecklistDismissed] = useState<boolean>(false);
  const [auditOpen, setAuditOpen] = useState<boolean>(false);
  const [resetting, setResetting] = useState<boolean>(false);
  const [notice, setNotice] = useState<BannerNotice | null>(null);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [orders, setOrders] = useState<{ items: OrderItem[]; total: number }>({
    items: [],
    total: 0,
  });
  const [escalations, setEscalations] = useState<EscalationItem[]>([]);
  const [escalationStatusFilter, setEscalationStatusFilter] = useState<string>("");
  const [escalationCategoryFilter, setEscalationCategoryFilter] = useState<string>("");
  const [sessions, setSessions] = useState<BotSessionItem[]>([]);
  const [deliveries, setDeliveries] = useState<FailedDeliveryItem[]>([]);
  const [agencies, setAgencies] = useState<{ items: AgencyItem[]; total: number }>({
    items: [],
    total: 0,
  });
  const [agencyQuery, setAgencyQuery] = useState<AgenciesQuery>({ limit: 50, offset: 0 });
  const [syncRuns, setSyncRuns] = useState<AgencySyncRunItem[]>([]);
  const [auditLog, setAuditLog] = useState<{ items: AuditLogItem[]; total: number }>({
    items: [],
    total: 0,
  });
  const [paymentReviews, setPaymentReviews] = useState<PaymentReviewItem[]>([]);
  const [dataLoading, setDataLoading] = useState<boolean>(false);
  const [auditLoading, setAuditLoading] = useState<boolean>(false);

  const [completedSteps, setCompletedSteps] = useState({
    triage: false,
    delivery: false,
    agencies: false,
  });

  useEffect(() => {
    apiClient.setSessionListener((nextSession) => {
      setSession(nextSession);
    });
    return () => {
      apiClient.setSessionListener(null);
    };
  }, []);

  const showError = useCallback(
    (err: unknown) => {
      const formatted = formatErrorBanner(err, t, locale);
      setNotice({
        kind: "error",
        title: formatted.title,
        detail: formatted.detail,
        requestId: formatted.requestId,
        retryAfterSeconds: formatted.retryAfterSeconds,
      });
    },
    [t, locale],
  );

  const refreshAuditLog = useCallback(async () => {
    setAuditLoading(true);
    try {
      const data = await apiClient.getAuditLog(100, 0);
      setAuditLog({ items: data.items, total: data.total });
    } catch (err) {
      showError(err);
    } finally {
      setAuditLoading(false);
    }
  }, [showError]);

  const refreshAgenciesOnly = useCallback(
    async (q: AgenciesQuery) => {
      try {
        const res = await apiClient.getAgencies(q);
        setAgencies({ items: res.items, total: res.total });
      } catch (err) {
        showError(err);
      }
    },
    [showError],
  );

  const refreshCore = useCallback(
    async (options?: {
      paymentReviewsEnabled?: boolean;
      escStatus?: string;
      escCategory?: string;
      agQuery?: AgenciesQuery;
    }) => {
      const paymentsEnabled =
        options?.paymentReviewsEnabled ?? Boolean(session?.features.paymentReviews);
      const status = options?.escStatus ?? escalationStatusFilter;
      const category = options?.escCategory ?? escalationCategoryFilter;
      const agQuery = options?.agQuery ?? agencyQuery;

      setDataLoading(true);
      try {
        const [
          overviewRes,
          ordersRes,
          escalationsRes,
          sessionsRes,
          deliveriesRes,
          agenciesRes,
          syncRunsRes,
          auditRes,
          paymentsRes,
        ] = await Promise.all([
          apiClient.getOverview(),
          apiClient.getOrders(50, 0),
          apiClient.getEscalations({
            status:
              status === "OPEN" || status === "HANDLED" || status === "DISMISSED"
                ? status
                : undefined,
            category: category || undefined,
            limit: 50,
            offset: 0,
          }),
          apiClient.getSessions(50, 0),
          apiClient.getFailedDeliveries(50, 0),
          apiClient.getAgencies(agQuery),
          apiClient.getAgencySyncRuns(20, 0),
          apiClient.getAuditLog(100, 0),
          paymentsEnabled ? apiClient.getPaymentReviews(50, 0) : Promise.resolve(null),
        ]);

        setOverview(overviewRes);
        setOrders({ items: ordersRes.items, total: ordersRes.total });
        setEscalations(escalationsRes.items);
        setSessions(sessionsRes.items);
        setDeliveries(deliveriesRes.items);
        setAgencies({ items: agenciesRes.items, total: agenciesRes.total });
        setSyncRuns(syncRunsRes.items);
        setAuditLog({ items: auditRes.items, total: auditRes.total });
        if (paymentsRes) {
          setPaymentReviews(paymentsRes.items);
        } else {
          setPaymentReviews([]);
        }
      } catch (err) {
        showError(err);
      } finally {
        setDataLoading(false);
      }
    },
    [
      session?.features.paymentReviews,
      escalationStatusFilter,
      escalationCategoryFilter,
      agencyQuery,
      showError,
    ],
  );

  const bootstrap = useCallback(async () => {
    setBootstrapping(true);
    setBootstrapError(null);
    try {
      const nextSession = await apiClient.bootstrapSession();
      setSession(nextSession);
      await refreshCore({ paymentReviewsEnabled: nextSession.features.paymentReviews });
    } catch (err) {
      const formatted = formatErrorBanner(err, t, locale);
      setBootstrapError({
        kind: "error",
        title: t.app.bootstrapErrorTitle,
        detail: formatted.detail,
        requestId: formatted.requestId,
        retryAfterSeconds: formatted.retryAfterSeconds,
      });
    } finally {
      setBootstrapping(false);
    }
  }, [locale, refreshCore, t]);

  // Bootstrap exactly once on initial load before starting polled GETs.
  useEffect(() => {
    void bootstrap();
  }, []);

  const pollState = useVisibilityPoll(
    () => refreshCore(),
    {
      enabled: Boolean(session) && !bootstrapping && !bootstrapError,
      intervalMs: 10_000,
    },
  );

  const handleReset = async (): Promise<void> => {
    setResetting(true);
    setNotice(null);
    try {
      await apiClient.resetWorkspace();
      setCompletedSteps({ triage: false, delivery: false, agencies: false });
      setEscalationStatusFilter("");
      setEscalationCategoryFilter("");
      const resetAgencyQuery: AgenciesQuery = { limit: 50, offset: 0 };
      setAgencyQuery(resetAgencyQuery);
      await refreshCore({
        escStatus: "",
        escCategory: "",
        agQuery: resetAgencyQuery,
      });
      setNotice({ kind: "success", title: t.banner.resetSuccess });
    } catch (err) {
      showError(err);
    } finally {
      setResetting(false);
    }
  };

  const handleTriageEscalation = async (
    id: number,
    status: "HANDLED" | "DISMISSED",
    note?: string,
  ): Promise<void> => {
    setNotice(null);
    try {
      await apiClient.triageEscalation(id, { status, resolutionNote: note });
      setCompletedSteps((prev) => ({ ...prev, triage: true }));
      await refreshCore();
      setNotice({ kind: "success", title: t.triage.actionSuccess });
    } catch (err) {
      showError(err);
    }
  };

  const handleTakeoverAction = async (
    sessionKey: string,
    action: "extend_30m" | "release",
  ): Promise<void> => {
    setNotice(null);
    try {
      await apiClient.updateSessionTakeover(sessionKey, action);
      setCompletedSteps((prev) => ({ ...prev, triage: true }));
      await refreshCore();
      setNotice({ kind: "success", title: t.triage.actionSuccess });
    } catch (err) {
      showError(err);
    }
  };

  const handleResolveDelivery = async (id: number, note?: string): Promise<void> => {
    setNotice(null);
    try {
      await apiClient.resolveFailedDelivery(id, note);
      setCompletedSteps((prev) => ({ ...prev, delivery: true }));
      await refreshCore();
      setNotice({ kind: "success", title: t.deliveries.actionSuccess });
    } catch (err) {
      showError(err);
    }
  };

  const handlePaymentUpdate = async (
    id: number,
    payload: {
      status: "VERIFIED" | "REJECTED_FRAUD";
      expectedVersion: number;
      rejectionReason?: string | undefined;
    },
  ): Promise<void> => {
    setNotice(null);
    try {
      await apiClient.updatePaymentReview(id, payload);
      await refreshCore();
      setNotice({ kind: "success", title: t.payments.actionSuccess });
    } catch (err) {
      showError(err);
    }
  };

  const handleAgencyQueryChange = (next: AgenciesQuery): void => {
    setAgencyQuery(next);
    if (next.q || next.missingCoords || next.needsReview || next.lat !== undefined) {
      setCompletedSteps((prev) => ({ ...prev, agencies: true }));
    }
    void refreshAgenciesOnly(next);
  };

  const handleEscalationStatusFilter = (value: string): void => {
    setEscalationStatusFilter(value);
    void refreshCore({ escStatus: value });
  };

  const handleEscalationCategoryFilter = (value: string): void => {
    setEscalationCategoryFilter(value);
    void refreshCore({ escCategory: value });
  };

  const paymentReviewsEnabled = Boolean(session?.features.paymentReviews);

  const tabs: Array<{ id: TabId; label: string; count?: number | undefined }> = [
    { id: "overview", label: t.app.tabs.overview },
    {
      id: "triage",
      label: t.app.tabs.triage,
      count: overview?.openEscalations,
    },
    { id: "orders", label: t.app.tabs.orders, count: overview?.ordersCount },
    {
      id: "deliveries",
      label: t.app.tabs.deliveries,
      count: overview?.unresolvedDeliveries,
    },
    { id: "agencies", label: t.app.tabs.agencies, count: agencies.total },
    ...(paymentReviewsEnabled
      ? [{ id: "payments" as const, label: t.app.tabs.payments, count: paymentReviews.length }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <SandboxBanner
        expiresAt={session?.expiresAt ?? null}
        ttlMinutes={session?.ttlMinutes ?? null}
        locale={locale}
        onLocaleChange={setLocale}
        onReset={() => void handleReset()}
        resetting={resetting}
        onOpenAudit={() => {
          setAuditOpen(true);
          void refreshAuditLog();
        }}
        auditCount={auditLog.total}
        isPollingVisible={pollState.isVisible}
        t={t}
      />

      <main className="mx-auto max-w-7xl space-y-5 px-3 py-5 sm:px-6">
        {/* Title Row */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
              {t.app.title}
            </h1>
            <p className="mt-0.5 text-xs text-slate-400 sm:text-sm">{t.app.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            {pollState.lastPolledAt && (
              <span className="font-mono text-[11px] text-slate-500">
                {t.app.lastSynced}: {formatTimestamp(pollState.lastPolledAt.toISOString(), locale)}
              </span>
            )}
            <button
              type="button"
              onClick={() => void refreshCore()}
              disabled={bootstrapping || !session}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
            >
              {t.app.refresh}
            </button>
          </div>
        </div>

        {/* Toast / Problem Details Banner */}
        {notice && (
          <div
            role={notice.kind === "error" ? "alert" : "status"}
            data-testid={notice.kind === "error" ? "error-banner" : "status-toast"}
            className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              notice.kind === "error"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-100"
                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-100"
            }`}
          >
            <div className="space-y-0.5">
              <div className="font-semibold">{notice.title}</div>
              {notice.detail && <div className="text-slate-200/90">{notice.detail}</div>}
              {(notice.requestId || notice.retryAfterSeconds !== null) && (
                <div className="flex flex-wrap gap-3 pt-1 font-mono text-[11px] text-slate-300">
                  {notice.requestId && (
                    <span>
                      {t.app.requestIdLabel}: {notice.requestId}
                    </span>
                  )}
                  {notice.retryAfterSeconds !== null && notice.retryAfterSeconds !== undefined && (
                    <span>
                      {t.app.retryingIn}: {notice.retryAfterSeconds}s
                    </span>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="rounded border border-slate-600/60 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
            >
              {t.app.dismiss}
            </button>
          </div>
        )}

        {/* Bootstrap loading or error gate */}
        {bootstrapping ? (
          <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
            <div className="text-sm font-medium text-sky-300">{t.app.loadingWorkspace}</div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-800/70" />
              ))}
            </div>
          </div>
        ) : bootstrapError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-100"
          >
            <h2 className="font-semibold">{bootstrapError.title}</h2>
            {bootstrapError.detail && (
              <p className="mt-1 text-xs text-rose-200/90">{bootstrapError.detail}</p>
            )}
            {bootstrapError.requestId && (
              <p className="mt-2 font-mono text-[11px] text-rose-200">
                {t.app.requestIdLabel}: {bootstrapError.requestId}
              </p>
            )}
            <button
              type="button"
              onClick={() => void bootstrap()}
              className="mt-4 rounded-md border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500/30"
            >
              {t.app.retryButton}
            </button>
          </div>
        ) : (
          <>
            {/* Navigation Tabs */}
            <nav
              aria-label={t.app.navLabel}
              className="flex gap-1.5 overflow-x-auto border-b border-slate-800 pb-2"
            >
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`tab-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                        : "border-transparent bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {tab.count !== undefined && (
                      <span
                        className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] tabular-nums ${
                          active ? "bg-sky-500/25 text-sky-100" : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Active Tab Content */}
            {activeTab === "overview" && (
              <div className="space-y-5">
                {!checklistDismissed && (
                  <QuickstartChecklist
                    t={t}
                    completedSteps={completedSteps}
                    onDismiss={() => setChecklistDismissed(true)}
                    onNavigate={(tab) => setActiveTab(tab)}
                  />
                )}
                <OverviewCards
                  data={overview}
                  loading={dataLoading}
                  locale={locale}
                  t={t}
                  onNavigate={(tab) => setActiveTab(tab)}
                />
                <EscalationsAndSessionsPanel
                  escalations={escalations}
                  sessions={sessions}
                  loading={dataLoading}
                  locale={locale}
                  t={t}
                  statusFilter={escalationStatusFilter}
                  categoryFilter={escalationCategoryFilter}
                  onStatusFilterChange={handleEscalationStatusFilter}
                  onCategoryFilterChange={handleEscalationCategoryFilter}
                  onTriageEscalation={handleTriageEscalation}
                  onTakeoverAction={handleTakeoverAction}
                />
              </div>
            )}

            {activeTab === "triage" && (
              <EscalationsAndSessionsPanel
                escalations={escalations}
                sessions={sessions}
                loading={dataLoading}
                locale={locale}
                t={t}
                statusFilter={escalationStatusFilter}
                categoryFilter={escalationCategoryFilter}
                onStatusFilterChange={handleEscalationStatusFilter}
                onCategoryFilterChange={handleEscalationCategoryFilter}
                onTriageEscalation={handleTriageEscalation}
                onTakeoverAction={handleTakeoverAction}
              />
            )}

            {activeTab === "orders" && (
              <OrdersPanel
                items={orders.items}
                total={orders.total}
                loading={dataLoading}
                locale={locale}
                t={t}
              />
            )}

            {activeTab === "deliveries" && (
              <FailedDeliveriesPanel
                items={deliveries}
                loading={dataLoading}
                locale={locale}
                t={t}
                onResolve={handleResolveDelivery}
              />
            )}

            {activeTab === "agencies" && (
              <AgenciesExplorer
                agencies={agencies.items}
                totalAgencies={agencies.total}
                syncRuns={syncRuns}
                loading={dataLoading}
                locale={locale}
                t={t}
                query={agencyQuery}
                onQueryChange={handleAgencyQueryChange}
              />
            )}

            {activeTab === "payments" && (
              <PaymentReviewsPanel
                enabled={paymentReviewsEnabled}
                items={paymentReviews}
                loading={dataLoading}
                t={t}
                onUpdate={handlePaymentUpdate}
              />
            )}
          </>
        )}
      </main>

      <AuditLogDrawer
        open={auditOpen}
        onClose={() => setAuditOpen(false)}
        items={auditLog.items}
        total={auditLog.total}
        loading={auditLoading}
        locale={locale}
        t={t}
        onRefresh={() => void refreshAuditLog()}
      />
    </div>
  );
}
