import { defineConnector } from "../define-connector";
import { stripeTools } from "../tools/stripe.tools";

export const stripeConnector = defineConnector({
  id: "stripe",
  label: "Stripe",
  description:
    "Read and manage Stripe customers, payments, subscriptions and invoices.",
  server: { type: "remote", url: "https://mcp.stripe.com" },
  apiHosts: ["api.stripe.com"],
  methods: { oauth: { type: "oauth" } },
  tools: stripeTools,
});
