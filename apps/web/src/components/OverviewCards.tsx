import type { OverviewResponse } from "../api/client";
import { formatTimestamp } from "../api/client";
import type { Locale, Messages } from "../i18n/messages";
import { StatusBadge } from "./SandboxBanner";

interface OverviewCardsProps {
  data: OverviewResponse | null;
  loading: boolean;
  locale: Locale;
  t: Messages;
  onNavigate?: ((tab: "triage" | "orders" | "deliveries" | "agencies") => void) | undefined;
}

export function OverviewCards({ data, loading, locale, t, onNavigate }: OverviewCardsProps) {
  if (loading && !data) {
    return (
      <section aria-label={t.overview.title} className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-slate-800 bg-slate-900/70"
            />
          ))}
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-slate-900/70" />
          <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-slate-900/70" />
        </div>
      </section>
    );
  }

  const kpis = [
    {
      key: "orders",
      label: t.overview.ordersCount,
      value: data?.ordersCount ?? 0,
      accent: "text-sky-300",
      border: "hover:border-sky-500/40",
      target: "orders" as const,
      testId: "kpi-orders-count",
    },
    {
      key: "takeovers",
      label: t.overview.activeTakeovers,
      value: data?.activeTakeovers ?? 0,
      accent: (data?.activeTakeovers ?? 0) > 0 ? "text-amber-300" : "text-slate-300",
      border: "hover:border-amber-500/40",
      target: "triage" as const,
      testId: "kpi-active-takeovers",
    },
    {
      key: "escalations",
      label: t.overview.openEscalations,
      value: data?.openEscalations ?? 0,
      accent: (data?.openEscalations ?? 0) > 0 ? "text-rose-300" : "text-emerald-300",
      border: "hover:border-rose-500/40",
      target: "triage" as const,
      testId: "kpi-open-escalations",
    },
    {
      key: "deliveries",
      label: t.overview.unresolvedDeliveries,
      value: data?.unresolvedDeliveries ?? 0,
      accent: (data?.unresolvedDeliveries ?? 0) > 0 ? "text-amber-300" : "text-emerald-300",
      border: "hover:border-amber-500/40",
      target: "deliveries" as const,
      testId: "kpi-unresolved-deliveries",
    },
  ];

  const latestSync = data?.latestSyncRun ?? null;
  const syncTone =
    latestSync?.status === "success"
      ? "emerald"
      : latestSync?.status === "aborted_circuit_breaker"
        ? "rose"
        : "amber";

  return (
    <section aria-label={t.overview.title} className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((kpi) => (
          <button
            key={kpi.key}
            type="button"
            onClick={() => onNavigate?.(kpi.target)}
            className={`rounded-xl border border-slate-800 bg-slate-900/85 p-4 text-left transition ${kpi.border}`}
          >
            <div className="text-xs font-medium text-slate-400">{kpi.label}</div>
            <div
              data-testid={kpi.testId}
              className={`mt-2 font-mono text-2xl font-bold tabular-nums sm:text-3xl ${kpi.accent}`}
            >
              {kpi.value}
            </div>
          </button>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">{t.overview.rateLimitsTitle}</h3>
            <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300">
              {t.overview.bucketDateLabel}: {data?.rateLimits.bucketDate ?? "—"}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <MetricPill label={t.overview.aiTurns} value={data?.rateLimits.metrics.aiTurns ?? 0} />
            <MetricPill
              label={t.overview.audioTurns}
              value={data?.rateLimits.metrics.audioTurns ?? 0}
            />
            <MetricPill
              label={t.overview.realDniLookups}
              value={data?.rateLimits.metrics.realDniLookups ?? 0}
            />
            <MetricPill
              label={t.overview.waOutboundMsgs}
              value={data?.rateLimits.metrics.waOutboundMsgs ?? 0}
              highlight
            />
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/85 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">{t.overview.latestSyncTitle}</h3>
            {latestSync && <StatusBadge value={latestSync.status} tone={syncTone} />}
          </div>
          {!latestSync ? (
            <p className="mt-3 text-xs text-slate-400">{t.overview.noSyncRun}</p>
          ) : (
            <div className="mt-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-4 text-slate-300">
                <span>
                  <span className="text-slate-500">#{latestSync.id}</span> ·{" "}
                  <span className="font-mono">{formatTimestamp(latestSync.startedAt, locale)}</span>
                </span>
                <span className="font-mono text-emerald-300 tabular-nums">
                  {t.overview.syncAdded}: {latestSync.addedCount}
                </span>
                <span className="font-mono text-sky-300 tabular-nums">
                  {t.overview.syncUpdated}: {latestSync.updatedCount}
                </span>
              </div>
              {latestSync.abortedReason && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-200">
                  <span className="font-semibold">{t.overview.syncAbortedReason}: </span>
                  {latestSync.abortedReason}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function MetricPill({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border px-2.5 py-2 ${
        highlight
          ? "border-sky-500/30 bg-sky-500/10"
          : "border-slate-800 bg-slate-950/70"
      }`}
    >
      <div className="truncate text-[11px] text-slate-400">{label}</div>
      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-white">{value}</div>
    </div>
  );
}
