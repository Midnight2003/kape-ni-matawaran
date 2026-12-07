# PayMongo Hosted Checkout (Deferred)

Online payment is under development and is disabled by default. Customers should pay at the counter; no PayMongo account, keys, webhook, or database migration is needed now. Keep `PAYMONGO_ENABLED=false`. The API refuses online checkout unless the feature is explicitly enabled and both server secrets are configured.

The following steps are for a future activation only.

## 1. Configure PayMongo when ready

1. Create or sign in to a PayMongo account for the Philippine business.
2. Start with the account's test-mode API keys.
3. In the PayMongo dashboard, enable the payment methods you want to accept. This app requests cards, GCash, Maya, and QR Ph; availability depends on the merchant account.
4. Create a webhook pointing to `https://YOUR_DOMAIN/api/payments/webhook`.
5. Subscribe to `checkout_session.payment.paid` and copy the webhook signing secret.

## 2. Configure server environment

Set these variables for the Vercel Preview deployment first, then Production after sandbox checks:

| Variable | Value |
| --- | --- |
| `PAYMONGO_ENABLED` | Set to `true` only after completing all activation steps below |
| `PAYMONGO_SECRET_KEY` | Matching PayMongo test or live secret key |
| `PAYMONGO_WEBHOOK_SECRET` | Signing secret for the corresponding webhook |

For local SQLite development, copy `.env.example` to `.env` and set the test values there. `local-server.cjs` loads `.env` when present. Keep `.env` private and out of source control.

Redeploy after changing Vercel environment values. The payment-method endpoint advertises PayMongo only when the feature flag is `true` and both values are configured.

## 3. Apply the database migration

The Supabase migration `20261207083930_add_paymongo_checkout_payments.sql` adds the signed-webhook RPC. It is intentionally pending; do not apply it until PayMongo activation is approved and the intended Supabase project is confirmed. Before accepting production payments, review and apply the migration to that project. The function is `SECURITY INVOKER` and executable only by `service_role`.

Do not treat the browser's return URL as proof of payment. The order remains pending until the signed webhook matches the Checkout Session, order reference, currency, and amount.

## 4. Verify the flow

1. Use a Vercel Preview deployment and PayMongo test keys.
2. Place an online order and complete the hosted checkout using PayMongo's current test instructions.
3. Confirm the customer returns to the order page and the order changes to paid after the webhook arrives.
4. In the PayMongo dashboard, verify the test transaction and successful webhook delivery.
5. Test cancelling an unpaid order; the app expires its Checkout Session before restoring reserved inventory.
6. Only switch to live keys after confirming merchant activation, enabled payment methods, webhook delivery, and the complete order flow.

Automated tests use synthetic webhook events and local SQLite only; they do not call PayMongo or modify the production database.

## PayMongo references

- [Hosted Checkout quick start](https://docs.paymongo.com/docs/payment-channels-hosted-checkout-quick-start)
- [Hosted Checkout details and webhook payload](https://docs.paymongo.com/docs/payment-channels-hosted-checkout)
- [Checkout Session expiry endpoint](https://developers.paymongo.com/reference/expire-a-checkout-session)
- [Webhook security guidance](https://docs.paymongo.com/docs/payment-acceptance-best-practices)
