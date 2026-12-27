import { useEffect, useState } from "react";
import type { DomainTermKey, Locale, Messages } from "../i18n/messages";

export function TermTooltip({
  term,
  t,
  className = "",
}: {
  term: DomainTermKey;
  t: Messages;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <span
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label={t.tooltips[term]}
        data-tooltip-term={term}
        className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-800/70 px-1.5 py-0.5 text-[11px] font-medium text-sky-300 underline decoration-sky-400/50 decoration-dotted underline-offset-2 transition hover:border-sky-500/60 hover:text-sky-200 focus:outline-none focus:ring-2 focus:ring-sky-500/60"
      >
        <span>{term}</span>
      </button>
      {open && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 w-60 -translate-x-1/2 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-left text-[11px] leading-snug text-slate-100 shadow-xl"
        >
          {t.tooltips[term]}
        </span>
      )}
    </span>
  );
}

export function StatusBadge({
  value,
  tone = "neutral",
}: {
  value: string;
  tone?: "emerald" | "amber" | "rose" | "sky" | "neutral";
}) {
  const styles: Record<typeof tone, string> = {
    emerald: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300",
    amber: "border-amber-500/30 bg-amber-500/15 text-amber-300",
    rose: "border-rose-500/30 bg-rose-500/15 text-rose-300",
    sky: "border-sky-500/30 bg-sky-500/15 text-sky-300",
    neutral: "border-slate-700 bg-slate-800/80 text-slate-300",
  };
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wide ${styles[tone]}`}
    >
      {value}
    </span>
  );
}

interface SandboxBannerProps {
  expiresAt: string | null;
  ttlMinutes: number | null;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  onReset: () => void;
  resetting: boolean;
  onOpenAudit: () => void;
  auditCount?: number | undefined;
  isPollingVisible: boolean;
  t: Messages;
}

function computeRemainingMinutes(expiresAt: string | null, ttlMinutes: number | null): number | null {
  if (expiresAt) {
    const targetMs = Date.parse(expiresAt);
    if (Number.isFinite(targetMs)) {
      const diffMs = targetMs - Date.now();
      if (diffMs <= 0) {
        return 0;
      }
      return Math.ceil(diffMs / 60_000);
    }
  }
  return ttlMinutes;
}

export function SandboxBanner({
  expiresAt,
  ttlMinutes,
  locale,
  onLocaleChange,
  onReset,
  resetting,
  onOpenAudit,
  auditCount,
  isPollingVisible,
  t,
}: SandboxBannerProps) {
  const [remainingMinutes, setRemainingMinutes] = useState<number | null>(() =>
    computeRemainingMinutes(expiresAt, ttlMinutes),
  );

  useEffect(() => {
    setRemainingMinutes(computeRemainingMinutes(expiresAt, ttlMinutes));
    const timer = window.setInterval(() => {
      setRemainingMinutes(computeRemainingMinutes(expiresAt, ttlMinutes));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [expiresAt, ttlMinutes]);

  const expiryLabel =
    remainingMinutes === null
      ? "—"
      : remainingMinutes <= 0
        ? t.banner.expired
        : `${t.banner.expiresIn} ${remainingMinutes}m`;

  return (
    <header
      data-testid="sandbox-banner"
      className="sticky top-0 z-40 border-b border-amber-500/25 bg-slate-950/95 backdrop-blur supports-[backdrop-filter]:bg-slate-950/85"
    >
      <div className="mx-auto flex max-w-7xl flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span
            className="inline-flex h-2 w-2 shrink-0 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
            aria-hidden="true"
          />
          <span className="font-semibold text-amber-200">
            {t.banner.demoMode} ({expiryLabel})
          </span>
          <span className="hidden text-slate-600 sm:inline" aria-hidden="true">
            ·
          </span>
          <span className="rounded border border-rose-500/35 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-rose-200">
            {t.banner.syntheticNotice}
          </span>
          <span
            className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] md:inline-flex ${
              isPollingVisible
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-slate-700 bg-slate-800/80 text-slate-400"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${isPollingVisible ? "bg-emerald-400" : "bg-slate-500"}`}
            />
            {isPollingVisible ? t.app.pollingActive : t.app.pollingPaused}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={t.banner.languageLabel}
            className="inline-flex overflow-hidden rounded-md border border-slate-700 bg-slate-900"
          >
            <button
              type="button"
              data-testid="lang-en"
              onClick={() => onLocaleChange("en")}
              aria-pressed={locale === "en"}
              className={`px-2 py-1 text-xs font-semibold transition ${
                locale === "en"
                  ? "bg-sky-600 text-white"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              EN
            </button>
            <button
              type="button"
              data-testid="lang-es"
              onClick={() => onLocaleChange("es")}
              aria-pressed={locale === "es"}
              className={`px-2 py-1 text-xs font-semibold transition ${
                locale === "es"
                  ? "bg-sky-600 text-white"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              ES
            </button>
          </div>

          <button
            type="button"
            data-testid="open-audit-drawer"
            onClick={onOpenAudit}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-slate-800"
          >
            <span>{t.banner.auditLog}</span>
            {auditCount !== undefined && auditCount > 0 && (
              <span className="rounded-full bg-sky-500/20 px-1.5 py-0.2 font-mono text-[10px] font-bold text-sky-300 tabular-nums">
                {auditCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="reset-workspace-btn"
            onClick={onReset}
            disabled={resetting}
            className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {resetting ? t.banner.resetting : t.banner.resetWorkspace}
          </button>
        </div>
      </div>
    </header>
  );
}
