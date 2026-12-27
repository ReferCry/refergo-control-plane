import createClient from "openapi-fetch";
import type { paths } from "./schema";
import type { Locale, Messages } from "../i18n/messages";

export interface ProblemErrorDetails {
  status: number;
  title: string;
  detail: string;
  requestId: string | null;
  retryAfterSeconds: number | null;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string;
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(info: ProblemErrorDetails) {
    super(info.detail || info.title || `HTTP ${info.status}`);
    this.name = "ApiClientError";
    this.status = info.status;
    this.title = info.title;
    this.detail = info.detail;
    this.requestId = info.requestId;
    this.retryAfterSeconds = info.retryAfterSeconds;
  }
}

export type SandboxSessionResponse =
  paths["/api/v1/sandbox/session"]["post"]["responses"][200]["content"]["application/json"];
export type SandboxResetResponse =
  paths["/api/v1/sandbox/reset"]["post"]["responses"][200]["content"]["application/json"];
export type OverviewResponse =
  paths["/api/v1/overview"]["get"]["responses"][200]["content"]["application/json"];
export type OrdersResponse =
  paths["/api/v1/orders"]["get"]["responses"][200]["content"]["application/json"];
export type OrderItem = OrdersResponse["items"][number];
export type EscalationsResponse =
  paths["/api/v1/escalations"]["get"]["responses"][200]["content"]["application/json"];
export type EscalationItem = EscalationsResponse["items"][number];
export type SessionsResponse =
  paths["/api/v1/sessions"]["get"]["responses"][200]["content"]["application/json"];
export type BotSessionItem = SessionsResponse["items"][number];
export type FailedDeliveriesResponse =
  paths["/api/v1/failed-deliveries"]["get"]["responses"][200]["content"]["application/json"];
export type FailedDeliveryItem = FailedDeliveriesResponse["items"][number];
export type AgenciesResponse =
  paths["/api/v1/agencies"]["get"]["responses"][200]["content"]["application/json"];
export type AgencyItem = AgenciesResponse["items"][number];
export type AgencySyncRunsResponse =
  paths["/api/v1/agency-sync-runs"]["get"]["responses"][200]["content"]["application/json"];
export type AgencySyncRunItem = AgencySyncRunsResponse["items"][number];
export type AuditLogResponse =
  paths["/api/v1/audit-log"]["get"]["responses"][200]["content"]["application/json"];
export type AuditLogItem = AuditLogResponse["items"][number];
export type PaymentReviewsResponse =
  paths["/api/v1/payment-reviews"]["get"]["responses"][200]["content"]["application/json"];
export type PaymentReviewItem = PaymentReviewsResponse["items"][number];

export interface AgenciesQuery {
  q?: string | undefined;
  brand?: "shalom" | "olva" | undefined;
  lat?: number | undefined;
  lng?: number | undefined;
  missingCoords?: boolean | undefined;
  needsReview?: boolean | undefined;
  includeInactive?: boolean | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

const RAW_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") || "";

function resolveBaseUrl(): string {
  if (RAW_BASE_URL) {
    return RAW_BASE_URL;
  }
  return typeof window !== "undefined" ? window.location.origin : "";
}

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const numeric = Number(headerValue.trim());
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.ceil(numeric);
  }
  const targetMs = Date.parse(headerValue);
  if (Number.isFinite(targetMs)) {
    const delta = Math.ceil((targetMs - Date.now()) / 1000);
    return delta > 0 ? delta : 0;
  }
  return null;
}

function toProblemError(errorBody: unknown, response: Response): ApiClientError {
  const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
  let requestId = response.headers.get("x-request-id");
  let title = response.statusText || `HTTP ${response.status}`;
  let detail = title;

  if (errorBody && typeof errorBody === "object") {
    const body = errorBody as Record<string, unknown>;
    if (typeof body.title === "string" && body.title.length > 0) {
      title = body.title;
    }
    if (typeof body.detail === "string" && body.detail.length > 0) {
      detail = body.detail;
    }
    if (typeof body.requestId === "string" && body.requestId.length > 0) {
      requestId = body.requestId;
    }
  }

  return new ApiClientError({
    status: response.status,
    title,
    detail,
    requestId,
    retryAfterSeconds,
  });
}

function toBoolParam(value: boolean | undefined): "true" | "false" | undefined {
  if (value === undefined) {
    return undefined;
  }
  return value ? "true" : "false";
}

