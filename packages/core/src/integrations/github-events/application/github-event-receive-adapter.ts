import { z } from "zod";
import { createUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { InboundEventReceiveAdapter } from "../../inbound-events/application/receive-inbound-event";
import { GITHUB_EVENT_REQUIRED_PERMISSIONS } from "../../github-installation/contracts/github-installation-grants";
import {
  CURRENT_GITHUB_EVENT_PAYLOAD_SCHEMA_VERSION,
  type StoredGitHubEventPayload,
} from "../contracts/github-event-payload-stored";
import {
  verifyWebhookSignature,
  WebhookSignatureError,
} from "../domain/verify-webhook-signature";

type GitHubDeliveryInput = {
  rawBody: string;
  signatureHeader: string | null;
  eventHeader: string | null;
  deliveryHeader: string | null;
};

export type GitHubEventReceipt = StoredGitHubEventPayload & { deliveryId: string };

const envelopeSchema = z.looseObject({
  action: z.string().optional(),
  installation: z.looseObject({ id: z.number().optional() }).nullish(),
  repository: z.looseObject({
    id: z.number().optional(),
    full_name: z.string().optional(),
  }).nullish(),
});

const supports = (event: string, action: string | undefined): boolean =>
  Object.hasOwn(GITHUB_EVENT_REQUIRED_PERMISSIONS, event) ||
  (event === "installation" &&
    ["created", "new_permissions_accepted", "deleted"].includes(action ?? "")) ||
  (event === "installation_repositories" && action === "removed");

export const createGitHubEventReceiveAdapter = (deps: {
  secret: string;
}): InboundEventReceiveAdapter<
  GitHubDeliveryInput,
  GitHubDeliveryInput,
  GitHubEventReceipt,
  Response
> => ({
  verify(input) {
    try {
      verifyWebhookSignature({ ...input, secret: deps.secret });
      return { kind: "accepted", value: input };
    } catch (error) {
      return {
        kind: "reply",
        reply: Response.json({
          error: error instanceof WebhookSignatureError ? error.reason : "invalid",
        }, { status: 401 }),
      };
    }
  },
  identify(input) {
    let raw: unknown;
    try {
      raw = JSON.parse(input.rawBody);
    } catch {
      return {
        kind: "reply",
        reply: Response.json({ error: "invalid_json" }, { status: 400 }),
      };
    }
    const parsed = envelopeSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        kind: "reply",
        reply: Response.json({ error: "invalid_body" }, { status: 400 }),
      };
    }
    const payload = parsed.data;
    const event = input.eventHeader ?? "";
    if (!supports(event, payload.action)) {
      return { kind: "reply", reply: Response.json({ ok: true, ignored: event }) };
    }
    if (!input.deliveryHeader?.trim()) {
      return {
        kind: "reply",
        reply: Response.json({ error: "missing_delivery_id" }, { status: 400 }),
      };
    }
    return {
      kind: "accepted",
      value: {
        deliveryId: input.deliveryHeader,
        event,
        action: payload.action ?? null,
        installationId: payload.installation?.id !== undefined ? String(payload.installation.id) : null,
        repo: payload.repository?.id !== undefined ? {
          id: payload.repository.id,
          fullName: payload.repository.full_name ?? "",
        } : null,
        payload: raw as Record<string, unknown>,
      },
    };
  },
  toStored({ deliveryId, ...payload }, receivedAt) {
    return {
      id: createUuidV7(),
      source: "github",
      externalId: deliveryId,
      type: payload.event,
      schemaVersion: CURRENT_GITHUB_EVENT_PAYLOAD_SCHEMA_VERSION,
      payloadJson: payload,
      status: "received",
      reason: null,
      receivedAt,
      processedAt: null,
    };
  },
});
