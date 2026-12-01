import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import QRCode from "qrcode";
import { calculateAvailableCups } from "./recipe-availability.mjs";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const branchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clients() {
  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !secretKey || !publishableKey) {
    throw Object.assign(new Error("Database service is not configured for this deployment. Configure the required Supabase environment variables."), { status: 503 });
  }
  const service = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const publicClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { service, publicClient };
}

function assertNoError(error) {
  if (!error) return;
  const missingRelation = error.code === "42P01" || error.code === "PGRST205";
  const status = missingRelation ? 503 : error.code === "23505" ? 409
    : ["P0001", "22P02", "22003", "22023", "23503", "23514"].includes(error.code) ? 400
      : 500;
  const message = missingRelation
    ? "The database schema is not initialized. Apply the existing Supabase migrations."
    : error.message;
  throw Object.assign(new Error(message), { status });
}

async function getOrder(service, id) {
  const { data: order, error } = await service.from("orders")
    .select("*, tables(table_number), branches(name)")
    .eq("id", id)
    .maybeSingle();
  assertNoError(error);
  if (!order) return null;
  const [{ data: items, error: itemsError }, { data: history, error: historyError }] = await Promise.all([
    service.from("order_items").select("*").eq("order_id", id).order("id"),
    service.from("order_status_history").select("status,changed_at").eq("order_id", id).order("changed_at"),
  ]);
  assertNoError(itemsError);
  assertNoError(historyError);
  return {
    ...order,
    table_number: order.tables?.table_number || null,
    branch_name: order.branches?.name || "",
    items,
    history,
  };
}

function requireBranchId(value) {
  if (typeof value !== "string" || !branchIdPattern.test(value)) {
    throw Object.assign(new Error("Select an active business branch"), { status: 400 });
  }
  return value;
}

async function requireActiveBranch(service, value) {
  const id = requireBranchId(value);
  const { data, error } = await service.from("branches")
    .select("id,name").eq("id", id).eq("is_active", true).maybeSingle();
  assertNoError(error);
  if (!data) throw Object.assign(new Error("The selected business branch is unavailable"), { status: 404 });
  return data;
}

async function cancelStripePayment(service, order) {
  const { data: payment, error } = await service.from("payments")
    .select("provider_reference").eq("order_id", order.id).eq("provider", "stripe")
    .not("provider_reference", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  assertNoError(error);
  if (!payment?.provider_reference) return;
  if (!process.env.STRIPE_SECRET_KEY) {
    throw Object.assign(new Error("Online payment cancellation is unavailable"), { status: 503 });
  }
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  try {
    const intent = await stripe.paymentIntents.retrieve(payment.provider_reference);
    if (intent.status === "succeeded" || intent.status === "processing") {
      throw Object.assign(new Error("Payment is still processing and cannot be cancelled yet"), { status: 409 });
    }
    if (intent.status !== "canceled") await stripe.paymentIntents.cancel(payment.provider_reference);
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error("The online payment could not be cancelled; please retry"), { status: 409 });
  }
}

