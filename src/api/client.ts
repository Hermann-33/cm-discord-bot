import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { InternalApiConfig } from "../config/env";
import { InternalApiClientError } from "./errors";
import {
  purchaseIntentLookupRequestSchema,
  purchaseIntentLookupResponseSchema,
  purchaseIntentProcessRequestSchema,
  purchaseIntentProcessResponseSchema,
  type PurchaseIntentData,
  type PurchaseIntentLookupSelector,
  type PurchaseIntentProcessData,
  type PurchaseIntentProcessInput
} from "./purchaseIntents";
import {
  auraAdjustmentRequestSchema,
  auraAdjustmentResponseSchema,
  auraLookupRequestSchema,
  auraLookupResponseSchema,
  internalApiErrorEnvelopeSchema,
  leaderboardRequestSchema,
  leaderboardResponseSchema,
  orderDetailsRequestSchema,
  orderDetailsResponseSchema,
  orderFulfillmentRequestSchema,
  orderFulfillmentResponseSchema,
  orderRefundExecuteRequestSchema,
  orderRefundExecuteResponseSchema,
  orderRefundPreviewRequestSchema,
  orderRefundPreviewResponseSchema,
  successEnvelopeSchema,
  userOverviewRequestSchema,
  userOverviewResponseSchema,
  walletAdjustmentRequestSchema,
  walletAdjustmentResponseSchema,
  type AuraAdjustmentData,
  type AuraLookupData,
  type InternalApiErrorCode,
  type InternalIntegrationOperator,
  type LeaderboardEntry,
  type OrderDetailsData,
  type OrderFulfillmentData,
  type OrderLookupSelector,
  type OrderRefundExecuteData,
  type OrderRefundPreviewData,
  type UserLookupSelector,
  type UserOverviewData,
  type WalletAdjustmentData
} from "./schemas";
import { createSignedHeaders } from "./signing";
import { WEEKLY_DROP_PRODUCTION_ORIGIN, WEEKLY_DROP_STAGING_ORIGIN, type WeeklyDropTransport } from "../config/weeklyDrop";
import {
  WEEKLY_DROP_CURRENT_PATH, WEEKLY_DROP_RESULTS_PATH,
  weeklyDropCurrentRequest, weeklyDropCurrentResponse,
  weeklyDropResultsRequest, weeklyDropResultsResponse,
  type WeeklyDropCurrent, type WeeklyDropResults
} from "./weeklyDrop";
import {
  supportTicketAccessReadRequestSchema,
  supportTicketAccessReadResponseSchema,
  supportTicketOverrideRequestSchema,
  supportTicketOverrideResponseSchema,
  supportTicketVerifyRequestSchema,
  supportTicketVerifyResponseSchema,
  type SupportTicketAccessReadData,
  type SupportTicketOverrideData,
  type SupportTicketVerifyData
} from "./supportTickets";

export const INTERNAL_API_PATHS = {
  weeklyDropCurrent: WEEKLY_DROP_CURRENT_PATH,
  weeklyDropResults: WEEKLY_DROP_RESULTS_PATH,
  leaderboards: "/api/internal/integrations/v1/aura/leaderboards",
  auraLookup: "/api/internal/integrations/v1/aura/lookup",
  userOverview: "/api/internal/integrations/v1/users/overview",
  supportTicketAccessRead: "/api/internal/integrations/v1/support/tickets/access",
  supportTicketVerify: "/api/internal/integrations/v1/support/tickets/verify",
  supportTicketOverride: "/api/internal/integrations/v1/support/tickets/override",
  orderDetails: "/api/internal/integrations/v1/orders/details",
  orderFulfillment: "/api/internal/integrations/v1/orders/fulfillment",
  purchaseIntentLookup: "/api/internal/integrations/v1/purchase-intents/lookup",
  purchaseIntentProcess: "/api/internal/integrations/v1/purchase-intents/process",
  orderRefundPreview: "/api/internal/integrations/v1/orders/refund/preview",
  orderRefundExecute: "/api/internal/integrations/v1/orders/refund/execute",
  userWalletAdjust: "/api/internal/integrations/v1/users/wallet/adjust",
  userAuraAdjust: "/api/internal/integrations/v1/users/aura/adjust"
} as const;

