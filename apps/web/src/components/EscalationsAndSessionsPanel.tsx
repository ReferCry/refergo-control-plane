import { useState } from "react";
import type { BotSessionItem, EscalationItem } from "../api/client";
import { formatTimestamp } from "../api/client";
import type { Locale, Messages } from "../i18n/messages";
import { StatusBadge } from "./SandboxBanner";

interface EscalationsAndSessionsPanelProps {
  escalations: EscalationItem[];
  sessions: BotSessionItem[];
  loading: boolean;
  locale: Locale;
  t: Messages;
  statusFilter: string;
  categoryFilter: string;
  onStatusFilterChange: (value: string) => void;
  onCategoryFilterChange: (value: string) => void;
  onTriageEscalation: (
    id: number,
    status: "HANDLED" | "DISMISSED",
    note?: string,
  ) => Promise<void>;
  onTakeoverAction: (
    sessionKey: string,
    action: "extend_30m" | "release",
  ) => Promise<void>;
}

const CATEGORIES = [
  "CLOSING_READY",
  "MEETING_REQUEST",
  "FRUSTRATION_OR_RISK",
  "HUMAN_REQUESTED",
  "COMPLAINT",
  "PRICE_NEGOTIATION",
  "TECHNICAL_ISSUE",
];

function computeLockMinutesRemaining(iso: string | null): number | null {
  if (!iso) {
    return null;
  }
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return null;
  }
  const delta = Math.round((ms - Date.now()) / 60_000);
  return delta > 0 ? delta : 0;
}

