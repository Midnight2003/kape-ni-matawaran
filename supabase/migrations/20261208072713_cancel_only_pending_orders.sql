CREATE OR REPLACE FUNCTION public.cancel_unpaid_order(p_order_id uuid, p_expected_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%rowtype;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF p_expected_status IS NULL
    OR p_expected_status NOT IN ('pending', 'accepted')
    OR v_order.status IS DISTINCT FROM p_expected_status THEN
    RAISE EXCEPTION 'Order status changed before cancellation';
  END IF;
  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Paid order cannot be cancelled automatically';
  END IF;

  UPDATE public.orders
  SET status = 'cancelled', payment_status = 'failed', updated_at = now()
  WHERE id = p_order_id;
  INSERT INTO public.order_status_history (order_id, status)
  VALUES (p_order_id, 'cancelled');
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_unpaid_order(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM public.cancel_unpaid_order(p_order_id, 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_unpaid_order(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unpaid_order(uuid, text) TO service_role;