import { useState } from "react";
import type { FailedDeliveryItem } from "../api/client";
import { formatTimestamp } from "../api/client";
import type { Locale, Messages } from "../i18n/messages";
import { StatusBadge } from "./SandboxBanner";

interface FailedDeliveriesPanelProps {
  items: FailedDeliveryItem[];
  loading: boolean;
  locale: Locale;
  t: Messages;
  onResolve: (id: number, note?: string) => Promise<void>;
}

export function FailedDeliveriesPanel({
  items,
  loading,
  locale,
  t,
  onResolve,
}: FailedDeliveriesPanelProps) {
  const [notesById, setNotesById] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  const handleResolve = async (id: number): Promise<void> => {
    setBusyId(id);
    try {
      await onResolve(id, notesById[id]);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="failed-deliveries-panel"
      aria-label={t.deliveries.title}
      className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5"
    >
      <h2 className="text-base font-semibold text-white">{t.deliveries.title}</h2>
      <p className="mt-0.5 text-xs text-slate-400">{t.deliveries.subtitle}</p>

      {loading && items.length === 0 ? (
        <div className="mt-4 space-y-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-800/60" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
          {t.deliveries.empty}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {items.map((item) => {
            const isBusy = busyId === item.id;
            return (
              <article
                key={item.id}
                data-testid={`failed-delivery-card-${item.id}`}
                data-resolved={String(item.resolved)}
                className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-400">#{item.id}</span>
                    <StatusBadge
                      value={item.errorCode ?? "UNKNOWN_ERROR"}
                      tone={item.resolved ? "neutral" : "rose"}
                    />
                    {item.channel && <StatusBadge value={item.channel} tone="sky" />}
                    <StatusBadge
                      value={item.resolved ? t.deliveries.resolvedLabel : t.deliveries.unresolvedLabel}
                      tone={item.resolved ? "emerald" : "amber"}
                    />
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    {formatTimestamp(item.createdAt, locale)}
                  </span>
                </div>

                {item.payloadMeta && (
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
                    {item.payloadMeta.workflow && (
                      <span>
                        <span className="text-slate-500">{t.deliveries.workflowLabel}: </span>
                        <span className="text-slate-200">{item.payloadMeta.workflow}</span>
                      </span>
                    )}
                    {item.payloadMeta.nodeName && (
                      <span>
                        <span className="text-slate-500">{t.deliveries.nodeLabel}: </span>
                        <span className="text-slate-200">{item.payloadMeta.nodeName}</span>
                      </span>
                    )}
                    {item.payloadMeta.retryCount !== undefined && (
                      <span>
                        <span className="text-slate-500">{t.deliveries.retriesLabel}: </span>
                        <span className="text-amber-300 tabular-nums">
                          {item.payloadMeta.retryCount}
                        </span>
                      </span>
                    )}
                  </div>
                )}

                {!item.resolved ? (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      maxLength={500}
                      placeholder={t.deliveries.notePlaceholder}
                      value={notesById[item.id] ?? ""}
                      onChange={(e) =>
                        setNotesById((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      data-testid="resolve-delivery-btn"
                      disabled={isBusy}
                      onClick={() => void handleResolve(item.id)}
                      className="shrink-0 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      {t.deliveries.markResolved}
                    </button>
                  </div>
                ) : (
                  item.resolutionNote && (
                    <div className="mt-2.5 rounded border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 text-xs text-emerald-200">
                      {item.resolutionNote}
                    </div>
                  )
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
