# Architecture

## Production on Vercel
- Static customer and staff HTML/CSS/JavaScript
- Shared Node.js serverless handler at `api/index.mjs`; `/api/*` is rewritten to this handler
- Supabase Postgres is the source of truth for menu, inventory, tables, promotions, orders, payments, and status history
- Supabase Auth authenticates staff; `staff_profiles` and `roles` determine authorization
- Stripe Payment Element creates PaymentIntents server-side; signed webhooks update payment records

The serverless API uses a server-only Supabase secret key. `anon`/`authenticated` database access is revoked and RLS is enabled on public tables; browser requests go through the API. Order creation, stock decrement, promotion application, and status updates are database RPC transactions. Stripe webhook handling verifies the signature and checks the received currency and amount before marking an order paid.

## Local runner
`server.js` remains a separate Node.js HTTP server with SQLite (`node:sqlite`). It seeds demo data for local work and is not the Vercel production database. Do not copy its SQLite file into deployment or assume local data syncs with Supabase.

## Security and operations
- Keep Supabase secret/service-role and Stripe secret/webhook keys in server-side environment configuration only.
- Do not enable public staff signup; create Auth users administratively and assign their `staff_profiles` role explicitly.
- Store no raw card details; Stripe handles payment details.
- Apply schema updates from `supabase/migrations/`; seed production menu/table data intentionally.
- Configure Vercel variables and Stripe webhook as described in `README.md`.
