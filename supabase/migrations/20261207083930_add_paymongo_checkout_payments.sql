create unique index if not exists payments_one_active_paymongo_per_order
  on public.payments (order_id)
  where provider = 'paymongo' and status = 'active';

create or replace function public.record_paymongo_event(p_checkout_session_id text, p_event jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_envelope jsonb;
  v_delivery jsonb;
  v_session jsonb;
  v_event_type text;
  v_payment public.payments%rowtype;
  v_order public.orders%rowtype;
  v_expected_minor bigint;
  v_received_minor bigint;
  v_currency text;
  v_reference text;
begin
  v_envelope := case
    when p_event ? 'type' then p_event
    else coalesce(p_event->'data', p_event)
  end;
  v_delivery := case
    when v_envelope->>'type' = 'send.webhook' then v_envelope->'data'
    else v_envelope
  end;
  v_event_type := coalesce(v_delivery->>'type', v_delivery->'attributes'->>'type');
  if v_event_type is distinct from 'checkout_session.payment.paid' then
    return;
  end if;

  v_session := coalesce(v_delivery->'data', v_delivery->'attributes'->'data');
  if v_session->>'id' is distinct from p_checkout_session_id then
    raise exception 'Checkout session reference does not match webhook';
  end if;

  select * into v_payment
  from public.payments
  where provider = 'paymongo' and provider_reference = p_checkout_session_id
  for update;
  if not found then
    raise exception 'PayMongo checkout session not found';
  end if;
  if v_payment.status = 'paid' then
    return;
  end if;

  select * into v_order
  from public.orders
  where id = v_payment.order_id
  for update;
  if not found then
    raise exception 'PayMongo order not found';
  end if;
  if v_order.payment_method <> 'paymongo' then
    raise exception 'Order is not configured for PayMongo';
  end if;

  v_reference := v_session->'attributes'->>'reference_number';
  if v_reference is distinct from v_order.id::text then
    raise exception 'PayMongo order reference does not match';
  end if;

  select (payment->'attributes'->>'amount')::bigint,
    upper(payment->'attributes'->>'currency')
  into v_received_minor, v_currency
  from jsonb_array_elements(coalesce(v_session #> '{attributes,payments}', '[]'::jsonb)) as entries(payment)
  where lower(payment->'attributes'->>'status') = 'paid'
  limit 1;

  v_expected_minor := round(v_order.total * 100)::bigint;
  if v_received_minor is distinct from v_expected_minor or v_currency is distinct from 'PHP' then
    raise exception 'PayMongo payment amount or currency does not match order';
  end if;

  update public.payments
  set status = 'paid', raw_response = p_event, updated_at = now()
  where id = v_payment.id;
  update public.orders
  set payment_status = 'paid', payment_method = 'paymongo', updated_at = now()
  where id = v_order.id;
end;
$$;

revoke all on function public.record_paymongo_event(text, jsonb) from public, anon, authenticated;
grant execute on function public.record_paymongo_event(text, jsonb) to service_role;