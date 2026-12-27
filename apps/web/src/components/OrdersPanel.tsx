import type { OrderItem } from "../api/client";
import { formatTimestamp } from "../api/client";
import type { Locale, Messages } from "../i18n/messages";
import { StatusBadge, TermTooltip } from "./SandboxBanner";

interface OrdersPanelProps {
  items: OrderItem[];
  total: number;
  loading: boolean;
  locale: Locale;
  t: Messages;
}

export function OrdersPanel({ items, total, loading, locale, t }: OrdersPanelProps) {
  return (
    <section
      data-testid="orders-panel"
      aria-label={t.orders.title}
      className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-white">{t.orders.title}</h2>
            <StatusBadge value={t.orders.syntheticBadge} tone="sky" />
          </div>
          <p className="mt-0.5 text-xs text-slate-400">{t.orders.subtitle}</p>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-300 tabular-nums">
          {t.orders.totalCount}: <span className="font-bold text-white">{total}</span>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className="mt-4 space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-800/60" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-4 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
          {t.orders.empty}
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-2.5 pr-3 font-medium">{t.orders.columns.order}</th>
                <th className="py-2.5 pr-3 font-medium">{t.orders.columns.courier}</th>
                <th className="py-2.5 pr-3 font-medium">{t.orders.columns.status}</th>
                <th className="py-2.5 pr-3 font-medium">
                  <span className="inline-flex items-center gap-1">
                    {t.orders.columns.dni}
                    <TermTooltip term="DNI" t={t} />
                  </span>
                </th>
                <th className="py-2.5 pr-3 font-medium">{t.orders.columns.phones}</th>
                <th className="py-2.5 pr-3 text-right font-medium">{t.orders.columns.total}</th>
                <th className="py-2.5 text-right font-medium">{t.orders.columns.created}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((order) => (
                <tr key={order.id} className="transition hover:bg-slate-800/40">
                  <td className="py-3 pr-3 font-mono font-semibold text-white">#{order.id}</td>
                  <td className="py-3 pr-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-slate-100">
                        {order.agencyName ?? "—"}
                      </span>
                      {order.agencyBrand?.toLowerCase() === "shalom" && (
                        <TermTooltip term="Shalom" t={t} />
                      )}
                      {order.agencyBrand?.toLowerCase() === "olva" && (
                        <TermTooltip term="Olva" t={t} />
                      )}
                    </div>
                    {order.externalCode && (
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {order.externalCode}
                      </div>
                    )}
                  </td>
                  <td className="py-3 pr-3">
                    <StatusBadge value={order.status} tone="emerald" />
                  </td>
                  <td className="py-3 pr-3 font-mono text-slate-200 tabular-nums">
                    {order.dni ?? "—"}
                  </td>
                  <td className="py-3 pr-3 font-mono text-[11px] text-slate-300">
                    <div>{order.customerPhoneMasked}</div>
                    <div className="text-slate-500">→ {order.recipientPhoneMasked}</div>
                  </td>
                  <td className="py-3 pr-3 text-right font-mono font-semibold text-emerald-300 tabular-nums">
                    {order.totalPen !== null ? `S/ ${Number(order.totalPen).toFixed(2)}` : "—"}
                  </td>
                  <td className="py-3 text-right font-mono text-[11px] text-slate-400">
                    {formatTimestamp(order.createdAt, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
