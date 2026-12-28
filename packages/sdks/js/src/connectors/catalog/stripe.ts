import { Mcp } from "../backend";
import { defineConnector } from "../define-connector";
import { stripeTools } from "../tools/stripe.tools";

export const stripeConnector = defineConnector({
  id: "stripe",
  label: "Stripe",
  description:
    "Read and manage Stripe customers, payments, subscriptions and invoices.",
  backend: Mcp.remote("https://mcp.stripe.com"),
  apiHosts: ["api.stripe.com"],
  auth: { oauth: { type: "oauth" } },
  tools: stripeTools,
});