const METHOD = "POST";
const MAX_RESPONSE_BYTES = 64 * 1024;

const expectedStatuses: Record<InternalApiErrorCode, readonly number[]> = {
  API_DISABLED: [404],
  AUTHENTICATION_FAILED: [401],
  REQUEST_EXPIRED: [401],
  REPLAY_DETECTED: [409],
  VALIDATION_FAILED: [400, 405, 415],
  REQUEST_TOO_LARGE: [413],
  OPERATION_FORBIDDEN: [403],
  IDENTITY_PROVIDER_UNSUPPORTED: [400],
  NOT_FOUND: [404],
  TICKET_CREATOR_MISMATCH: [409],
  ALREADY_PROCESSED: [409],
  INTENT_NOT_PROCESSABLE: [409],
  PAYMENT_PROVIDER_UNSUPPORTED: [409],
  PURCHASE_CONFIGURATION_UNSUPPORTED: [409],
  PROCESSING_IN_PROGRESS: [409],
  MANUAL_REVIEW_REQUIRED: [409],
  REFUND_NOT_ELIGIBLE: [409],
  ALREADY_REFUNDED: [409],
  REFUND_STATE_INVALID: [409],
  IDEMPOTENCY_CONFLICT: [409],
  INVALID_ADJUSTMENT: [400],
  INSUFFICIENT_BALANCE: [409],
  RATE_LIMITED: [429],
  DEPENDENCY_UNAVAILABLE: [503],
  INTERNAL_FAILURE: [500]
};

export type InternalApiClientDependencies = {
  fetch: typeof fetch;
  nowMs: () => number;
  nonce: () => string;
};

const productionDependencies: InternalApiClientDependencies = {
  fetch: globalThis.fetch,
  nowMs: Date.now,
  nonce: randomUUID
};

async function readResponseText(response: Response): Promise<string> {
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new InternalApiClientError("INVALID_RESPONSE", response.status);
  }

  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new InternalApiClientError("INVALID_RESPONSE", response.status);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks).toString("utf8");
}

function hasJsonContentType(response: Response): boolean {
  const contentType = response.headers.get("content-type");
  return Boolean(contentType?.toLowerCase().startsWith("application/json"));
}

function statusMatchesError(code: InternalApiErrorCode, status: number): boolean {
  return expectedStatuses[code].includes(status);
}

export class InternalApiClient {
  constructor(
    private readonly config: InternalApiConfig,
    private readonly dependencies: InternalApiClientDependencies = productionDependencies,
    private readonly weeklyDropTransport?: WeeklyDropTransport
  ) {}

  async fetchWeeklyDropCurrent(): Promise<WeeklyDropCurrent> {
    return this.request(INTERNAL_API_PATHS.weeklyDropCurrent, weeklyDropCurrentRequest, {}, weeklyDropCurrentResponse);
  }

  async fetchWeeklyDropResults(weekStart?: string): Promise<WeeklyDropResults> {
    return this.request(INTERNAL_API_PATHS.weeklyDropResults, weeklyDropResultsRequest,
      weekStart === undefined ? {} : { weekStart }, weeklyDropResultsResponse);
  }

  async fetchLeaderboards(): Promise<LeaderboardEntry[]> {
    const data = await this.request(
      INTERNAL_API_PATHS.leaderboards,
      leaderboardRequestSchema,
      { limit: 10 },
      leaderboardResponseSchema
    );
    return data.leaderboards;
  }

  async lookupAuraByDiscordId(discordUserId: string): Promise<AuraLookupData> {
    const data = await this.request(
      INTERNAL_API_PATHS.auraLookup,
      auraLookupRequestSchema,
      {
        selector: {
          kind: "external_identity",
          provider: "discord",
          externalUserId: discordUserId
        }
      },
      auraLookupResponseSchema
    );
    return data.aura;
  }

  async fetchUserOverview(
    selector: UserLookupSelector,
    recentOrdersLimit = 10
  ): Promise<UserOverviewData> {
    const data = await this.request(
      INTERNAL_API_PATHS.userOverview,
      userOverviewRequestSchema,
      { selector, recentOrdersLimit },
      userOverviewResponseSchema
    );
    return data.overview;
  }

