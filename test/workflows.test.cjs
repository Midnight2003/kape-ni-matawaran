const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { after, before, test } = require("node:test");

const root = path.resolve(__dirname, "..");
const adminEmail = "workflow-test@example.local";
const adminPassword = "Workflow-Test-Password-2026!";
let tempDirectory;
let dbPath;
let baseUrl;
let server;
let db;
let authorization;
let tableToken;
let requiredAddonId;
let sizeId;

async function freePort() {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function request(route, options = {}) {
  const response = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(authorization ? { authorization } : {}),
      ...options.headers,
    },
  });
  return { status: response.status, body: await response.json() };
}

async function createTakeoutOrder(productId, quantity = 1) {
  return request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      orderType: "takeout",
      paymentMethod: "cash",
      items: [{ productId, quantity }],
    }),
  });
}

before(async () => {
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "kape-workflow-test-"));
  dbPath = path.join(tempDirectory, "test.sqlite");
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [path.join(root, "local-server.cjs")], {
    cwd: root,
    env: {
      ...process.env,
      ADMIN_EMAIL: adminEmail,
      ADMIN_PASSWORD: adminPassword,
      KAPE_DB_PATH: dbPath,
      PORT: String(port),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });

  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (server.exitCode !== null) throw new Error("Local server exited before starting");
    try {
      const response = await fetch(`${baseUrl}/api/categories`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!ready) throw new Error("Local server did not become ready");

  db = new DatabaseSync(dbPath);
  const table = db.prepare("SELECT qr_token FROM tables WHERE table_number='05'").get();
  tableToken = table.qr_token;
  const addon = db.prepare("INSERT INTO product_options (product_id,name,price,required) VALUES (1,'Oat milk',0.75,1)")
    .run();
  requiredAddonId = Number(addon.lastInsertRowid);
  const size = db.prepare("INSERT INTO product_sizes (product_id,name,price_adjustment) VALUES (1,'Large',1)")
    .run();
  sizeId = Number(size.lastInsertRowid);

  const login = await request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  assert.equal(login.status, 200);
  authorization = `Bearer ${login.body.token}`;
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  if (db) db.close();
  if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
});

test("health and table QR endpoints report database readiness and active table QR data", async () => {
  const health = await request("/api/health");
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { ready: true });

  const qr = await request(`/api/tables/qr?number=05&token=${encodeURIComponent(tableToken)}`);
  assert.equal(qr.status, 200);
  assert.equal(qr.body.table, "05");
  assert.match(qr.body.dataUrl, /^data:image\/png;base64,/);

  const invalid = await request("/api/tables/qr?number=05&token=not-a-table-token");
  assert.equal(invalid.status, 404);
});

test("dine-in requires the exact active table QR token", async () => {
  const missingToken = await request("/api/tables/validate?number=05");
  assert.equal(missingToken.status, 404);
  assert.equal(missingToken.body.valid, false);

  const validToken = await request(`/api/tables/validate?number=05&token=${encodeURIComponent(tableToken)}`);
  assert.equal(validToken.status, 200);
  assert.equal(validToken.body.valid, true);

  const invalidToken = await request("/api/tables/validate?number=05&token=not-a-table-token");
  assert.equal(invalidToken.status, 404);

  const table = db.prepare("SELECT id FROM tables WHERE table_number='05'").get();
  const deactivated = await request(`/api/admin/tables/${table.id}`, {
    method: "PATCH",
    body: JSON.stringify({ active: false }),
  });
  assert.equal(deactivated.status, 200);
  const inactive = await request(`/api/tables/validate?number=05&token=${encodeURIComponent(tableToken)}`);
  assert.equal(inactive.status, 410);
  assert.equal(inactive.body.valid, false);
  const inactiveQr = await request(`/api/tables/qr?number=05&token=${encodeURIComponent(tableToken)}`);
  assert.equal(inactiveQr.status, 410);
  await request(`/api/admin/tables/${table.id}`, {
    method: "PATCH",
    body: JSON.stringify({ active: true }),
  });

  const missingTokenOrder = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      orderType: "dine-in",
      tableNumber: "05",
      paymentMethod: "cash",
      items: [{ productId: 2, quantity: 1 }],
    }),
  });
  assert.equal(missingTokenOrder.status, 400);
});

test("order creation enforces required add-ons and prices customizations on the server", async () => {
  const initialStock = db.prepare("SELECT stock FROM products WHERE id=1").get().stock;
  const rejected = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      orderType: "dine-in",
      tableNumber: "05",
      tableToken,
      paymentMethod: "cash",
      items: [{ productId: 1, quantity: 2, sizeId, addOnIds: [] }],
    }),
  });
  assert.equal(rejected.status, 400);
  assert.match(rejected.body.error, /required add-ons/i);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock, initialStock);

  const accepted = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      orderType: "dine-in",
      tableNumber: "05",
      tableToken,
      paymentMethod: "cash",
      items: [{ productId: 1, quantity: 2, sizeId, addOnIds: [requiredAddonId], temperature: "Iced" }],
    }),
  });
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.subtotal, 12.5);
  assert.equal(accepted.body.total, 12.5);
  assert.equal(accepted.body.items[0].unit_price, 6.25);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock, initialStock - 2);
});

