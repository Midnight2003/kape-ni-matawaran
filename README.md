# Kape ni Matawaran

QR-based café ordering application with a responsive customer menu, staff console, transactional ordering, and Stripe Payment Element support.

## Runtime options

- **Vercel:** static customer/staff pages plus a shared Node.js serverless API in `api/index.mjs`, backed by Supabase Auth and Postgres.
- **Local SQLite runner:** `local-server.cjs` remains available for offline/local development. Its SQLite data is separate from the Supabase database and is not suitable for Vercel persistence.

## Deploy to Vercel

### 1. Prepare Supabase

The dedicated production project is already created and migrated:

- Project ref: `sbxlxjjoesedqhwrehqc`
- Region: Singapore (`ap-southeast-1`)
- Project URL: `https://sbxlxjjoesedqhwrehqc.supabase.co`

Both committed migrations are applied. To link the repository and verify migration history:

```powershell
npx supabase login
npx supabase link --project-ref sbxlxjjoesedqhwrehqc
npx supabase migration list
npx supabase db push
```

The migrations create the schema, role records, RLS restrictions, indexes, and transactional order/payment functions. They do not insert café products or tables; add real menu inventory, active tables, and promotion data through staff workflows or the Supabase dashboard. Disable public signups in Supabase Auth. Create staff users through Auth, then assign a role in the SQL editor using the Auth user's UUID:

```sql
insert into public.staff_profiles (user_id, role_id, display_name)
select 'AUTH_USER_UUID', id, 'Staff Name'
from public.roles
where name = 'admin';
```

Use `staff` or `kitchen` in place of `admin` for the other roles. Never grant a staff role from user-editable metadata.

### 2. Configure Vercel

The Vercel project `kape-ni-matawaran` is linked to `Midnight2003/kape-ni-matawaran` at the repository root. `vercel.json` selects the **Other** framework preset so the local SQLite server is not treated as a production entrypoint; no build command or output directory is required. Vercel serves the static HTML files and deploys `api/index.mjs` as a Node.js function. `/api/*` requests are forwarded to that shared handler. A production deployment is ready at `https://kape-ni-matawaran.vercel.app`, but Vercel SSO protection currently blocks public access and the API remains unready until `SUPABASE_SECRET_KEY` is configured. Do not remove protection until the backend environment and launch data are ready.

Set these project environment variables for Preview and Production:

| Variable | Required | Value |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase publishable key (legacy `SUPABASE_ANON_KEY` is also accepted) |
| `SUPABASE_SECRET_KEY` | Yes | Server-only Supabase secret key (legacy `SUPABASE_SERVICE_ROLE_KEY` is also accepted) |
| `STRIPE_SECRET_KEY` | For card payments | Stripe test key for sandbox; live key only for production payments |
| `STRIPE_PUBLISHABLE_KEY` | For card payments | Matching Stripe publishable key |
| `STRIPE_WEBHOOK_SECRET` | For card payments | Signing secret for the deployed webhook endpoint |

Never use a `NEXT_PUBLIC_*` variable for the Supabase secret key. Keep all secret values in Vercel's encrypted environment settings, not in source control or browser code. Redeploy after setting or changing environment variables.

`SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are already configured for Vercel Production and Development. Add the remaining server-only Supabase and Stripe values in Vercel Project Settings → Environment Variables. Configure Preview values separately if using Preview deployments.

In Stripe, configure a webhook to send `payment_intent.succeeded` and `payment_intent.payment_failed` to `https://YOUR_DOMAIN/api/payments/webhook`. Card payments remain pending until the server verifies the signed webhook and confirms the amount and currency against the saved order.

### 3. Smoke-test the deployment

- Open `/api/health`; `ready` should be `true`.
- Open `/` and confirm the menu loads from Supabase; the menu remains empty until real products are entered.
- Check `/admin.html` staff sign-in with an Auth user that has a `staff_profiles` role.
- Register/activate tables before printing QR codes. QR URLs include a unique token and reject inactive or invalid tables.
- Test online payments using Stripe test credentials and a test webhook before enabling live keys.

### Run the Vercel function locally

Use the Vercel CLI and environment values for a configured Supabase project. Do not copy production secrets into a tracked file.

```powershell
npx vercel login
npx vercel link
npx vercel env pull .env.local
npx vercel dev
```

For local development without Vercel credentials, use the separate SQLite runner below; its data and behavior are not connected to Supabase.

## Run the SQLite version locally

Requires Node.js 22.5 or later (`node:sqlite`) and npm.

```powershell
npm install
$env:ADMIN_EMAIL = "your-admin@example.com"
$env:ADMIN_PASSWORD = "use-a-unique-password-with-at-least-12-characters"
npm start
```

Open `http://127.0.0.1:4173/` for the customer app and `/admin.html` for staff. On first startup, the server creates a local SQLite database and seeds an initial menu. The first admin user is created only when both environment variables are set and the password is at least 12 characters. Keep credentials private.

For local table ordering, QR URLs use `/?table=05`; only registered active tables can submit dine-in orders. Takeout orders do not need a table.

## Project documents

- [PROJECT.md](PROJECT.md): product requirements and current scope
- [ARCHITECTURE.md](ARCHITECTURE.md): runtime, database, and security decisions
- [TASKS.md](TASKS.md): implementation and deployment status