  async readSupportTicketAccess(channelId: string): Promise<SupportTicketAccessReadData> {
    return this.request(
      INTERNAL_API_PATHS.supportTicketAccessRead,
      supportTicketAccessReadRequestSchema,
      { channelId },
      supportTicketAccessReadResponseSchema
    );
  }

  async verifySupportTicketAccess(
    channelId: string,
    creatorDiscordId: string
  ): Promise<SupportTicketVerifyData> {
    const data = await this.request(
      INTERNAL_API_PATHS.supportTicketVerify,
      supportTicketVerifyRequestSchema,
      { channelId, creatorDiscordId },
      supportTicketVerifyResponseSchema
    );
    return data.verification;
  }

  async overrideSupportTicketAccess(input: {
    channelId: string;
    creatorDiscordId: string;
    adminDiscordId: string;
    reason: string;
    idempotencyKey: string;
  }): Promise<SupportTicketOverrideData> {
    const data = await this.request(
      INTERNAL_API_PATHS.supportTicketOverride,
      supportTicketOverrideRequestSchema,
      input,
      supportTicketOverrideResponseSchema
    );
    return data.override;
  }

  async fetchOrderDetails(selector: OrderLookupSelector | string): Promise<OrderDetailsData> {
    const normalizedSelector: OrderLookupSelector = typeof selector === "string"
      ? { kind: "order_id", value: selector }
      : selector;
    const data = await this.request(
      INTERNAL_API_PATHS.orderDetails,
      orderDetailsRequestSchema,
      { selector: normalizedSelector },
      orderDetailsResponseSchema
    );
    return data.order;
  }

  async fetchOrderFulfillment(orderId: string): Promise<OrderFulfillmentData> {
    return this.request(
      INTERNAL_API_PATHS.orderFulfillment,
      orderFulfillmentRequestSchema,
      { selector: { kind: "order_id", value: orderId } },
      orderFulfillmentResponseSchema
    );
  }

  async fetchPurchaseIntent(selector: PurchaseIntentLookupSelector): Promise<PurchaseIntentData> {
    const data = await this.request(
      INTERNAL_API_PATHS.purchaseIntentLookup,
      purchaseIntentLookupRequestSchema,
      { selector },
      purchaseIntentLookupResponseSchema
    );
    return data.purchaseIntent;
  }

  async processPurchaseIntent(input: PurchaseIntentProcessInput): Promise<PurchaseIntentProcessData> {
    return this.request(
      INTERNAL_API_PATHS.purchaseIntentProcess,
      purchaseIntentProcessRequestSchema,
      input,
      purchaseIntentProcessResponseSchema
    );
  }

  async previewOrderRefund(orderId: string): Promise<OrderRefundPreviewData> {
    const data = await this.request(
      INTERNAL_API_PATHS.orderRefundPreview,
      orderRefundPreviewRequestSchema,
      { selector: { kind: "order_id", value: orderId } },
      orderRefundPreviewResponseSchema
    );
    return data.refundPreview;
  }

  async executeOrderRefund(input: {
    orderId: string;
    reason: string;
    idempotencyKey: string;
    operator?: InternalIntegrationOperator;
  }): Promise<OrderRefundExecuteData> {
    const data = await this.request(
      INTERNAL_API_PATHS.orderRefundExecute,
      orderRefundExecuteRequestSchema,
      {
        selector: { kind: "order_id", value: input.orderId },
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        operator: input.operator
      },
      orderRefundExecuteResponseSchema
    );
    return data.refund;
  }

  async executeAuraAdjustment(input: {
    selector: UserLookupSelector;
    deltaAura: number;
    reason: string;
    idempotencyKey: string;
    operator?: InternalIntegrationOperator;
  }): Promise<AuraAdjustmentData> {
    const data = await this.request(
      INTERNAL_API_PATHS.userAuraAdjust,
      auraAdjustmentRequestSchema,
      input,
      auraAdjustmentResponseSchema
    );
    return data.adjustment;
  }

