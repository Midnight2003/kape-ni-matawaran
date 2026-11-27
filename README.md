# Kape ni Matawaran

QR-based café ordering app with a customer ordering experience, staff dashboard, Node.js API and SQLite persistence.

## Requirements

- Node.js 22.5 or later (`node:sqlite` is used)
- npm

## Run locally

```powershell
npm install
$env:ADMIN_EMAIL = "your-admin@example.com"
$env:ADMIN_PASSWORD = "use-a-unique-password-with-at-least-12-characters"
npm start
```

Open `http://127.0.0.1:4173/` for the customer app and `/admin.html` for staff. On first startup, the server creates the SQLite database and seeds an initial menu. The first admin user is only created when both admin environment variables are set and the password is at least 12 characters. Keep the environment variables private.

For table ordering, QR URLs use `/?table=05`; only registered active tables can submit dine-in orders. Takeout orders do not need a table.

## Payments

Cash-at-counter is available without payment credentials. Online card payments require a Stripe test secret key and webhook signing secret. Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the server environment and configure Stripe to send PaymentIntent events to `/api/payments/webhook`. The app intentionally does not report online payment as successful without provider verification.

## Staff account

Staff access is at `/admin.html`. An administrator must provision staff accounts through a secured deployment procedure; never publish credentials or commit `.env` files.

## Project notes

- [PROJECT.md](PROJECT.md): product requirements and current scope
- [ARCHITECTURE.md](ARCHITECTURE.md): runtime, database, security decisions
- [TASKS.md](TASKS.md): remaining implementation work