export function EscalationsAndSessionsPanel({
  escalations,
  sessions,
  loading,
  locale,
  t,
  statusFilter,
  categoryFilter,
  onStatusFilterChange,
  onCategoryFilterChange,
  onTriageEscalation,
  onTakeoverAction,
}: EscalationsAndSessionsPanelProps) {
  const [notesById, setNotesById] = useState<Record<number, string>>({});
  const [busyEscalationId, setBusyEscalationId] = useState<number | null>(null);
  const [busySessionKeyId, setBusySessionKeyId] = useState<string | null>(null);

  const handleTriage = async (id: number, status: "HANDLED" | "DISMISSED"): Promise<void> => {
    setBusyEscalationId(id);
    try {
      await onTriageEscalation(id, status, notesById[id]);
    } finally {
      setBusyEscalationId(null);
    }
  };

  const handleTakeover = async (
    stableId: string,
    sessionKey: string,
    action: "extend_30m" | "release",
  ): Promise<void> => {
    setBusySessionKeyId(stableId);
    try {
      await onTakeoverAction(sessionKey, action);
    } finally {
      setBusySessionKeyId(null);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-5">
      {/* Bot Sessions & 30m Human Takeover Locks */}
      <section
        data-testid="sessions-panel"
        aria-label={t.triage.sessionsTitle}
        className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5 xl:col-span-2"
      >
        <h2 className="text-base font-semibold text-white">{t.triage.sessionsTitle}</h2>
        <p className="mt-0.5 text-xs text-slate-400">{t.triage.sessionsSubtitle}</p>

        {loading && sessions.length === 0 ? (
          <div className="mt-4 space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-lg bg-slate-800/60" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
            {t.triage.emptySessions}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {sessions.map((session, index) => {
              // Use a stable non-rotating React key derived from displayPhoneMasked (never rotating AES-256-GCM sessionKey).
              const stableKey = `session-${session.displayPhoneMasked || index}`;
              const minutesLeft = computeLockMinutesRemaining(session.effectiveLockUntil);
              const isLocked = minutesLeft !== null && minutesLeft > 0;
              const isBusy = busySessionKeyId === stableKey;

              const overrideLabel =
                session.overrideKind === "EXTEND"
                  ? t.triage.overrideExtended
                  : session.overrideKind === "RELEASE"
                    ? t.triage.overrideReleased
                    : t.triage.overrideBaseline;

              return (
                <article
                  key={stableKey}
                  data-testid={`session-card-${session.displayPhoneMasked.replace(/\s+/g, "-")}`}
                  data-phone-masked={session.displayPhoneMasked}
                  className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-sm font-semibold text-white">
                        {session.displayPhoneMasked}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        {session.contextData?.step && (
                          <span className="font-mono text-slate-300">
                            {session.contextData.step}
                          </span>
                        )}
                        {session.contextData?.selectedBrand && (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                            {session.contextData.selectedBrand}
                          </span>
                        )}
                      </div>
                    </div>
                    <StatusBadge
                      value={overrideLabel}
                      tone={
                        session.overrideKind === "EXTEND"
                          ? "amber"
                          : session.overrideKind === "RELEASE"
                            ? "sky"
                            : "neutral"
                      }
                    />
                  </div>

                  <div
                    data-testid="session-lock-status"
                    className={`mt-2.5 rounded-md border px-2.5 py-1.5 font-mono text-[11px] ${
                      isLocked
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                        : "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
                    }`}
                  >
                    {isLocked ? (
                      <>
                        <span>{t.triage.lockedUntil}: </span>
                        <span className="font-bold">
                          {formatTimestamp(session.effectiveLockUntil, locale)}
                        </span>
                        <span className="ml-1.5 tabular-nums text-amber-300">
                          (~{minutesLeft}m)
                        </span>
                      </>
                    ) : (
                      <span>{t.triage.unpaused}</span>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="extend-takeover-btn"
                      disabled={isBusy}
                      onClick={() => void handleTakeover(stableKey, session.sessionKey, "extend_30m")}
                      className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {t.triage.extend30m}
                    </button>
                    <button
                      type="button"
                      data-testid="release-takeover-btn"
                      disabled={isBusy}
                      onClick={() => void handleTakeover(stableKey, session.sessionKey, "release")}
                      className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                    >
                      {t.triage.releaseLock}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* AI Escalations Triage Queue */}
      <section
        data-testid="escalations-panel"
        aria-label={t.triage.escalationsTitle}
        className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5 xl:col-span-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">{t.triage.escalationsTitle}</h2>
            <p className="mt-0.5 text-xs text-slate-400">{t.triage.escalationsSubtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={t.triage.filterStatus}
              data-testid="escalation-status-filter"
              value={statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">{t.triage.allStatuses}</option>
              <option value="OPEN">OPEN</option>
              <option value="HANDLED">HANDLED</option>
              <option value="DISMISSED">DISMISSED</option>
            </select>

            <select
              aria-label={t.triage.filterCategory}
              data-testid="escalation-category-filter"
              value={categoryFilter}
              onChange={(e) => onCategoryFilterChange(e.target.value)}
              className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">{t.triage.allCategories}</option>
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading && escalations.length === 0 ? (
          <div className="mt-4 space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-lg bg-slate-800/60" />
            ))}
          </div>
        ) : escalations.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
            {t.triage.emptyEscalations}
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {escalations.map((esc) => {
              const isOpen = esc.status === "OPEN";
              const isBusy = busyEscalationId === esc.id;
              const statusTone =
                esc.status === "OPEN"
                  ? "rose"
                  : esc.status === "HANDLED"
                    ? "emerald"
                    : "neutral";

              return (
                <article
                  key={esc.id}
                  data-testid={`escalation-card-${esc.id}`}
                  data-escalation-status={esc.status}
                  className="rounded-lg border border-slate-800 bg-slate-950/75 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-400">#{esc.id}</span>
                      <StatusBadge value={esc.category} tone="amber" />
                      <StatusBadge value={esc.status} tone={statusTone} />
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">
                      {formatTimestamp(esc.createdAt, locale)}
                    </span>
                  </div>

                  {esc.customerMessage && (
                    <p className="mt-2 rounded border border-slate-800/80 bg-slate-900/70 px-3 py-2 text-xs leading-relaxed text-slate-200">
                      “{esc.customerMessage}”
                    </p>
                  )}

                  {esc.leadProfile && (
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                      <span className="font-semibold text-slate-500">
                        {t.triage.leadProfileLabel}:
                      </span>
                      {esc.leadProfile.brand && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-200">
                          {esc.leadProfile.brand}
                        </span>
                      )}
                      {esc.leadProfile.district && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                          {esc.leadProfile.district}
                        </span>
                      )}
                      {esc.leadProfile.intent && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-sky-300">
                          {esc.leadProfile.intent}
                        </span>
                      )}
                      {esc.leadProfile.packageTier && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-emerald-300">
                          {esc.leadProfile.packageTier}
                        </span>
                      )}
                    </div>
                  )}

                  {isOpen ? (
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        maxLength={500}
                        placeholder={t.triage.notePlaceholder}
                        value={notesById[esc.id] ?? ""}
                        onChange={(e) =>
                          setNotesById((prev) => ({ ...prev, [esc.id]: e.target.value }))
                        }
                        className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                      />
                      <div className="flex shrink-0 gap-2">
                        <button
                          type="button"
                          data-testid="mark-handled-btn"
                          disabled={isBusy}
                          onClick={() => void handleTriage(esc.id, "HANDLED")}
                          className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          {t.triage.markHandled}
                        </button>
                        <button
                          type="button"
                          data-testid="dismiss-escalation-btn"
                          disabled={isBusy}
                          onClick={() => void handleTriage(esc.id, "DISMISSED")}
                          className="rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                        >
                          {t.triage.dismissEscalation}
                        </button>
                      </div>
                    </div>
                  ) : (
                    esc.resolutionNote && (
                      <div className="mt-2.5 rounded border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5 text-xs text-emerald-200">
                        <span className="font-semibold">{t.triage.resolutionNoteLabel}: </span>
                        {esc.resolutionNote}
                      </div>
                    )
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
