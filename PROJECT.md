# Kape ni Matawaran Ordering System

## Objective
Build a complete QR-based table ordering system for Kape ni Matawaran. The low-fidelity prototype in `index.html` is the customer experience reference.

## Customer workflow
QR table validation, menu browsing, search/category filtering, product customization, persistent cart, checkout, payment, confirmation, order lookup and status tracking.

## Operations
Authentication with role-based access, staff/admin dashboard, product CRUD, table activation and QR generation, promotion CRUD and order status management.

## Completion status
The local SQLite runner has a responsive customer ordering interface, QR validation, persistent cart, checkout, order persistence, tracking, staff authentication, dashboard and admin workflows. A separate Vercel/Supabase production path is being prepared; it requires an active Supabase project and Vercel environment configuration before it can be deployed or used with live data. Stripe sandbox activation requires Stripe test keys and a configured webhook.

## Repository publication
The repository is public source code. Local SQLite data, uploads, environment files, and installed dependencies are excluded. Configure staff accounts and provider secrets in the deployment environment.
