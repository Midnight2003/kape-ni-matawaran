# Architecture

## Production on Vercel
- Static customer and staff HTML/CSS/JavaScript
- Shared Node.js serverless handler at `api/index.mjs`; `/api/*` is rewritten to this handler
- Supabase Postgres is the source of truth for menu, inventory, tables, promotions, orders, payments, and status history
- Supabase Auth authenticates staff; `staff_profiles` and `roles` determine authorization
- PayMongo Hosted Checkout code is present but disabled by default; online payment remains under development

The serverless API uses a server-only Supabase secret key. `anon`/`authenticated` table privileges are revoked and RLS is enabled on every public table; browser requests go through the API. No direct-table RLS policies are needed for this model because public roles have no table grants; the server verifies staff identity and role before privileged access. Order creation, stock decrement, promotion application, and status updates are database RPC transactions. Online checkout is only advertised when `PAYMONGO_ENABLED=true` and both server-side PayMongo secrets are configured; otherwise customers are told to pay at the counter and checkout requests are rejected. Signed PayMongo webhooks can still settle already-created sessions.

The dedicated production project is in Singapore (`ap-southeast-1`), with the baseline migrations applied. The PayMongo webhook migration is pending and has not been applied to production; do not push migrations until online payments are ready. Earlier security-advisor results reported the expected informational `RLS enabled, no policy` finding, paired with zero table grants for `anon` and `authenticated`.

## Local runner
`local-server.cjs` remains a separate Node.js HTTP server with SQLite (`node:sqlite`). It seeds demo data for local work and is not the Vercel production database. It validates table number/token pairs, required product options, stock, and legal status transitions. Set `KAPE_DB_PATH` to an isolated file when testing; `npm test` starts a temporary local server/database and exercises the main ordering invariants. Do not copy its SQLite file into deployment or assume local data syncs with Supabase.

## Security and operations
- Keep Supabase secret/service-role and (when PayMongo is enabled) PayMongo secret/webhook keys in server-side environment configuration only.
- Do not enable public staff signup; create Auth users administratively and assign their `staff_profiles` role explicitly.
- Store no raw card details; PayMongo hosted checkout handles payment details.
- Apply schema updates from `supabase/migrations/`; seed production menu/table data intentionally.
- Configure Vercel variables as described in `README.md`; no PayMongo setup is needed while online payment is disabled.
