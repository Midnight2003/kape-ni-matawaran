# Kape ni Matawaran Ordering System

## Objective
Build a complete QR-based table ordering system for Kape ni Matawaran. The low-fidelity prototype in `index.html` is the customer experience reference.

## Customer workflow
QR table validation, menu browsing, search/category filtering, product customization, persistent cart, checkout, payment, confirmation, order lookup and status tracking.

## Operations
Authentication with role-based access, staff/admin dashboard, product CRUD, table activation and QR generation, promotion CRUD and order status management.

## Completion status
The local SQLite runner has a responsive customer ordering interface, QR validation, persistent cart, checkout, order persistence, tracking, staff authentication, dashboard and admin workflows. The Vercel/Supabase production schema is deployed to a dedicated Singapore project, and the repository is linked to Vercel with public Supabase settings configured for Production and Development. Local Vercel checks confirm static serving and the `/api/*` rewrite. Live deployment is waiting on server-only Supabase and Stripe secrets, public-signup hardening, staff/menu/table provisioning, and end-to-end production tests.

## Repository publication
The repository is public source code. Local SQLite data, uploads, environment files, and installed dependencies are excluded. Configure staff accounts and provider secrets in the deployment environment.