  async executeWalletAdjustment(input: {
    selector: UserLookupSelector;
    deltaCents: number;
    reason: string;
    idempotencyKey: string;
    operator?: InternalIntegrationOperator;
  }): Promise<WalletAdjustmentData> {
    const data = await this.request(
      INTERNAL_API_PATHS.userWalletAdjust,
      walletAdjustmentRequestSchema,
      input,
      walletAdjustmentResponseSchema
    );
    return data.adjustment;
  }

  private async request<
    TRequestSchema extends z.ZodType,
    TResponseSchema extends z.ZodType
  >(
    pathname: string,
    requestSchema: TRequestSchema,
    body: unknown,
    responseSchema: TResponseSchema
  ): Promise<z.infer<TResponseSchema>> {
    const weeklyDrop = pathname === WEEKLY_DROP_CURRENT_PATH || pathname === WEEKLY_DROP_RESULTS_PATH;
    const transport = weeklyDrop ? this.weeklyDropTransport : undefined;
    const origin = transport?.origin ?? (weeklyDrop ? WEEKLY_DROP_PRODUCTION_ORIGIN : this.config.origin);
    if (weeklyDrop && (origin !== WEEKLY_DROP_PRODUCTION_ORIGIN && origin !== WEEKLY_DROP_STAGING_ORIGIN ||
      Boolean(transport?.bypassSecret) !== (origin === WEEKLY_DROP_STAGING_ORIGIN))) {
      throw new InternalApiClientError("INVALID_REQUEST");
    }
    const parsedRequest = requestSchema.safeParse(body);
    if (!parsedRequest.success) {
      throw new InternalApiClientError("INVALID_REQUEST");
    }

    const rawBody = JSON.stringify(parsedRequest.data);
    const rawBodyBytes = Buffer.from(rawBody, "utf8");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const timestamp = String(this.dependencies.nowMs());
      const nonce = this.dependencies.nonce();
      const headers = createSignedHeaders(this.config.hmacSecret, {
        clientId: this.config.clientId,
        keyId: this.config.keyId,
        timestamp,
        nonce,
        method: METHOD,
        pathname,
        rawBody: rawBodyBytes
      });

      if (transport?.bypassSecret) headers["x-vercel-protection-bypass"] = transport.bypassSecret;
      const controller = new AbortController();
      let timedOut = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.config.timeoutMs);

      let response: Response;
      let responseText: string;
      try {
        response = await this.dependencies.fetch(`${origin}${pathname}`, {
          method: METHOD,
          headers,
          body: rawBody,
          signal: controller.signal,
          ...(weeklyDrop ? { redirect: "error" as const } : {})
        });

        if (attempt === 0 && response.status === 503) {
          await response.body?.cancel();
          continue;
        }

        if (!hasJsonContentType(response)) {
          await response.body?.cancel();
          throw new InternalApiClientError("INVALID_RESPONSE", response.status);
        }

        responseText = await readResponseText(response);
      } catch (error) {
        if (error instanceof InternalApiClientError) throw error;
        if (attempt === 0) continue;
        throw new InternalApiClientError(timedOut ? "REQUEST_TIMEOUT" : "NETWORK_FAILURE");
      } finally {
        clearTimeout(timeout);
      }

      let responseValue: unknown;
      try {
        responseValue = JSON.parse(responseText);
      } catch {
        throw new InternalApiClientError("INVALID_RESPONSE", response.status);
      }

      if (!response.ok) {
        const parsedError = internalApiErrorEnvelopeSchema.safeParse(responseValue);
        if (
          !parsedError.success ||
          !statusMatchesError(parsedError.data.error.code, response.status)
        ) {
          throw new InternalApiClientError("INVALID_RESPONSE", response.status);
        }
        throw new InternalApiClientError(parsedError.data.error.code, response.status);
      }

      const parsedSuccess = successEnvelopeSchema(responseSchema).safeParse(responseValue);
      if (!parsedSuccess.success) {
        throw new InternalApiClientError("INVALID_RESPONSE", response.status);
      }
      return (parsedSuccess.data as unknown as { data: z.infer<TResponseSchema> }).data;
    }

    throw new InternalApiClientError("NETWORK_FAILURE");
  }
}
