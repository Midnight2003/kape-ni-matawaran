# Kape ni Matawaran Ordering System

## Objective
Build a complete QR-based table ordering system for Kape ni Matawaran. The low-fidelity prototype in `index.html` is the customer experience reference.

## Customer workflow
QR table validation, menu browsing, search/category filtering, product customization, persistent cart, checkout, payment, confirmation, order lookup and status tracking.

## Operations
Authentication with role-based access, staff/admin dashboard, product CRUD, table activation and QR generation, promotion CRUD and order status management.

## Completion status
The local SQLite runner has a responsive customer ordering interface, QR validation, persistent cart, checkout, order persistence, tracking, staff authentication, dashboard and admin workflows. The Vercel/Supabase production schema is deployed to a dedicated Singapore project, and a protected Vercel production deployment is ready with public Supabase settings configured. Public launch is waiting on the server-only Supabase key, staff/menu/table provisioning, Auth hardening, and end-to-end production tests; Stripe payments additionally need sandbox keys and a webhook.

## Repository publication
The repository is public source code. Local SQLite data, uploads, environment files, and installed dependencies are excluded. Configure staff accounts and provider secrets in the deployment environment.
