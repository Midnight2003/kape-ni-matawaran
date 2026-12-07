# Kape ni Matawaran

QR-based café ordering application with a responsive customer menu, staff console, transactional ordering, and cash-at-counter checkout. Online payments are under development and disabled by default.

## Runtime options

- **Vercel:** static customer/staff pages plus a shared Node.js serverless API in `api/index.mjs`, backed by Supabase Auth and Postgres.
- **Local SQLite runner:** `local-server.cjs` remains available for offline/local development. Its SQLite data is separate from the Supabase database and is not suitable for Vercel persistence.

## Deploy to Vercel

### 1. Prepare Supabase

The dedicated production project is already created and migrated:

- Project ref: `sbxlxjjoesedqhwrehqc`
- Region: Singapore (`ap-southeast-1`)
- Project URL: `https://sbxlxjjoesedqhwrehqc.supabase.co`

The existing baseline migrations are applied. The PayMongo webhook migration is pending; online payments are under development, so do not apply that migration or run `supabase db push` yet. To link the repository and inspect migration history:

```powershell
npx supabase login
npx supabase link --project-ref sbxlxjjoesedqhwrehqc
npx supabase migration list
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
| `PAYMONGO_ENABLED` | No | Keep `false` (the default) while online payments are under development |
| `PAYMONGO_SECRET_KEY` | Not yet | Only needed after PayMongo is enabled |
| `PAYMONGO_WEBHOOK_SECRET` | Not yet | Only needed after PayMongo is enabled |

Never use a `NEXT_PUBLIC_*` variable for the Supabase secret key. Keep all secret values in Vercel's encrypted environment settings, not in source control or browser code. Redeploy after setting or changing environment variables.

`SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are already configured for Vercel Production and Development. Add the remaining server-only Supabase values in Vercel Project Settings → Environment Variables. Do not configure PayMongo keys or a webhook yet; the app only offers payment at the counter for now.

The checkout tells customers that online payment is under development. The backend rejects online checkout requests unless PayMongo is explicitly enabled and fully configured. See [PAYMONGO_SETUP.md](PAYMONGO_SETUP.md) for deferred activation steps.

### 3. Smoke-test the deployment

- Open `/api/health`; `ready` should be `true`.
- Open `/` and confirm the menu loads from Supabase; the menu remains empty until real products are entered.
- Check `/admin.html` staff sign-in with an Auth user that has a `staff_profiles` role.
- Register/activate tables before printing QR codes. QR URLs include a unique token and reject inactive or invalid tables.
- Confirm customers can place cash-at-counter orders; online payments remain unavailable until the deferred PayMongo setup is completed.

### Run the Vercel function locally

Use the Vercel CLI and environment values for a configured Supabase project. Do not copy production secrets into a tracked file.

```powershell
npx vercel login
npx vercel link
npx vercel env pull .env.local
npx vercel dev
```

For local development without Vercel credentials, use the separate SQLite runner below; its data and behavior are not connected to Supabase. Copy `.env.example` to `.env`; PayMongo stays disabled by default.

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
- [PAYMONGO_SETUP.md](PAYMONGO_SETUP.md): deferred PayMongo activation steps (not needed now)
