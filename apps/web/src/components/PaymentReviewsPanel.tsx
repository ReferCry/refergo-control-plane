import { useState } from "react";
import type { PaymentReviewItem } from "../api/client";
import type { Messages } from "../i18n/messages";
import { StatusBadge, TermTooltip } from "./SandboxBanner";

interface PaymentReviewsPanelProps {
  enabled: boolean;
  items: PaymentReviewItem[];
  loading: boolean;
  t: Messages;
  onUpdate: (
    id: number,
    payload: {
      status: "VERIFIED" | "REJECTED_FRAUD";
      expectedVersion: number;
      rejectionReason?: string | undefined;
    },
  ) => Promise<void>;
}

const ALLOWED_SVG_KEYS = new Set([
  "receipt-yape-1.svg",
  "receipt-yape-2.svg",
  "receipt-plin-1.svg",
  "receipt-plin-2.svg",
]);

export function PaymentReviewsPanel({
  enabled,
  items,
  loading,
  t,
  onUpdate,
}: PaymentReviewsPanelProps) {
  const [reasonsById, setReasonsById] = useState<Record<number, string>>({});
  const [validationErrorById, setValidationErrorById] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);

  if (!enabled) {
    return (
      <section
        data-testid="payment-reviews-disabled"
        className="rounded-xl border border-dashed border-slate-700 bg-slate-900/60 p-6 text-center"
      >
        <h2 className="text-sm font-semibold text-slate-200">{t.payments.disabledTitle}</h2>
        <p className="mx-auto mt-1 max-w-xl text-xs text-slate-400">{t.payments.disabledBody}</p>
      </section>
    );
  }

  const handleVerify = async (item: PaymentReviewItem): Promise<void> => {
    setValidationErrorById((prev) => ({ ...prev, [item.id]: "" }));
    setBusyId(item.id);
    try {
      await onUpdate(item.id, {
        status: "VERIFIED",
        expectedVersion: item.version,
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (item: PaymentReviewItem): Promise<void> => {
    const reason = (reasonsById[item.id] ?? "").trim();
    if (!reason) {
      setValidationErrorById((prev) => ({ ...prev, [item.id]: t.payments.reasonRequired }));
      return;
    }
    setValidationErrorById((prev) => ({ ...prev, [item.id]: "" }));
    setBusyId(item.id);
    try {
      await onUpdate(item.id, {
        status: "REJECTED_FRAUD",
        expectedVersion: item.version,
        rejectionReason: reason,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      data-testid="payment-reviews-panel"
      aria-label={t.payments.title}
      className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-white">{t.payments.title}</h2>
            <TermTooltip term="Yape" t={t} />
            <TermTooltip term="Plin" t={t} />
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{t.payments.subtitle}</p>
        </div>
        <span className="rounded border border-rose-500/35 bg-rose-500/15 px-2 py-1 font-mono text-[10px] font-bold tracking-wider text-rose-200">
          {t.payments.fixtureNotice}
        </span>
      </div>

      {loading && items.length === 0 ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-72 animate-pulse rounded-xl bg-slate-800/60" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
          {t.payments.empty}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {items.map((item) => {
            const isPending = item.status === "PENDING_REVIEW";
            const isBusy = busyId === item.id;
            const svgPath = ALLOWED_SVG_KEYS.has(item.fixtureSvgKey)
              ? `/fixtures/${item.fixtureSvgKey}`
              : "/fixtures/receipt-yape-1.svg";
            const statusTone =
              item.status === "VERIFIED"
                ? "emerald"
                : item.status === "REJECTED_FRAUD"
                  ? "rose"
                  : "amber";

            return (
              <article
                key={item.id}
                data-testid={`payment-review-card-${item.operationCode}`}
                data-status={item.status}
                className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/75 p-4 sm:flex-row"
              >
                <div className="shrink-0 overflow-hidden rounded-lg border border-slate-800 bg-white sm:w-36">
                  <img
                    src={svgPath}
                    alt={`${item.provider.toUpperCase()} synthetic fixture ${item.operationCode}`}
                    className="h-auto w-full object-contain"
                  />
                </div>

                <div className="flex min-w-0 flex-1 flex-col justify-between gap-3">
                  <div className="space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge value={item.provider.toUpperCase()} tone="sky" />
                      <StatusBadge value={item.status} tone={statusTone} />
                    </div>

                    <div className="font-mono text-xl font-bold text-white tabular-nums">
                      S/ {Number(item.amountPen).toFixed(2)}
                    </div>

                    <dl className="space-y-1 font-mono text-[11px] text-slate-400">
                      <div className="flex justify-between gap-2">
                        <dt>{t.payments.operationCodeLabel}</dt>
                        <dd className="font-semibold text-slate-200">{item.operationCode}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>{t.payments.orderLabel}</dt>
                        <dd className="text-slate-200">#{item.orderId}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt>{t.payments.versionLabel}</dt>
                        <dd className="text-slate-200">v{item.version}</dd>
                      </div>
                    </dl>
                  </div>

                  {isPending ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        maxLength={500}
                        placeholder={t.payments.reasonPlaceholder}
                        value={reasonsById[item.id] ?? ""}
                        onChange={(e) =>
                          setReasonsById((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-rose-500 focus:outline-none"
                      />
                      {validationErrorById[item.id] && (
                        <p role="alert" className="text-[11px] text-rose-300">
                          {validationErrorById[item.id]}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerify(item)}
                          className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          {t.payments.verifyButton}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReject(item)}
                          className="rounded-md border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                        >
                          {t.payments.rejectButton}
                        </button>
                      </div>
                    </div>
                  ) : (
                    item.rejectionReason && (
                      <div className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">
                        <span className="font-semibold">{t.payments.rejectionReasonLabel}: </span>
                        {item.rejectionReason}
                      </div>
                    )
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