test("stock validation aggregates duplicate product lines before reserving inventory", async () => {
  const initialStock = db.prepare("SELECT stock FROM products WHERE id=4").get().stock;
  const response = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      orderType: "takeout",
      paymentMethod: "cash",
      items: [{ productId: 4, quantity: 16 }, { productId: 4, quantity: 15 }],
    }),
  });
  assert.equal(response.status, 400);
  assert.match(response.body.error, /out of stock/i);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=4").get().stock, initialStock);
});

test("accepting a cash order marks it paid without settling card payments", async () => {
  const created = await createTakeoutOrder(2);
  assert.equal(created.status, 201);
  assert.equal(created.body.payment_status, "unpaid");

  const skipped = await request(`/api/orders/${created.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "ready" }),
  });
  assert.equal(skipped.status, 409);

  const accepted = await request(`/api/orders/${created.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "accepted" }),
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.status, "accepted");
  assert.equal(accepted.body.payment_status, "paid");

  const pendingPayment = await createTakeoutOrder(2);
  db.prepare("UPDATE orders SET payment_status='pending' WHERE id=?").run(pendingPayment.body.id);
  const acceptedWithPendingPayment = await request(`/api/orders/${pendingPayment.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "accepted" }),
  });
  assert.equal(acceptedWithPendingPayment.status, 200);
  assert.equal(acceptedWithPendingPayment.body.payment_status, "pending");

  const unpaidCard = await createTakeoutOrder(2);
  db.prepare("UPDATE orders SET payment_method='stripe' WHERE id=?").run(unpaidCard.body.id);
  const acceptedWithUnpaidCard = await request(`/api/orders/${unpaidCard.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "accepted" }),
  });
  assert.equal(acceptedWithUnpaidCard.status, 200);
  assert.equal(acceptedWithUnpaidCard.body.payment_status, "unpaid");
});

test("rejecting an unpaid order returns its reserved stock", async () => {
  const beforeStock = db.prepare("SELECT stock FROM products WHERE id=3").get().stock;
  const created = await createTakeoutOrder(3, 3);
  assert.equal(created.status, 201);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=3").get().stock, beforeStock - 3);

  const rejected = await request(`/api/orders/${created.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "rejected" }),
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.status, "rejected");
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=3").get().stock, beforeStock);
});

test("cancelling an unpaid order restores its reserved stock", async () => {
  const beforeStock = db.prepare("SELECT stock FROM products WHERE id=2").get().stock;
  const created = await createTakeoutOrder(2, 2);
  assert.equal(created.status, 201);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=2").get().stock, beforeStock - 2);

  const cancelled = await request(`/api/orders/${created.body.id}/cancel`, { method: "POST" });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.status, "cancelled");
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=2").get().stock, beforeStock);
});

test("health reports a clear error when a required database table is missing", async () => {
  db.exec("DROP TABLE order_status_history");
  const health = await request("/api/health");
  assert.equal(health.status, 503);
  assert.equal(health.body.ready, false);
  assert.match(health.body.error, /database is unavailable or missing required tables/i);
});

test("admins can create, edit, list, and deactivate business locations", async () => {
  const unauthenticated = await request("/api/admin/branches", { headers: { authorization: "" } });
  assert.equal(unauthenticated.status, 401);

  const initial = await request("/api/admin/branches");
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body, []);

  const invalid = await request("/api/admin/branches", {
    method: "POST",
    body: JSON.stringify({ name: " " }),
  });
  assert.equal(invalid.status, 400);

  const created = await request("/api/admin/branches", {
    method: "POST",
    body: JSON.stringify({ name: "North Branch", address: "12 Main Street", phone: "555-0123" }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, "North Branch");
  assert.equal(created.body.active, 1);

  const duplicate = await request("/api/admin/branches", {
    method: "POST",
    body: JSON.stringify({ name: "north branch" }),
  });
  assert.equal(duplicate.status, 409);

  const updated = await request(`/api/admin/branches/${created.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ address: "34 New Avenue", active: false }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.address, "34 New Avenue");
  assert.equal(updated.body.active, 0);

  const listed = await request("/api/admin/branches");
  assert.equal(listed.body.length, 1);
  assert.equal(listed.body[0].name, "North Branch");
  assert.equal(listed.body[0].active, 0);
});
