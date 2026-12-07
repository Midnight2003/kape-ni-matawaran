# Kape ni Matawaran Ordering System

## Objective
Build a complete QR-based table ordering system for Kape ni Matawaran. The low-fidelity prototype in `index.html` is the customer experience reference.

## Customer workflow
QR table validation, menu browsing, search/category filtering, product customization, persistent cart, checkout, payment, confirmation, order lookup and status tracking.

## Operations
Authentication with role-based access, staff/admin dashboard, product CRUD, table activation and QR generation, promotion CRUD and order status management.

## Completion status
The local SQLite runner now enforces table QR tokens, required add-ons, server-calculated prices, stock limits, valid order-state transitions and stock restoration on unpaid rejection/cancellation. Customers can edit cart customizations, apply promotions that recalculate with cart changes, cancel a pending PayMongo checkout before changing checkout, and track payment state after returning from hosted checkout. Staff can inspect item customizations/instructions, see incoming orders refresh, edit products/tables, and download table QR images. Focused API workflow tests run against an isolated SQLite database with `npm test`.

The Vercel/Supabase production schema is deployed to a dedicated Singapore project, and a protected Vercel production deployment is ready with public Supabase settings configured. Online payment is under development and disabled by default; customers are directed to pay at the counter. PayMongo checkout code and a restricted webhook RPC migration are prepared, but the new migration has not been applied to production and no live payment flow was tested. Public launch still requires server-only Supabase configuration, staff/menu/table provisioning, Auth hardening, and launch checks. PayMongo keys, migration, and sandbox tests are not needed until online payments are approved for activation.

## Repository publication
The repository is public source code. Local SQLite data, uploads, environment files, and installed dependencies are excluded. Configure staff accounts and provider secrets in the deployment environment.
