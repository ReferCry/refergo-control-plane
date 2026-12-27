import { useState } from "react";
import type { AgenciesQuery, AgencyItem, AgencySyncRunItem } from "../api/client";
import { formatTimestamp } from "../api/client";
import type { Locale, Messages } from "../i18n/messages";
import { StatusBadge, TermTooltip } from "./SandboxBanner";

interface AgenciesExplorerProps {
  agencies: AgencyItem[];
  totalAgencies: number;
  syncRuns: AgencySyncRunItem[];
  loading: boolean;
  locale: Locale;
  t: Messages;
  query: AgenciesQuery;
  onQueryChange: (next: AgenciesQuery) => void;
}

export function AgenciesExplorer({
  agencies,
  totalAgencies,
  syncRuns,
  loading,
  locale,
  t,
  query,
  onQueryChange,
}: AgenciesExplorerProps) {
  const [latDraft, setLatDraft] = useState<string>(query.lat !== undefined ? String(query.lat) : "");
  const [lngDraft, setLngDraft] = useState<string>(query.lng !== undefined ? String(query.lng) : "");
  const [coordError, setCoordError] = useState<string | null>(null);

  const pageLimit = query.limit ?? 50;
  const pageOffset = query.offset ?? 0;
  const rangeStart = totalAgencies === 0 ? 0 : pageOffset + 1;
  const rangeEnd = Math.min(pageOffset + agencies.length, totalAgencies);
  const hasPrev = pageOffset > 0;
  const hasNext = pageOffset + pageLimit < totalAgencies;

  const applyCoordinates = (rawLat: string, rawLng: string): void => {
    const trimmedLat = rawLat.trim();
    const trimmedLng = rawLng.trim();
    if (!trimmedLat && !trimmedLng) {
      setCoordError(null);
      onQueryChange({ ...query, lat: undefined, lng: undefined, offset: 0 });
      return;
    }
    const lat = Number(trimmedLat);
    const lng = Number(trimmedLng);
    if (
      !trimmedLat ||
      !trimmedLng ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      setCoordError(t.agencies.invalidCoordsError);
      return;
    }
    setCoordError(null);
    onQueryChange({ ...query, lat, lng, offset: 0 });
  };

  const handlePreset = (lat: number, lng: number): void => {
    setLatDraft(String(lat));
    setLngDraft(String(lng));
    setCoordError(null);
    onQueryChange({ ...query, lat, lng, offset: 0 });
  };

  const handleClearCoords = (): void => {
    setLatDraft("");
    setLngDraft("");
    setCoordError(null);
    onQueryChange({ ...query, lat: undefined, lng: undefined, offset: 0 });
  };

  return (
    <div className="space-y-4">
      <section
        data-testid="agencies-explorer"
        aria-label={t.agencies.title}
        className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-white">{t.agencies.title}</h2>
              <TermTooltip term="Shalom" t={t} />
              <TermTooltip term="Olva" t={t} />
            </div>
            <p className="mt-0.5 text-xs text-slate-400">{t.agencies.subtitle}</p>
          </div>
          <div
            data-testid="agencies-total-count"
            className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-300 tabular-nums"
          >
            {t.agencies.totalMatches}:{" "}
            <span className="font-bold text-white">{totalAgencies}</span>
          </div>
        </div>

        {/* Filters */}
        <div className="mt-4 space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="search"
              data-testid="agency-search-input"
              placeholder={t.agencies.searchPlaceholder}
              value={query.q ?? ""}
              onChange={(e) =>
                onQueryChange({ ...query, q: e.target.value || undefined, offset: 0 })
              }
              className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <select
              aria-label={t.agencies.brandLabel}
              data-testid="agency-brand-filter"
              value={query.brand ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                onQueryChange({
                  ...query,
                  brand: v === "shalom" || v === "olva" ? v : undefined,
                  offset: 0,
                });
              }}
              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            >
              <option value="">{t.agencies.allBrands}</option>
              <option value="shalom">Shalom</option>
              <option value="olva">Olva</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="agency-missing-coords-toggle"
                checked={Boolean(query.missingCoords)}
                onChange={(e) =>
                  onQueryChange({
                    ...query,
                    missingCoords: e.target.checked || undefined,
                    offset: 0,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-500"
              />
              <span>{t.agencies.missingCoords}</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="agency-needs-review-toggle"
                checked={Boolean(query.needsReview)}
                onChange={(e) =>
                  onQueryChange({
                    ...query,
                    needsReview: e.target.checked || undefined,
                    offset: 0,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-500"
              />
              <span>{t.agencies.needsReview}</span>
            </label>

            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                data-testid="agency-include-inactive-toggle"
                checked={Boolean(query.includeInactive)}
                onChange={(e) =>
                  onQueryChange({
                    ...query,
                    includeInactive: e.target.checked || undefined,
                    offset: 0,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-slate-400 focus:ring-sky-500"
              />
              <span>{t.agencies.includeInactive}</span>
            </label>
          </div>

          <div className="flex flex-col gap-2 border-t border-slate-800/80 pt-3 lg:flex-row lg:items-center">
            <span className="text-[11px] font-medium text-slate-400">
              {t.agencies.rankFromLabel}:
            </span>
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <input
                type="number"
                step="any"
                placeholder={t.agencies.coordPlaceholderLat}
                value={latDraft}
                onChange={(e) => setLatDraft(e.target.value)}
                className="w-36 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <input
                type="number"
                step="any"
                placeholder={t.agencies.coordPlaceholderLng}
                value={lngDraft}
                onChange={(e) => setLngDraft(e.target.value)}
                className="w-36 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                data-testid="apply-coords-btn"
                onClick={() => applyCoordinates(latDraft, lngDraft)}
                className="rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/25"
              >
                {t.agencies.applyCoords}
              </button>
              <button
                type="button"
                onClick={handleClearCoords}
                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t.agencies.clearCoords}
              </button>
              <button
                type="button"
                data-testid="preset-lima-btn"
                onClick={() => handlePreset(-12.0464, -77.0428)}
                className="rounded-md border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                {t.agencies.useLimaPreset}
              </button>
              <button
                type="button"
                data-testid="preset-trujillo-btn"
                onClick={() => handlePreset(-8.1116, -79.0287)}
                className="rounded-md border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                {t.agencies.useTrujilloPreset}
              </button>
            </div>
          </div>

          {coordError && (
            <p role="alert" className="text-xs text-rose-300">
              {coordError}
            </p>
          )}
        </div>

        {/* Agencies Results */}
        {loading && agencies.length === 0 ? (
          <div className="mt-4 space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-800/60" />
            ))}
          </div>
        ) : agencies.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
            {t.agencies.empty}
          </div>
        ) : (
          <div className="mt-4 grid gap-2.5 md:grid-cols-2">
            {agencies.map((agency) => {
              const missingGps = agency.lat === null || agency.lng === null;
              return (
                <article
                  key={agency.id}
                  data-testid={`agency-card-${agency.externalCode ?? agency.id}`}
                  className="rounded-lg border border-slate-800 bg-slate-950/75 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white">{agency.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {agency.brand.toUpperCase()} · {agency.externalCode ?? `#${agency.id}`}
                      </div>
                    </div>
                    <div className="font-mono text-xs font-bold tabular-nums">
                      {agency.distanceKm !== null ? (
                        <span className="text-sky-300">
                          {agency.distanceKm.toFixed(2)} {t.agencies.distanceLabel}
                        </span>
                      ) : (
                        <span className="text-slate-500">{t.agencies.noCoordsDistance}</span>
                      )}
                    </div>
                  </div>

                  <p className="mt-1.5 text-[11px] text-slate-300">
                    {[agency.district, agency.province, agency.department]
                      .filter(Boolean)
                      .join(", ")}
                    {agency.address ? ` — ${agency.address}` : ""}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <StatusBadge
                      value={agency.active ? t.agencies.activeBadge : t.agencies.inactiveBadge}
                      tone={agency.active ? "emerald" : "neutral"}
                    />
                    {missingGps && (
                      <StatusBadge value={t.agencies.missingCoordsBadge} tone="amber" />
                    )}
                    {agency.needsReview && (
                      <StatusBadge value={t.agencies.needsReviewBadge} tone="rose" />
                    )}
                    {!missingGps && (
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {agency.lat?.toFixed(4)}, {agency.lng?.toFixed(4)}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {totalAgencies > pageLimit && (
          <div
            data-testid="agencies-pagination"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400"
          >
            <span className="font-mono tabular-nums">
              {t.agencies.showingRange} {rangeStart}–{rangeEnd} {t.agencies.ofTotal}{" "}
              {totalAgencies}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="agencies-prev-page"
                disabled={!hasPrev || loading}
                onClick={() =>
                  onQueryChange({ ...query, offset: Math.max(0, pageOffset - pageLimit) })
                }
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t.agencies.previousPage}
              </button>
              <button
                type="button"
                data-testid="agencies-next-page"
                disabled={!hasNext || loading}
                onClick={() => onQueryChange({ ...query, offset: pageOffset + pageLimit })}
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t.agencies.nextPage}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Agency Sync Runs (owned by AgenciesExplorer) */}
      <section
        data-testid="agency-sync-runs-panel"
        aria-label={t.agencies.syncRunsTitle}
        className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 sm:p-5"
      >
        <h3 className="text-base font-semibold text-white">{t.agencies.syncRunsTitle}</h3>
        <p className="mt-0.5 text-xs text-slate-400">{t.agencies.syncRunsSubtitle}</p>

        {syncRuns.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-slate-700 p-5 text-center text-xs text-slate-400">
            {t.agencies.syncEmpty}
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            {syncRuns.map((run) => {
              const tone =
                run.status === "success"
                  ? "emerald"
                  : run.status === "aborted_circuit_breaker"
                    ? "rose"
                    : "amber";

              return (
                <article
                  key={run.id}
                  data-testid={`sync-run-${run.status}`}
                  className="rounded-lg border border-slate-800 bg-slate-950/75 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-400">#{run.id}</span>
                      <StatusBadge value={run.status} tone={tone} />
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatTimestamp(run.startedAt, locale)}
                    </span>
                  </div>

                  {run.diffSummary && (
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-300 tabular-nums">
                      <span>
                        {t.agencies.syncFetched}: {run.diffSummary.fetchedCount ?? 0}
                      </span>
                      <span className="text-emerald-300">
                        {t.agencies.syncAdded}: {run.diffSummary.addedCount ?? 0}
                      </span>
                      <span className="text-sky-300">
                        {t.agencies.syncUpdated}: {run.diffSummary.updatedCount ?? 0}
                      </span>
                      <span className="text-amber-300">
                        {t.agencies.syncMissingStreak}: {run.diffSummary.missingStreakCount ?? 0}
                      </span>
                    </div>
                  )}

                  {run.diffSummary?.abortReason && (
                    <div className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-rose-200">
                      <span className="font-semibold">{t.agencies.syncAbortReason}: </span>
                      {run.diffSummary.abortReason}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {totalAgencies > pageLimit && (
          <div
            data-testid="agencies-pagination"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400"
          >
            <span className="font-mono tabular-nums">
              {t.agencies.showingRange} {rangeStart}–{rangeEnd} {t.agencies.ofTotal}{" "}
              {totalAgencies}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="agencies-prev-page"
                disabled={!hasPrev || loading}
                onClick={() =>
                  onQueryChange({ ...query, offset: Math.max(0, pageOffset - pageLimit) })
                }
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t.agencies.previousPage}
              </button>
              <button
                type="button"
                data-testid="agencies-next-page"
                disabled={!hasNext || loading}
                onClick={() => onQueryChange({ ...query, offset: pageOffset + pageLimit })}
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {t.agencies.nextPage}
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
