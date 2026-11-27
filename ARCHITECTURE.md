# Architecture

## Runtime
- Node.js HTTP server with no framework rewrite
- SQLite persistent database using the Node.js `node:sqlite` API
- Static HTML/CSS/JavaScript customer and admin interfaces
- REST JSON API

## Security
- bcrypt password hashing
- bearer session tokens
- server-side role authorization
- parameterized SQLite queries
- input validation and stock checks
- Stripe PaymentIntent and webhook verification
- raw card data is never stored

## Core entities
Roles, users, sessions, categories, products, sizes, options, tables, promotions, orders, order items, payments and order status history.

## Stripe configuration
Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in the server environment. The API exposes Stripe methods only when the key is configured. Card, GPay and Apple Pay must not be offered as completed payments without server-side configuration.

## Admin bootstrap
Set `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` (minimum 12 characters) before first startup to create the initial admin account. No default password is embedded in the repository. The local SQLite database is environment state and must not be published.