function definedQuery<T extends object>(obj: { [K in keyof T]?: T[K] | undefined }): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== "") {
      out[k] = v;
    }
  }
  return out as T;
}

export class SandboxApiClient {
  private readonly raw = createClient<paths>({
    baseUrl: resolveBaseUrl(),
    credentials: "include",
    headers: {
      Accept: "application/json",
    },
  });

  private bootstrapPromise: Promise<SandboxSessionResponse> | null = null;
  private onSessionUpdate: ((session: SandboxSessionResponse) => void) | null = null;

  setSessionListener(listener: ((session: SandboxSessionResponse) => void) | null): void {
    this.onSessionUpdate = listener;
  }

  async bootstrapSession(): Promise<SandboxSessionResponse> {
    if (this.bootstrapPromise) {
      return this.bootstrapPromise;
    }

    const promise = (async () => {
      const { data, error, response } = await this.raw.POST("/api/v1/sandbox/session", {
        headers: { "Content-Type": "application/json" },
        body: {},
      });
      if (error || !data) {
        throw toProblemError(error, response);
      }
      this.onSessionUpdate?.(data);
      return data;
    })();

    this.bootstrapPromise = promise;
    try {
      return await promise;
    } finally {
      this.bootstrapPromise = null;
    }
  }

  private async withReauth<T>(
    invoke: () => Promise<{ data?: T | undefined; error?: unknown; response: Response }>,
    allowReauth = true,
  ): Promise<T> {
    const { data, error, response } = await invoke();
    if (response.status === 401 && allowReauth) {
      await this.bootstrapSession();
      return this.withReauth(invoke, false);
    }
    if (error !== undefined || data === undefined) {
      throw toProblemError(error, response);
    }
    return data;
  }

  async resetWorkspace(): Promise<SandboxResetResponse> {
    return this.withReauth(() =>
      this.raw.POST("/api/v1/sandbox/reset", {
        headers: { "Content-Type": "application/json" },
        body: {},
      }),
    );
  }

  async getOverview(): Promise<OverviewResponse> {
    return this.withReauth(() => this.raw.GET("/api/v1/overview"));
  }

  async getOrders(limit = 50, offset = 0): Promise<OrdersResponse> {
    return this.withReauth(() =>
      this.raw.GET("/api/v1/orders", {
        params: { query: { limit, offset } },
      }),
    );
  }

  async getEscalations(
    params: {
      status?: "OPEN" | "HANDLED" | "DISMISSED" | undefined;
      category?: string | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
    } = {},
  ): Promise<EscalationsResponse> {
    const query: NonNullable<
      paths["/api/v1/escalations"]["get"]["parameters"]["query"]
    > = definedQuery<NonNullable<paths["/api/v1/escalations"]["get"]["parameters"]["query"]>>({
      status: params.status,
      category: params.category,
      limit: params.limit ?? 50,
      offset: params.offset ?? 0,
    });
    return this.withReauth(() =>
      this.raw.GET("/api/v1/escalations", {
        params: { query },
      }),
    );
  }

  async triageEscalation(
    id: number,
    payload: { status: "HANDLED" | "DISMISSED"; resolutionNote?: string | undefined },
  ): Promise<EscalationItem> {
    const trimmed = payload.resolutionNote?.trim();
    const body =
      trimmed && trimmed.length > 0
        ? { status: payload.status, resolutionNote: trimmed }
        : { status: payload.status };
    return this.withReauth(() =>
      this.raw.PATCH("/api/v1/escalations/{id}", {
        headers: { "Content-Type": "application/json" },
        params: { path: { id: String(id) } },
        body,
      }),
    );
  }

  async getSessions(limit = 50, offset = 0): Promise<SessionsResponse> {
    return this.withReauth(() =>
      this.raw.GET("/api/v1/sessions", {
        params: { query: { limit, offset } },
      }),
    );
  }

  async updateSessionTakeover(
    sessionKey: string,
    action: "extend_30m" | "release",
  ): Promise<BotSessionItem> {
    return this.withReauth(() =>
      this.raw.POST("/api/v1/sessions/{sessionKey}/takeover", {
        headers: { "Content-Type": "application/json" },
        params: { path: { sessionKey } },
        body: { action },
      }),
    );
  }

