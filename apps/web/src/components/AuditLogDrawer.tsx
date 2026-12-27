import { useEffect } from "react";
import type { AuditLogItem } from "../api/client";
import { formatTimestamp } from "../api/client";
import type { Locale, Messages } from "../i18n/messages";
import { StatusBadge } from "./SandboxBanner";

interface AuditLogDrawerProps {
  open: boolean;
  onClose: () => void;
  items: AuditLogItem[];
  total: number;
  loading: boolean;
  locale: Locale;
  t: Messages;
  onRefresh: () => void;
}

export function AuditLogDrawer({
  open,
  onClose,
  items,
  total,
  loading,
  locale,
  t,
  onRefresh,
}: AuditLogDrawerProps) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/70 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={t.audit.title}
      data-testid="audit-log-drawer"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 p-4 sm:p-5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-white">{t.audit.title}</h2>
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300 tabular-nums">
                {t.audit.countLabel}: {total}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">{t.audit.subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              {t.app.refresh}
            </button>
            <button
              type="button"
              data-testid="close-audit-drawer"
              onClick={onClose}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              {t.audit.close}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {loading && items.length === 0 ? (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-28 animate-pulse rounded-lg bg-slate-900" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
              {t.audit.empty}
            </div>
          ) : (
            <ol className="space-y-3">
              {items.map((entry) => (
                <li
                  key={entry.id}
                  data-testid={`audit-entry-${entry.action}`}
                  className="rounded-lg border border-slate-800 bg-slate-900/90 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <StatusBadge
                      value={entry.action}
                      tone={
                        entry.action.includes("REJECTED")
                          ? "rose"
                          : entry.action.includes("RELEASED")
                            ? "amber"
                            : "emerald"
                      }
                    />
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatTimestamp(entry.createdAt, locale)}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-300">
                    <span>
                      <span className="text-slate-500">{t.audit.entity}: </span>
                      {entry.entityType}#{entry.entityId}
                    </span>
                    <span className="break-all">
                      <span className="text-slate-500">{t.audit.requestId}: </span>
                      {entry.requestId}
                    </span>
                  </div>

                  <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                    <div className="rounded border border-slate-800 bg-slate-950 p-2">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        {t.audit.beforeState}
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px] text-slate-300">
                        {entry.beforeState ? JSON.stringify(entry.beforeState, null, 2) : "null"}
                      </pre>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-950 p-2">
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        {t.audit.afterState}
                      </div>
                      <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px] text-emerald-200">
                        {entry.afterState ? JSON.stringify(entry.afterState, null, 2) : "null"}
                      </pre>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
