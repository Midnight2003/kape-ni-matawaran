# Architecture

## Production on Vercel
- Static customer and staff HTML/CSS/JavaScript
- Shared Node.js serverless handler at `api/index.mjs`; `/api/*` is rewritten to this handler
- Supabase Postgres is the source of truth for menu, inventory, tables, promotions, orders, payments, and status history
- Supabase Auth authenticates staff; `staff_profiles` and `roles` determine authorization
- Stripe Payment Element creates PaymentIntents server-side; signed webhooks update payment records

The serverless API uses a server-only Supabase secret key. `anon`/`authenticated` table privileges are revoked and RLS is enabled on every public table; browser requests go through the API. No direct-table RLS policies are needed for this model because public roles have no table grants; the server verifies staff identity and role before privileged access. Order creation, stock decrement, promotion application, and status updates are database RPC transactions. Unpaid customer cancellation verifies/cancels any Stripe PaymentIntent before invoking the stock-restoring cancellation RPC. Staff rejection also uses that RPC so reserved stock is restored. Stripe webhook handling verifies the signature and checks the received currency and amount before marking an order paid.

The dedicated production project is in Singapore (`ap-southeast-1`), with both checked-in migrations applied. Security advisors report the expected informational `RLS enabled, no policy` finding; this is paired with zero table grants for `anon` and `authenticated`. The empty newly created tables also produce informational unused-index findings, but no unindexed foreign keys remain.

## Local runner
`local-server.cjs` remains a separate Node.js HTTP server with SQLite (`node:sqlite`). It seeds demo data for local work and is not the Vercel production database. It validates table number/token pairs, required product options, stock, and legal status transitions. Set `KAPE_DB_PATH` to an isolated file when testing; `npm test` starts a temporary local server/database and exercises the main ordering invariants. Do not copy its SQLite file into deployment or assume local data syncs with Supabase.

## Security and operations
- Keep Supabase secret/service-role and Stripe secret/webhook keys in server-side environment configuration only.
- Do not enable public staff signup; create Auth users administratively and assign their `staff_profiles` role explicitly.
- Store no raw card details; Stripe handles payment details.
- Apply schema updates from `supabase/migrations/`; seed production menu/table data intentionally.
- Configure Vercel variables and Stripe webhook as described in `README.md`.