  async getFailedDeliveries(limit = 50, offset = 0): Promise<FailedDeliveriesResponse> {
    return this.withReauth(() =>
      this.raw.GET("/api/v1/failed-deliveries", {
        params: { query: { limit, offset } },
      }),
    );
  }

  async resolveFailedDelivery(
    id: number,
    resolutionNote?: string | undefined,
  ): Promise<FailedDeliveryItem> {
    const trimmed = resolutionNote?.trim();
    const body: { resolved: true; resolutionNote?: string } =
      trimmed && trimmed.length > 0
        ? { resolved: true, resolutionNote: trimmed }
        : { resolved: true };
    return this.withReauth(() =>
      this.raw.PATCH("/api/v1/failed-deliveries/{id}", {
        headers: { "Content-Type": "application/json" },
        params: { path: { id: String(id) } },
        body,
      }),
    );
  }

  async getAgencies(query: AgenciesQuery = {}): Promise<AgenciesResponse> {
    const cleaned: NonNullable<
      paths["/api/v1/agencies"]["get"]["parameters"]["query"]
    > = definedQuery<NonNullable<paths["/api/v1/agencies"]["get"]["parameters"]["query"]>>({
      q: query.q,
      brand: query.brand,
      lat: query.lat,
      lng: query.lng,
      missingCoords: toBoolParam(query.missingCoords),
      needsReview: toBoolParam(query.needsReview),
      includeInactive: toBoolParam(query.includeInactive),
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
    return this.withReauth(() =>
      this.raw.GET("/api/v1/agencies", {
        params: { query: cleaned },
      }),
    );
  }

  async getAgencySyncRuns(limit = 20, offset = 0): Promise<AgencySyncRunsResponse> {
    return this.withReauth(() =>
      this.raw.GET("/api/v1/agency-sync-runs", {
        params: { query: { limit, offset } },
      }),
    );
  }

  async getAuditLog(limit = 100, offset = 0): Promise<AuditLogResponse> {
    return this.withReauth(() =>
      this.raw.GET("/api/v1/audit-log", {
        params: { query: { limit, offset } },
      }),
    );
  }

  async getPaymentReviews(limit = 50, offset = 0): Promise<PaymentReviewsResponse> {
    return this.withReauth(() =>
      this.raw.GET("/api/v1/payment-reviews", {
        params: { query: { limit, offset } },
      }),
    );
  }

  async updatePaymentReview(
    id: number,
    payload: {
      status: "VERIFIED" | "REJECTED_FRAUD";
      expectedVersion: number;
      rejectionReason?: string | undefined;
    },
  ): Promise<PaymentReviewItem> {
    const body: {
      status: "VERIFIED" | "REJECTED_FRAUD";
      expectedVersion: number;
      rejectionReason?: string;
    } =
      payload.status === "REJECTED_FRAUD" && payload.rejectionReason !== undefined
        ? {
            status: payload.status,
            expectedVersion: payload.expectedVersion,
            rejectionReason: payload.rejectionReason.trim(),
          }
        : {
            status: payload.status,
            expectedVersion: payload.expectedVersion,
          };
    return this.withReauth(() =>
      this.raw.PATCH("/api/v1/payment-reviews/{id}", {
        headers: { "Content-Type": "application/json" },
        params: { path: { id: String(id) } },
        body,
      }),
    );
  }
}

export const apiClient = new SandboxApiClient();

export function formatErrorBanner(
  error: unknown,
  t: Messages,
  locale: Locale,
): {
  title: string;
  detail: string;
  requestId: string | null;
  retryAfterSeconds: number | null;
} {
  if (error instanceof ApiClientError) {
    let title = error.title || t.app.errorGeneric;
    if (error.status === 429) {
      title = t.app.rateLimitedTitle;
    } else if (error.status === 503) {
      title = t.app.unavailableTitle;
    } else if (error.status === 409) {
      title = locale === "es" ? "Conflicto (409)" : "Conflict (409)";
    }
    return {
      title,
      detail: error.detail || t.app.errorGeneric,
      requestId: error.requestId,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  return {
    title: t.app.errorGeneric,
    detail: error instanceof Error ? error.message : String(error),
    requestId: null,
    retryAfterSeconds: null,
  };
}

export function formatTimestamp(value: string | null | undefined, locale: Locale): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat(locale === "es" ? "es-PE" : "en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}