async function requireStaff(request, allowedRoles) {
  const authorization = request.headers.get("authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token) throw Object.assign(new Error("Authentication required"), { status: 401 });
  const { service } = clients();
  const { data: userData, error: authError } = await service.auth.getUser(token);
  if (authError || !userData.user) throw Object.assign(new Error("Session expired"), { status: 401 });
  const { data: profile, error } = await service.from("staff_profiles")
    .select("display_name,roles(name)")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  assertNoError(error);
  const role = profile?.roles?.name;
  if (!role || !allowedRoles.includes(role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
  return { service, user: userData.user, profile, role };
}

async function validatePromotion(service, code, subtotal) {
  if (!code) return { discount: 0, promotion: null };
  if (!/^[a-z0-9_-]{1,32}$/i.test(code)) throw new Error("Invalid promotional code");
  const { data: promotion, error } = await service.from("promotions")
    .select("*").ilike("code", code).eq("active", true).maybeSingle();
  assertNoError(error);
  const now = Date.now();
  if (!promotion || (promotion.starts_at && Date.parse(promotion.starts_at) > now)
      || (promotion.expires_at && Date.parse(promotion.expires_at) <= now)) {
    throw new Error("Invalid or expired promotional code");
  }
  const rawDiscount = promotion.discount_type === "percent"
    ? subtotal * Number(promotion.discount_value) / 100
    : Number(promotion.discount_value);
  return { discount: Math.min(subtotal, Math.round(rawDiscount * 100) / 100), promotion };
}

async function handle(request) {
  const url = new URL(request.url);
  const route = (url.searchParams.get("route") || url.pathname.replace(/^\/api\/?/, "")).replace(/^\/+|\/+$/g, "");
  const method = request.method.toUpperCase();
  let body = {};
  if (method !== "GET" && method !== "HEAD" && route !== "payments/webhook") {
    try { body = await request.json(); }
    catch { return json({ error: "Request body must be valid JSON" }, 400); }
  }

  if (method === "GET" && route === "health") {
    try {
      const { service } = clients();
      const requiredTables = ["branches", "categories", "products", "product_sizes", "product_options",
        "tables", "promotions", "orders", "order_items", "payments", "order_status_history"];
      const checks = await Promise.all(requiredTables.map(table => service.from(table).select("id").limit(1)));
      for (const { error } of checks) assertNoError(error);
      return json({ ready: true });
    } catch (error) {
      console.error("API health check failed", error);
      const message = error.message.includes("not configured")
        ? error.message
        : error.message.includes("schema is not initialized")
          ? error.message
          : "The café database is unavailable. Check the Supabase connection and required migrations.";
      return json({ ready: false, error: message }, 503);
    }
  }

  const { service, publicClient } = clients();

  if (method === "GET" && route === "branches") {
    const { data, error } = await service.from("branches")
      .select("id,name,location").eq("is_active", true).order("name");
    assertNoError(error);
    return json(data);
  }

  if (method === "GET" && route === "categories") {
    const { data, error } = await service.from("categories").select("id,name,sort_order").order("sort_order").order("name");
    assertNoError(error);
    return json(data);
  }

  if (method === "GET" && route === "products") {
    const category = url.searchParams.get("category");
    const search = url.searchParams.get("search");
    const branchId = url.searchParams.get("branch_id");
    let query = service.from("products")
      .select("*,categories(name),product_sizes(*),product_options(*)")
      .order("featured", { ascending: false }).order("name");
    if (category) {
      const { data: categoryRow, error } = await service.from("categories").select("id").eq("name", category).maybeSingle();
      assertNoError(error);
      if (!categoryRow) return json([]);
      query = query.eq("category_id", categoryRow.id);
    }
    const safeSearch = (search || "").replace(/[^a-z0-9\s-]/gi, "").trim().slice(0, 80);
    if (safeSearch) query = query.or(`name.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
    const { data, error } = await query;
    assertNoError(error);
    const products = data.map(product => ({
      ...product,
      category: product.categories?.name || "",
      sizes: product.product_sizes || [],
      options: product.product_options || [],
    }));

    if (!branchId || products.length === 0) {
      return json(products.map(product => ({
        ...product,
        available_count: product.drink_id ? null : Number(product.stock),
      })));
    }

    const drinkIds = [...new Set(products.map(product => product.drink_id).filter(Boolean))];
    const branchPromise = requireActiveBranch(service, branchId);
    if (drinkIds.length === 0) {
      await branchPromise;
      return json(products.map(product => ({ ...product, available_count: Number(product.stock) })));
    }

    const [branch, recipeResult] = await Promise.all([
      branchPromise,
      service.from("recipe_items")
        .select("drink_id,ingredient_id,quantity").in("drink_id", drinkIds),
    ]);
    const { data: recipes, error: recipeError } = recipeResult;
    assertNoError(recipeError);
    const ingredientIds = [...new Set(recipes.map(item => item.ingredient_id))];
    if (ingredientIds.length === 0) {
      return json(products.map(product => ({
        ...product,
        available_count: product.drink_id ? null : Number(product.stock),
      })));
    }

    const { data: inventory, error: inventoryError } = await service.from("branch_inventory")
      .select("ingredient_id,current_stock")
      .eq("branch_id", branch.id)
      .in("ingredient_id", ingredientIds);
    assertNoError(inventoryError);
    const recipesByDrink = new Map();
    for (const item of recipes) {
      const drinkRecipe = recipesByDrink.get(item.drink_id) || [];
      drinkRecipe.push(item);
      recipesByDrink.set(item.drink_id, drinkRecipe);
    }
    return json(products.map(product => ({
      ...product,
      available_count: product.drink_id
        ? calculateAvailableCups(recipesByDrink.get(product.drink_id) || [], inventory)
        : Number(product.stock),
    })));
  }

  if (method === "GET" && route === "tables/validate") {
    const number = url.searchParams.get("number");
    const token = url.searchParams.get("token");
    if (!number || !token) return json({ valid: false, error: "Scan a valid table QR code or choose takeout" }, 400);
    const { data, error } = await service.from("tables")
      .select("id,table_number,name,active,qr_token,branch_id,branches(name,is_active)")
      .eq("table_number", number).eq("qr_token", token).maybeSingle();
    assertNoError(error);
    if (!data) return json({ valid: false, error: "Invalid table QR code" }, 404);
    if (!data.active || !data.branches?.is_active) {
      return json({ valid: false, error: "This table is not accepting orders" }, 410);
    }
    return json({ valid: true, table: { ...data, branch_name: data.branches.name } });
  }

  if (method === "GET" && route === "tables/qr") {
    const number = url.searchParams.get("number");
    const token = url.searchParams.get("token");
    if (!number || !token) return json({ error: "Scan a valid table QR code or choose takeout" }, 400);
    const { data: table, error } = await service.from("tables")
      .select("table_number,qr_token,active,branch_id,branches(name,is_active)")
      .eq("table_number", number).eq("qr_token", token).maybeSingle();
    assertNoError(error);
    if (!table) return json({ error: "Invalid table QR code" }, 404);
    if (!table.active || !table.branches?.is_active) return json({ error: "This table is not accepting orders" }, 410);
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
    if (!host) throw Object.assign(new Error("Cannot determine the application address to create the table QR code"), { status: 503 });
    const protocol = (request.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
    const target = new URL("/", `${protocol}://${host}`);
    target.searchParams.set("table", table.table_number);
    target.searchParams.set("token", table.qr_token);
    return json({
      table: table.table_number,
      branch_id: table.branch_id,
      branch_name: table.branches.name,
      dataUrl: await QRCode.toDataURL(target.href, { width: 300, margin: 1 }),
    });
  }

  if (method === "GET" && route === "promotions/validate") {
    const subtotal = Number(url.searchParams.get("subtotal"));
    if (!Number.isFinite(subtotal) || subtotal < 0) return json({ valid: false, error: "Invalid subtotal" }, 400);
    try {
      const result = await validatePromotion(service, url.searchParams.get("code"), subtotal);
      return json({ valid: true, discount: result.discount, code: result.promotion?.code });
    } catch (error) {
      return json({ valid: false, error: error.message }, 400);
    }
  }

  if (method === "POST" && route === "orders") {
    const { data: orderId, error } = await service.rpc("create_order", { p_payload: body });
    assertNoError(error);
    const order = await getOrder(service, orderId);
    return json(order, 201);
  }

  if (route === "orders" && method === "GET") {
    const { service: staffService } = await requireStaff(request, ["staff", "admin", "kitchen"]);
    const branch = await requireActiveBranch(staffService, url.searchParams.get("branch_id"));
    let query = staffService.from("orders")
      .select("id,order_number,status,payment_status,total,created_at,tables(table_number),order_items(id,name,quantity,customizations,special_instructions)");
    
    const statusFilter = url.searchParams.get("status");
    const tableFilter = url.searchParams.get("table");
    const paymentFilter = url.searchParams.get("payment_status");
    const searchQuery = url.searchParams.get("search");
    
    if (statusFilter) query = query.eq("status", statusFilter);
    query = query.eq("branch_id", branch.id);
    if (tableFilter) query = query.eq("tables.table_number", tableFilter);
    if (paymentFilter) query = query.eq("payment_status", paymentFilter);
    if (searchQuery) {
      const sanitized = searchQuery.trim().slice(0, 50);
      query = query.or(`order_number.ilike.%${sanitized}%,notes.ilike.%${sanitized}%`);
    }
    
    query = query.order("created_at", { ascending: false }).limit(100);
    const { data: orders, error } = await query;
    assertNoError(error);
    return json(orders.map(order => ({ ...order, table_number: order.tables?.table_number || null })));
  }

  if (route === "orders/bulk-accept" && method === "POST") {
    const { service: staffService, user, role } = await requireStaff(request, ["staff", "admin", "kitchen"]);
    if (role === "kitchen") return json({ error: "Kitchen staff cannot accept orders" }, 403);
    const branch = await requireActiveBranch(staffService, body.branchId);
    
    const orderIds = body.orderIds || [];
    if (!Array.isArray(orderIds) || orderIds.length === 0 || orderIds.length > 50) {
      return json({ error: "Provide 1 to 50 order IDs" }, 400);
    }
    
    const outcomes = await Promise.all(orderIds.map(async orderId => {
      try {
        const { data: order, error: fetchError } = await staffService.from("orders")
          .select("id,status,payment_status,branch_id").eq("id", orderId).eq("branch_id", branch.id).maybeSingle();
        assertNoError(fetchError);
        
        if (!order) {
          return { orderId, reason: "Order not found" };
        }
        
        if (order.status !== "pending") {
          return { orderId, reason: `Order is ${order.status}` };
        }
        
        const { error } = await staffService.rpc("set_order_status", {
          p_order_id: orderId, p_status: "accepted", p_actor: user.id,
        });
        
        if (error) {
          return { orderId, reason: error.message };
        }
        return { orderId };
      } catch (error) {
        return { orderId, reason: error.message };
      }
    }));
    const results = { accepted: [], failed: [] };
    for (const outcome of outcomes) {
      if (outcome.reason) results.failed.push({ orderId: outcome.orderId, reason: outcome.reason });
      else results.accepted.push(outcome.orderId);
    }

    return json(results);
  }

  const orderMatch = route.match(/^orders\/([0-9a-f-]{36})$/i);
  const cancelOrderMatch = route.match(/^orders\/([0-9a-f-]{36})\/cancel$/i);
  if (cancelOrderMatch && method === "POST") {
    const order = await getOrder(service, cancelOrderMatch[1]);
    if (!order) return json({ error: "Order not found" }, 404);
    if (order.status !== "pending") return json({ error: "Only pending orders can be cancelled" }, 409);
    if (order.payment_status === "paid") return json({ error: "A paid order cannot be cancelled" }, 409);
    await cancelStripePayment(service, order);
    const { error } = await service.rpc("cancel_unpaid_order", { p_order_id: order.id });
    assertNoError(error);
    return json(await getOrder(service, order.id));
  }
  if (orderMatch && method === "GET") {
    const order = await getOrder(service, orderMatch[1]);
    return order ? json(order) : json({ error: "Order not found" }, 404);
  }
  if (orderMatch && method === "PATCH") {
    const { service: staffService, user, role } = await requireStaff(request, ["staff", "admin", "kitchen"]);
    const branch = await requireActiveBranch(staffService, url.searchParams.get("branch_id"));
    const order = await getOrder(staffService, orderMatch[1]);
    if (!order || order.branch_id !== branch.id) return json({ error: "Order not found" }, 404);
    if (role === "kitchen" && !["preparing", "ready"].includes(body.status)) {
      return json({ error: "Kitchen staff can only update preparation status" }, 403);
    }
    if (["rejected", "cancelled"].includes(body.status)) {
      const transitions = {
        pending: ["accepted", "rejected", "cancelled"],
        accepted: ["preparing", "rejected", "cancelled"],
        preparing: ["ready"],
        ready: ["completed"],
      };
      if (!transitions[order.status]?.includes(body.status)) {
        return json({ error: `Cannot change order from ${order.status} to ${body.status}` }, 409);
      }
      if (order.payment_status === "paid" || order.payment_status === "pending") {
        return json({ error: "Orders with a paid or active payment cannot be rejected or cancelled" }, 409);
      }
      await cancelStripePayment(staffService, order);
      const { error: cancelError } = await staffService.rpc("cancel_unpaid_order", { p_order_id: order.id });
      assertNoError(cancelError);
      if (body.status === "rejected") {
        const { data: updated, error: updateError } = await staffService.from("orders")
          .update({ status: "rejected", updated_at: new Date().toISOString() })
          .eq("id", order.id).eq("status", "cancelled").select("id").maybeSingle();
        assertNoError(updateError);
        if (!updated) return json({ error: "Order status changed before rejection completed" }, 409);
        const { error: historyError } = await staffService.from("order_status_history")
          .insert({ order_id: order.id, status: "rejected", changed_by: user.id });
        assertNoError(historyError);
      }
      return json(await getOrder(staffService, order.id));
    }
    const { error } = await staffService.rpc("set_order_status", {
      p_order_id: orderMatch[1], p_status: body.status, p_actor: user.id,
    });
    assertNoError(error);
    return json(await getOrder(staffService, orderMatch[1]));
  }

  if (method === "POST" && route === "auth/login") {
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) return json({ error: "Email and password are required" }, 400);
    const { data, error } = await publicClient.auth.signInWithPassword({ email, password });
    if (error || !data.session) return json({ error: "Invalid credentials" }, 401);
    const { data: profile, error: profileError } = await service.from("staff_profiles")
      .select("display_name,roles(name)").eq("user_id", data.user.id).maybeSingle();
    assertNoError(profileError);
    if (!profile?.roles?.name) {
      await publicClient.auth.signOut();
      return json({ error: "This account is not authorized for staff access" }, 403);
    }
    return json({
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      user: { id: data.user.id, name: profile.display_name, email: data.user.email, role: profile.roles.name },
    });
  }

  if (method === "POST" && route === "auth/refresh") {
    const refreshToken = String(body.refreshToken || "");
    if (!refreshToken) return json({ error: "Refresh token is required" }, 400);
    const { data, error } = await publicClient.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data.session) return json({ error: "Session expired. Please sign in again." }, 401);
    const { data: profile, error: profileError } = await service.from("staff_profiles")
      .select("display_name,roles(name)").eq("user_id", data.user.id).maybeSingle();
    assertNoError(profileError);
    if (!profile?.roles?.name) return json({ error: "This account is not authorized for staff access" }, 403);
    return json({
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      user: { id: data.user.id, name: profile.display_name, email: data.user.email, role: profile.roles.name },
    });
  }

  if (method === "GET" && route === "payment-methods") {
    const configured = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PUBLISHABLE_KEY);
    return json({ cash: true, card: configured, digitalWallet: configured, publishableKey: configured ? process.env.STRIPE_PUBLISHABLE_KEY : null });
  }

  if (method === "POST" && route === "payments/create") {
    if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PUBLISHABLE_KEY) {
      return json({ error: "Online payment is not configured" }, 503);
    }
    const order = await getOrder(service, body.orderId);
    if (!order) return json({ error: "Order not found" }, 404);
    if (order.status !== "pending" || order.payment_status === "paid" || order.payment_method !== "card") {
      return json({ error: "This order is not awaiting card payment" }, 409);
    }
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    try {
      const intent = await stripe.paymentIntents.create({
        amount: Math.round(Number(order.total) * 100),
        currency: "php",
        automatic_payment_methods: { enabled: true },
        metadata: { orderId: order.id, orderNumber: order.order_number },
      }, { idempotencyKey: `order-${order.id}` });
      const { error } = await service.from("payments").upsert({
        order_id: order.id, provider: "stripe", provider_reference: intent.id,
        amount: order.total, status: intent.status,
      }, { onConflict: "provider_reference" });
      assertNoError(error);
      const { error: orderUpdateError } = await service.from("orders")
        .update({ payment_method: "stripe", payment_status: "pending", updated_at: new Date().toISOString() })
        .eq("id", order.id);
      assertNoError(orderUpdateError);
      return json({ clientSecret: intent.client_secret });
    } catch (error) {
      await service.rpc("cancel_unpaid_order", { p_order_id: order.id });
      throw error;
    }
  }

  if (method === "POST" && route === "payments/webhook") {
    if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET) return json({ error: "Stripe webhook is not configured" }, 503);
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const signature = request.headers.get("stripe-signature");
    if (!signature) return json({ error: "Missing Stripe signature" }, 400);
    let event;
    try {
      event = stripe.webhooks.constructEvent(await request.text(), signature, process.env.STRIPE_WEBHOOK_SECRET);
    } catch {
      return json({ error: "Invalid Stripe webhook signature" }, 400);
    }
    if (["payment_intent.succeeded", "payment_intent.payment_failed"].includes(event.type)) {
      const intent = event.data.object;
      const { error } = await service.rpc("record_stripe_event", {
        p_intent_id: intent.id, p_event_type: event.type, p_event: intent,
      });
      assertNoError(error);
    }
    return json({ received: true });
  }

  if (method === "GET" && route === "admin/dashboard") {
    const { service: staffService } = await requireStaff(request, ["staff", "admin", "kitchen"]);
    const branch = await requireActiveBranch(staffService, url.searchParams.get("branch_id"));
    const [{ count: totalOrders, error: orderError }, { count: activeOrders, error: activeError }, { data: paid, error: paidError }] = await Promise.all([
      staffService.from("orders").select("id", { count: "exact", head: true }).eq("branch_id", branch.id),
      staffService.from("orders").select("id", { count: "exact", head: true })
        .eq("branch_id", branch.id).in("status", ["pending", "accepted", "preparing"]),
      staffService.from("orders").select("total").eq("branch_id", branch.id).eq("payment_status", "paid"),
    ]);
    assertNoError(orderError); assertNoError(activeError); assertNoError(paidError);
    return json({ totalOrders, activeOrders, totalSales: paid.reduce((sum, row) => sum + Number(row.total), 0) });
  }

  if (route === "admin/branches" && method === "GET") {
    const { service: staffService } = await requireStaff(request, ["admin"]);
    const { data, error } = await staffService.from("branches")
      .select("id,name,location,is_active,created_at").order("name");
    assertNoError(error);
    return json(data);
  }
  if (route === "admin/branches" && method === "POST") {
    const { service: staffService } = await requireStaff(request, ["admin"]);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const location = typeof body.location === "string" ? body.location.trim() : "";
    if (!name || name.length > 120 || location.length > 500
      || (body.location !== undefined && typeof body.location !== "string")
      || (body.is_active !== undefined && typeof body.is_active !== "boolean")) {
      return json({ error: "Provide a branch name (up to 120 characters) and location (up to 500 characters)" }, 400);
    }
    const { data: existingBranches, error: branchesError } = await staffService.from("branches").select("name");
    assertNoError(branchesError);
    if (existingBranches.some(branch => branch.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      return json({ error: "A business branch with that name already exists" }, 409);
    }
    const { data, error } = await staffService.from("branches").insert({
      name, location: location || null, is_active: body.is_active ?? true,
    }).select("id,name,location,is_active,created_at").single();
    assertNoError(error);
    return json(data, 201);
  }
  const businessBranchMatch = route.match(/^admin\/branches\/([0-9a-f-]{36})$/i);
  if (businessBranchMatch && method === "PATCH") {
    const { service: staffService } = await requireStaff(request, ["admin"]);
    const update = {};
    for (const [source, target, limit] of [["name", "name", 120], ["location", "location", 500]]) {
      if (body[source] === undefined) continue;
      if (typeof body[source] !== "string" || (source === "name" && !body[source].trim())
        || body[source].trim().length > limit) {
        return json({ error: `${source} must be text with at most ${limit} characters${source === "name" ? " and cannot be empty" : ""}` }, 400);
      }
      update[target] = body[source].trim() || null;
    }
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== "boolean") return json({ error: "is_active must be a boolean" }, 400);
      update.is_active = body.is_active;
    }
    if (Object.keys(update).length === 0) return json({ error: "Provide at least one branch field to update" }, 400);
    if (update.name !== undefined) {
      const { data: existingBranches, error: branchesError } = await staffService.from("branches")
        .select("id,name").neq("id", businessBranchMatch[1]);
      assertNoError(branchesError);
      if (existingBranches.some(branch => branch.name.toLocaleLowerCase() === update.name.toLocaleLowerCase())) {
        return json({ error: "A business branch with that name already exists" }, 409);
      }
    }
    const { data, error } = await staffService.from("branches").update(update)
      .eq("id", businessBranchMatch[1])
      .select("id,name,location,is_active,created_at").maybeSingle();
    assertNoError(error);
    return data ? json(data) : json({ error: "Branch not found" }, 404);
  }

  if (route === "admin/tables" && method === "GET") {
    const { service: staffService } = await requireStaff(request, ["admin", "staff"]);
    const branch = await requireActiveBranch(staffService, url.searchParams.get("branch_id"));
    const { data, error } = await staffService.from("tables")
      .select("*").eq("branch_id", branch.id).order("table_number");
    assertNoError(error);
    return json(data);
  }
  if (route === "admin/tables" && method === "POST") {
    const { service: staffService } = await requireStaff(request, ["admin"]);
    const branch = await requireActiveBranch(staffService, body.branchId);
    if (!String(body.tableNumber || "").trim()) return json({ error: "Table number is required" }, 400);
    const { data, error } = await staffService.from("tables").insert({
      table_number: String(body.tableNumber).trim(), name: body.name || "", branch_id: branch.id,
      active: body.active !== false,
    }).select("*").single();
    assertNoError(error);
    return json(data, 201);
  }

  const tableMatch = route.match(/^admin\/tables\/(\d+)$/);
  if (tableMatch && method === "PATCH") {
    const { service: staffService } = await requireStaff(request, ["admin", "staff"]);
    const branch = await requireActiveBranch(staffService, url.searchParams.get("branch_id"));
    const update = {};
    if (body.tableNumber !== undefined) {
      update.table_number = String(body.tableNumber).trim();
      if (!update.table_number) return json({ error: "Table number is required" }, 400);
    }
    if (body.name !== undefined) update.name = String(body.name);
    if (body.active !== undefined) update.active = Boolean(body.active);
    const { data, error } = await staffService.from("tables").update(update)
      .eq("id", Number(tableMatch[1])).eq("branch_id", branch.id).select("*").maybeSingle();
    assertNoError(error);
    return data ? json(data) : json({ error: "Table not found" }, 404);
  }

  if (route === "admin/products" && method === "POST") {
    const { service: staffService } = await requireStaff(request, ["admin", "staff"]);
    if (Object.prototype.hasOwnProperty.call(body, "stock")) {
      return json({ error: "Stock is managed by the inventory system" }, 400);
    }
    const { data: category, error: categoryError } = await staffService.from("categories").select("id").eq("name", body.category).maybeSingle();
    assertNoError(categoryError);
    if (!category || !String(body.name || "").trim() || !Number.isFinite(Number(body.price)) || Number(body.price) < 0) {
      return json({ error: "Valid category, product name and non-negative price are required" }, 400);
    }
    const { data, error } = await staffService.from("products").insert({
      name: String(body.name).trim(), description: body.description || "", category_id: category.id,
      price: Number(body.price), image_url: body.imageUrl || null, available: body.available !== false,
      featured: Boolean(body.featured),
    }).select("*").single();
    assertNoError(error);
    return json(data, 201);
  }
  const productMatch = route.match(/^admin\/products\/(\d+)$/);
  if (productMatch && method === "PATCH") {
    const { service: staffService } = await requireStaff(request, ["admin", "staff"]);
    if (Object.prototype.hasOwnProperty.call(body, "stock")) {
      return json({ error: "Stock is managed by the inventory system" }, 400);
    }
    const update = {};
    if (body.name !== undefined) {
      update.name = String(body.name).trim();
      if (!update.name) return json({ error: "Product name is required" }, 400);
    }
    for (const [source, target] of [["description","description"],["imageUrl","image_url"]]) {
      if (body[source] !== undefined) update[target] = String(body[source]);
    }
    for (const field of ["available", "featured"]) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== "boolean") return json({ error: `${field} must be a boolean` }, 400);
        update[field] = body[field];
      }
    }
    if (body.price !== undefined) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) return json({ error: "Price must be a non-negative number" }, 400);
      update.price = price;
    }
    if (body.category) {
      const { data: category, error } = await staffService.from("categories").select("id").eq("name", body.category).maybeSingle();
      assertNoError(error);
      if (!category) return json({ error: "Category not found" }, 400);
      update.category_id = category.id;
    }
    const { data, error } = await staffService.from("products").update(update)
      .eq("id", Number(productMatch[1])).select("*").maybeSingle();
    assertNoError(error);
    return data ? json(data) : json({ error: "Product not found" }, 404);
  }
  if (productMatch && method === "DELETE") {
    const { service: staffService } = await requireStaff(request, ["admin"]);
    const { data, error } = await staffService.from("products").update({ available: false })
      .eq("id", Number(productMatch[1])).select("id").maybeSingle();
    assertNoError(error);
    return data ? json({ deleted: true }) : json({ error: "Product not found" }, 404);
  }

  if (route === "admin/promotions" && method === "GET") {
    const { service: staffService } = await requireStaff(request, ["admin", "staff"]);
    const { data, error } = await staffService.from("promotions").select("*").order("expires_at", { ascending: false });
    assertNoError(error);
    return json(data);
  }
  if (route === "admin/promotions" && method === "POST") {
    const { service: staffService } = await requireStaff(request, ["admin"]);
    const code = String(body.code || "").trim().toUpperCase();
    const discountValue = Number(body.discountValue);
    const startsAt = body.startsAt ? Date.parse(body.startsAt) : null;
    const expiresAt = body.expiresAt ? Date.parse(body.expiresAt) : null;
    if (!/^[A-Z0-9_-]{1,32}$/.test(code) || !["percent", "fixed"].includes(body.discountType)
      || !Number.isFinite(discountValue) || discountValue < 0
      || (body.discountType === "percent" && discountValue > 100)
      || (body.startsAt && !Number.isFinite(startsAt)) || (body.expiresAt && !Number.isFinite(expiresAt))
      || (expiresAt !== null && expiresAt <= Date.now())
      || (startsAt !== null && expiresAt !== null && startsAt >= expiresAt)) {
      return json({ error: "Valid code, discount type and non-negative value are required" }, 400);
    }
    const { data: existing, error: existingError } = await staffService.from("promotions")
      .select("id").eq("code", code).maybeSingle();
    assertNoError(existingError);
    if (existing) return json({ error: "Promotion code already exists" }, 409);
    const { data, error } = await staffService.from("promotions").insert({
      code, description: body.description || "", discount_type: body.discountType,
      discount_value: discountValue, starts_at: startsAt === null ? null : new Date(startsAt).toISOString(),
      expires_at: expiresAt === null ? null : new Date(expiresAt).toISOString(), active: body.active !== false,
    }).select("*").single();
    assertNoError(error);
    return json(data, 201);
  }

  if (route === "admin/qr" && method === "GET") {
    const { service: staffService } = await requireStaff(request, ["admin", "staff"]);
    const branch = await requireActiveBranch(staffService, url.searchParams.get("branch_id"));
    const tableNumber = url.searchParams.get("tableNumber");
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
    const protocol = request.headers.get("x-forwarded-proto") || "https";
    if (!host) throw new Error("Cannot determine public application URL");
    const baseUrl = `${protocol}://${host}`;
    
    if (tableNumber) {
      const { data: table, error } = await staffService.from("tables")
        .select("table_number,qr_token,name").eq("table_number", tableNumber)
        .eq("branch_id", branch.id).eq("active", true).maybeSingle();
      assertNoError(error);
      if (!table) return json({ error: "Table not found" }, 404);
      const target = `${baseUrl}/?table=${encodeURIComponent(table.table_number)}&token=${encodeURIComponent(table.qr_token)}`;
      return json({
        table: table.table_number,
        name: table.name,
        dataUrl: await QRCode.toDataURL(target, { width: 300, margin: 1 })
      });
    }
    
    const { data: tables, error } = await staffService.from("tables")
      .select("table_number,qr_token").eq("active", true).eq("branch_id", branch.id);
    assertNoError(error);
    const codes = await Promise.all(tables.map(async table => {
      const target = `${baseUrl}/?table=${encodeURIComponent(table.table_number)}&token=${encodeURIComponent(table.qr_token)}`;
      return { table: table.table_number, dataUrl: await QRCode.toDataURL(target, { width: 300, margin: 1 }) };
    }));
    return json(codes);
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request) {
    try {
      return await handle(request);
    } catch (error) {
      console.error("API request failed", error);
      return json({ error: error.message || "Internal server error" }, error.status || 500);
    }
  },
};
