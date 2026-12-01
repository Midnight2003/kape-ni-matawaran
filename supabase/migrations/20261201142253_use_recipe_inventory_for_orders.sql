CREATE OR REPLACE FUNCTION public.create_order(p_payload jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
  v_order_type text := lower(coalesce(p_payload->>'orderType', ''));
  v_order_id uuid;
  v_order_number text;
  v_table_id bigint;
  v_branch_id uuid;
  v_requested_branch_id uuid;
  v_product record;
  v_size record;
  v_option record;
  v_drink_active boolean;
  v_recipe_count integer;
  v_invalid_recipe_count integer;
  v_missing_inventory_count integer;
  v_available_cups integer;
  v_requested_by_ingredient jsonb := '{}'::jsonb;
  v_requested_from_ingredient numeric;
  v_requested_by_product jsonb := '{}'::jsonb;
  v_requested_from_product integer;
  v_recipe record;
  v_item jsonb;
  v_option_id bigint;
  v_quantity integer;
  v_unit_price numeric(12,2);
  v_subtotal numeric(12,2) := 0;
  v_discount numeric(12,2) := 0;
  v_total numeric(12,2);
  v_promo public.promotions%rowtype;
  v_customizations jsonb;
  v_addons jsonb;
  v_normalized_items jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(jsonb_typeof(p_payload->'items'), '') <> 'array' THEN
    RAISE EXCEPTION 'At least one item is required';
  END IF;
  IF jsonb_array_length(p_payload->'items') = 0 THEN
    RAISE EXCEPTION 'At least one item is required';
  END IF;

  IF v_order_type NOT IN ('dine-in', 'takeout') THEN
    RAISE EXCEPTION 'Invalid order type';
  END IF;

  IF nullif(p_payload->>'branchId', '') IS NOT NULL THEN
    v_requested_branch_id := (p_payload->>'branchId')::uuid;
  END IF;

  IF v_order_type = 'dine-in' THEN
    SELECT t.id, t.branch_id INTO v_table_id, v_branch_id
    FROM public.tables t
    JOIN public.branches b ON b.id = t.branch_id
    WHERE t.table_number = p_payload->>'tableNumber'
      AND t.qr_token = (p_payload->>'tableToken')::uuid
      AND t.active = true
      AND b.is_active = true
    FOR UPDATE OF t;
    IF v_table_id IS NULL THEN
      RAISE EXCEPTION 'Invalid or inactive table QR code';
    END IF;
    IF v_requested_branch_id IS NOT NULL AND v_requested_branch_id <> v_branch_id THEN
      RAISE EXCEPTION 'The selected branch does not match this table QR code';
    END IF;
  ELSE
    SELECT id INTO v_branch_id
    FROM public.branches
    WHERE id = v_requested_branch_id AND is_active = true;
    IF v_branch_id IS NULL THEN
      RAISE EXCEPTION 'Select an active branch for takeout';
    END IF;
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_payload->'items')
  LOOP
    IF coalesce(v_item->>'quantity', '') !~ '^[1-9][0-9]*$' THEN
      RAISE EXCEPTION 'Invalid item quantity';
    END IF;
    v_quantity := (v_item->>'quantity')::integer;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = (v_item->>'productId')::bigint
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found'; END IF;
    IF NOT v_product.available THEN RAISE EXCEPTION '% is unavailable', v_product.name; END IF;
    IF v_product.drink_id IS NULL THEN
      v_requested_from_product := coalesce(
        (v_requested_by_product->>(v_product.id::text))::integer,
        0
      );
      IF coalesce(v_product.stock, 0) - v_requested_from_product < v_quantity THEN
        RAISE EXCEPTION '% has only % unit(s) available',
          v_product.name, greatest(0, coalesce(v_product.stock, 0) - v_requested_from_product);
      END IF;
      v_requested_by_product := jsonb_set(
        v_requested_by_product,
        ARRAY[v_product.id::text],
        to_jsonb(v_requested_from_product + v_quantity),
        true
      );
    ELSE
      SELECT is_active INTO v_drink_active
      FROM public.drinks
      WHERE id = v_product.drink_id
      FOR SHARE;
      IF NOT FOUND OR NOT v_drink_active THEN
        RAISE EXCEPTION '% is unavailable', v_product.name;
      END IF;

      SELECT count(*)::integer,
        count(*) FILTER (WHERE quantity <= 0)::integer
      INTO v_recipe_count, v_invalid_recipe_count
      FROM public.recipe_items
      WHERE drink_id = v_product.drink_id;
      IF v_recipe_count = 0 OR v_invalid_recipe_count > 0 THEN
        RAISE EXCEPTION 'A valid recipe is not configured for %', v_product.name;
      END IF;

      SELECT count(*)::integer INTO v_missing_inventory_count
      FROM (
        SELECT DISTINCT ingredient_id
        FROM public.recipe_items
        WHERE drink_id = v_product.drink_id
      ) recipe
      LEFT JOIN public.branch_inventory inventory
        ON inventory.branch_id = v_branch_id
       AND inventory.ingredient_id = recipe.ingredient_id
      WHERE inventory.id IS NULL;
      IF v_missing_inventory_count > 0 THEN
        RAISE EXCEPTION 'Branch inventory is not configured for %', v_product.name;
      END IF;

      PERFORM 1
      FROM public.branch_inventory inventory
      JOIN public.recipe_items recipe ON recipe.ingredient_id = inventory.ingredient_id
      WHERE inventory.branch_id = v_branch_id
        AND recipe.drink_id = v_product.drink_id
      ORDER BY inventory.ingredient_id
      FOR UPDATE OF inventory;

      SELECT min(floor(
        (inventory.current_stock - coalesce(
          (v_requested_by_ingredient->>recipe.ingredient_id::text)::numeric,
          0
        )) / recipe.required_quantity
      ))::integer
      INTO v_available_cups
      FROM (
        SELECT ingredient_id, sum(quantity) AS required_quantity
        FROM public.recipe_items
        WHERE drink_id = v_product.drink_id
        GROUP BY ingredient_id
      ) recipe
      JOIN public.branch_inventory inventory
        ON inventory.branch_id = v_branch_id
       AND inventory.ingredient_id = recipe.ingredient_id;

      IF v_available_cups < v_quantity THEN
        RAISE EXCEPTION '% has only % cup(s) available',
          v_product.name, greatest(0, v_available_cups);
      END IF;
      FOR v_recipe IN
        SELECT ingredient_id, sum(quantity) AS required_quantity
        FROM public.recipe_items
        WHERE drink_id = v_product.drink_id
        GROUP BY ingredient_id
      LOOP
        v_requested_from_ingredient := coalesce(
          (v_requested_by_ingredient->>v_recipe.ingredient_id::text)::numeric,
          0
        );
        v_requested_by_ingredient := jsonb_set(
          v_requested_by_ingredient,
          ARRAY[v_recipe.ingredient_id::text],
          to_jsonb(v_requested_from_ingredient + v_recipe.required_quantity * v_quantity),
          true
        );
      END LOOP;
    END IF;

    v_unit_price := v_product.price;
    v_customizations := '{}'::jsonb;
    IF nullif(v_item->>'sizeId', '') IS NOT NULL THEN
      SELECT * INTO v_size FROM public.product_sizes
      WHERE id = (v_item->>'sizeId')::bigint AND product_id = v_product.id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Invalid product size'; END IF;
      v_unit_price := v_unit_price + v_size.price_adjustment;
      v_customizations := v_customizations || jsonb_build_object('size', v_size.name);
    END IF;
    v_customizations := v_customizations || jsonb_build_object('temperature', nullif(v_item->>'temperature', ''));
    v_addons := '[]'::jsonb;
    IF jsonb_typeof(v_item->'addOnIds') = 'array' THEN
      FOR v_option_id IN SELECT value::text::bigint FROM jsonb_array_elements(v_item->'addOnIds')
      LOOP
        SELECT * INTO v_option FROM public.product_options
        WHERE id = v_option_id AND product_id = v_product.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid product add-on'; END IF;
        v_unit_price := v_unit_price + v_option.price;
        v_addons := v_addons || jsonb_build_array(
          jsonb_build_object('id', v_option.id, 'name', v_option.name, 'price', v_option.price)
        );
      END LOOP;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.product_options required_option
      WHERE required_option.product_id = v_product.id
        AND required_option.required = true
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(coalesce(v_item->'addOnIds', '[]'::jsonb)) selected(id)
          WHERE selected.id::bigint = required_option.id
        )
    ) THEN
      RAISE EXCEPTION 'Select all required add-ons for %', v_product.name;
    END IF;
    v_customizations := v_customizations || jsonb_build_object('addOns', v_addons);
    v_subtotal := v_subtotal + v_unit_price * v_quantity;

    v_normalized_items := v_normalized_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product.id,
      'name', v_product.name,
      'quantity', v_quantity,
      'unit_price', v_unit_price,
      'customizations', v_customizations,
      'special_instructions', left(coalesce(v_item->>'specialInstructions', ''), 500)
    ));
  END LOOP;

  IF coalesce(p_payload->>'promoCode', '') <> '' THEN
    SELECT * INTO v_promo FROM public.promotions
    WHERE upper(code) = upper(p_payload->>'promoCode') AND active = true
      AND (starts_at IS NULL OR starts_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired promotional code'; END IF;
    v_discount := CASE WHEN v_promo.discount_type = 'percent'
      THEN round(v_subtotal * v_promo.discount_value / 100, 2)
      ELSE v_promo.discount_value END;
    v_discount := least(v_subtotal, v_discount);
  END IF;

  v_total := greatest(0, v_subtotal - v_discount);
  v_order_id := gen_random_uuid();
  v_order_number := 'BR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.orders (id, order_number, table_id, branch_id, order_type, service_type, status, payment_status,
    payment_method, subtotal, discount, total, notes)
  VALUES (v_order_id, v_order_number, v_table_id, v_branch_id, v_order_type,
    left(coalesce(p_payload->>'serviceType', 'counter'), 80), 'pending', 'unpaid',
    left(coalesce(p_payload->>'paymentMethod', 'cash'), 40), v_subtotal, v_discount, v_total,
    left(coalesce(p_payload->>'notes', ''), 1000));

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_normalized_items)
  LOOP
    INSERT INTO public.order_items (order_id, product_id, name, quantity, unit_price, customizations, special_instructions)
    VALUES (v_order_id, (v_item->>'product_id')::bigint, v_item->>'name', (v_item->>'quantity')::integer,
      (v_item->>'unit_price')::numeric, v_item->'customizations', v_item->>'special_instructions');
  END LOOP;
  INSERT INTO public.order_status_history (order_id, status) VALUES (v_order_id, 'pending');
  IF v_discount > 0 THEN
    INSERT INTO public.payments (order_id, provider, amount, status)
    VALUES (v_order_id, 'promotion', v_discount, 'applied');
  END IF;
  RETURN v_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_unpaid_order(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%rowtype;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Paid order cannot be cancelled automatically';
  END IF;
  IF v_order.status <> 'cancelled' THEN
    UPDATE public.orders
    SET status = 'cancelled', payment_status = 'failed', updated_at = now()
    WHERE id = p_order_id;
    INSERT INTO public.order_status_history (order_id, status)
    VALUES (p_order_id, 'cancelled');
  END IF;
END;
$$;