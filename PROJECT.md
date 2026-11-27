# Kape ni Matawaran Ordering System

## Objective
Build a complete QR-based table ordering system for Kape ni Matawaran. The low-fidelity prototype in `index.html` is the customer experience reference.

## Customer workflow
QR table validation, menu browsing, search/category filtering, product customization, persistent cart, checkout, payment, confirmation, order lookup and status tracking.

## Operations
Authentication with role-based access, staff/admin dashboard, product CRUD, table activation and QR generation, promotion CRUD and order status management.

## Completion status
The normalized SQLite database, real responsive customer ordering interface, QR validation, persistent cart, checkout, order persistence, live tracking, staff authentication, dashboard and admin CRUD are implemented. The customer and staff workflows have browser/API smoke-tested. Live Stripe sandbox activation requires `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.

## Repository publication
The repository is intended to be public source code. Local SQLite data, uploads, environment files, and installed dependencies are excluded. Configure unique administrator credentials and provider secrets in the deployment environment.
