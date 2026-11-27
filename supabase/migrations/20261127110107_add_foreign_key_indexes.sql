create index if not exists orders_table_id_idx on public.orders (table_id);
create index if not exists order_items_product_id_idx on public.order_items (product_id);
create index if not exists order_status_history_changed_by_idx on public.order_status_history (changed_by);
create index if not exists payments_order_id_idx on public.payments (order_id);
create index if not exists staff_profiles_role_id_idx on public.staff_profiles (role_id);