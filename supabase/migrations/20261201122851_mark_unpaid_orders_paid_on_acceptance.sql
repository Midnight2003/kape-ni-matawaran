create or replace function public.set_order_status(p_order_id uuid, p_status text, p_actor uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_current text;
begin
  select status into v_current from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not (
    (v_current = 'pending' and p_status in ('accepted', 'rejected', 'cancelled'))
    or (v_current = 'accepted' and p_status in ('preparing', 'rejected', 'cancelled'))
    or (v_current = 'preparing' and p_status = 'ready')
    or (v_current = 'ready' and p_status = 'completed')
  ) then raise exception 'Invalid order status transition'; end if;
  update public.orders
  set status = p_status,
      payment_status = case
        when p_status = 'accepted' and payment_status = 'unpaid' and payment_method = 'cash' then 'paid'
        else payment_status
      end,
      updated_at = now()
  where id = p_order_id;
  insert into public.order_status_history (order_id, status, changed_by)
  values (p_order_id, p_status, p_actor);
end;
$$;

revoke all on function public.set_order_status(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.set_order_status(uuid, text, uuid) to service_role;
