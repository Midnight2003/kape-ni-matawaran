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
const mainBranchId = "76a8a5e7-b9b5-4825-8983-431ab5621e45";
const bagtasBranchId = "f797a41d-7934-44ea-b97b-004f1d3e2565";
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
      branchId: mainBranchId,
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
  assert.equal(qr.body.branch_id, mainBranchId);

  const invalid = await request("/api/tables/qr?number=05&token=not-a-table-token");
  assert.equal(invalid.status, 404);
});

test("takeout requires a branch and each branch can reuse table numbers with its own QR", async () => {
  const branches = await request("/api/branches", { headers: { authorization: "" } });
  assert.equal(branches.status, 200);
  assert.deepEqual(branches.body.map(branch => branch.id).sort(), [mainBranchId, bagtasBranchId].sort());

  const missingBranch = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      orderType: "takeout",
      paymentMethod: "cash",
      items: [{ productId: 2, quantity: 1 }],
    }),
  });
  assert.equal(missingBranch.status, 400);
  assert.match(missingBranch.body.error, /active business branch/i);

  const duplicateNumber = await request("/api/admin/tables", {
    method: "POST",
    body: JSON.stringify({ tableNumber: "05", name: "Bagtas Dine In", branchId: bagtasBranchId }),
  });
  assert.equal(duplicateNumber.status, 201);
  const mainTable = db.prepare("SELECT id FROM tables WHERE branch_id=? AND table_number='05'").get(mainBranchId);
  const bagtasTable = db.prepare("SELECT id,qr_token FROM tables WHERE branch_id=? AND table_number='05'").get(bagtasBranchId);
  assert.ok(mainTable);
  assert.ok(bagtasTable);
  assert.notEqual(mainTable.id, bagtasTable.id);

  const qr = await request(`/api/admin/qr?branch_id=${bagtasBranchId}&tableNumber=05`);
  assert.equal(qr.status, 200);
  assert.match(qr.body.dataUrl, /^data:image\/png;base64,/);
  const branchTables = await request(`/api/admin/tables?branch_id=${bagtasBranchId}`);
  assert.equal(branchTables.status, 200);
  assert.deepEqual(branchTables.body.map(table => table.table_number), ["05"]);
  const validation = await request(`/api/tables/validate?number=05&token=${encodeURIComponent(bagtasTable.qr_token)}`, {
    headers: { authorization: "" },
  });
  assert.equal(validation.status, 200);
  assert.equal(validation.body.table.branch_id, bagtasBranchId);

  const mismatch = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      branchId: mainBranchId,
      orderType: "dine-in",
      tableNumber: "05",
      tableToken: bagtasTable.qr_token,
      paymentMethod: "cash",
      items: [{ productId: 2, quantity: 1 }],
    }),
  });
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.body.error, /does not match this table/i);

  const mainOrder = await createTakeoutOrder(2);
  const bagtasOrder = await request("/api/orders", {
    method: "POST",
    body: JSON.stringify({
      branchId: bagtasBranchId,
      orderType: "takeout",
      paymentMethod: "cash",
      items: [{ productId: 2, quantity: 1 }],
    }),
  });
  assert.equal(mainOrder.status, 201);
  assert.equal(bagtasOrder.status, 201);
  assert.equal(bagtasOrder.body.branch_id, bagtasBranchId);
  const mainOrders = await request(`/api/orders?branch_id=${mainBranchId}`);
  const bagtasOrders = await request(`/api/orders?branch_id=${bagtasBranchId}`);
  assert.equal(mainOrders.status, 200);
  assert.equal(bagtasOrders.status, 200);
  assert.ok(mainOrders.body.some(order => order.id === mainOrder.body.id));
  assert.ok(!mainOrders.body.some(order => order.id === bagtasOrder.body.id));
  assert.ok(bagtasOrders.body.some(order => order.id === bagtasOrder.body.id));
  const [mainDashboard, bagtasDashboard] = await Promise.all([
    request(`/api/admin/dashboard?branch_id=${mainBranchId}`),
    request(`/api/admin/dashboard?branch_id=${bagtasBranchId}`),
  ]);
  assert.equal(mainDashboard.body.totalOrders, mainOrders.body.length);
  assert.equal(bagtasDashboard.body.totalOrders, bagtasOrders.body.length);
  const crossBranchUpdate = await request(`/api/orders/${bagtasOrder.body.id}?branch_id=${mainBranchId}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "accepted" }),
  });
  assert.equal(crossBranchUpdate.status, 404);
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

  const table = db.prepare("SELECT id FROM tables WHERE branch_id=? AND table_number='05'").get(mainBranchId);
  const deactivated = await request(`/api/admin/tables/${table.id}?branch_id=${mainBranchId}`, {
    method: "PATCH",
    body: JSON.stringify({ active: false }),
  });
  assert.equal(deactivated.status, 200);
  const inactive = await request(`/api/tables/validate?number=05&token=${encodeURIComponent(tableToken)}`);
  assert.equal(inactive.status, 410);
  assert.equal(inactive.body.valid, false);
  const inactiveQr = await request(`/api/tables/qr?number=05&token=${encodeURIComponent(tableToken)}`);
  assert.equal(inactiveQr.status, 410);
  await request(`/api/admin/tables/${table.id}?branch_id=${mainBranchId}`, {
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
      branchId: mainBranchId,
      paymentMethod: "cash",
      items: [{ productId: 4, quantity: 16 }, { productId: 4, quantity: 15 }],
    }),
  });
  assert.equal(response.status, 400);
  assert.match(response.body.error, /out of stock/i);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=4").get().stock, initialStock);
});

test("product administration leaves stock to the inventory system", async () => {
  const originalStock = db.prepare("SELECT stock FROM products WHERE id=1").get().stock;
  const patched = await request("/api/admin/products/1", {
    method: "PATCH",
    body: JSON.stringify({ stock: originalStock + 5 }),
  });
  assert.equal(patched.status, 400);
  assert.match(patched.body.error, /managed by the inventory system/i);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=1").get().stock, originalStock);

  const rejectedCreate = await request("/api/admin/products", {
    method: "POST",
    body: JSON.stringify({ name: "Stocked item", category: "Coffee", price: 5, stock: 10 }),
  });
  assert.equal(rejectedCreate.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) count FROM products WHERE name='Stocked item'").get().count, 0);

  const created = await request("/api/admin/products", {
    method: "POST",
    body: JSON.stringify({ name: "Externally stocked item", category: "Coffee", price: 5 }),
  });
  assert.equal(created.status, 201);
  db.prepare("UPDATE products SET stock=7 WHERE id=?").run(created.body.id);
  const deactivated = await request(`/api/admin/products/${created.body.id}`, { method: "DELETE" });
  assert.equal(deactivated.status, 200);
  assert.equal(db.prepare("SELECT stock FROM products WHERE id=?").get(created.body.id).stock, 7);
});

test("accepting a cash order marks it paid without settling card payments", async () => {
  const created = await createTakeoutOrder(2);
  assert.equal(created.status, 201);
  assert.equal(created.body.payment_status, "unpaid");

  const skipped = await request(`/api/orders/${created.body.id}?branch_id=${mainBranchId}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "ready" }),
  });
  assert.equal(skipped.status, 409);

  const accepted = await request(`/api/orders/${created.body.id}?branch_id=${mainBranchId}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "accepted" }),
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.status, "accepted");
  assert.equal(accepted.body.payment_status, "paid");

  const pendingPayment = await createTakeoutOrder(2);
  db.prepare("UPDATE orders SET payment_status='pending' WHERE id=?").run(pendingPayment.body.id);
  const acceptedWithPendingPayment = await request(`/api/orders/${pendingPayment.body.id}?branch_id=${mainBranchId}`, {
    method: "PATCH",
    body: JSON.stringify({ status: "accepted" }),
  });
  assert.equal(acceptedWithPendingPayment.status, 200);
  assert.equal(acceptedWithPendingPayment.body.payment_status, "pending");

  const unpaidCard = await createTakeoutOrder(2);
  db.prepare("UPDATE orders SET payment_method='stripe' WHERE id=?").run(unpaidCard.body.id);
  const acceptedWithUnpaidCard = await request(`/api/orders/${unpaidCard.body.id}?branch_id=${mainBranchId}`, {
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

  const rejected = await request(`/api/orders/${created.body.id}?branch_id=${mainBranchId}`, {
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

test("legacy local databases allow the same table number at another branch", async () => {
  const legacyDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "kape-legacy-test-"));
  const legacyDbPath = path.join(legacyDirectory, "legacy.sqlite");
  const legacyDb = new DatabaseSync(legacyDbPath);
  legacyDb.exec(`
    CREATE TABLE branches (
      id TEXT PRIMARY KEY NOT NULL, name TEXT COLLATE NOCASE UNIQUE NOT NULL,
      location TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
    );
    INSERT INTO branches VALUES
      ('${mainBranchId}','Main Branch',NULL,1,'2026-01-01T00:00:00.000Z'),
      ('${bagtasBranchId}','Bagtas Branch',NULL,1,'2026-01-01T00:00:00.000Z');
    CREATE TABLE tables (
      id INTEGER PRIMARY KEY AUTOINCREMENT, table_number TEXT UNIQUE NOT NULL, name TEXT,
      qr_token TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1
    );
    INSERT INTO tables (table_number,name,qr_token,active) VALUES ('05','Main Dine In','legacy-token',1);
  `);
  legacyDb.close();

  const legacyPort = await freePort();
  const legacyUrl = `http://127.0.0.1:${legacyPort}`;
  const legacyServer = spawn(process.execPath, [path.join(root, "local-server.cjs")], {
    cwd: root,
    env: {
      ...process.env,
      ADMIN_EMAIL: adminEmail,
      ADMIN_PASSWORD: adminPassword,
      KAPE_DB_PATH: legacyDbPath,
      PORT: String(legacyPort),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (legacyServer.exitCode !== null) throw new Error("Legacy local server exited before starting");
      try {
        const response = await fetch(`${legacyUrl}/api/categories`);
        if (response.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!ready) throw new Error("Legacy local server did not become ready");

    const login = await fetch(`${legacyUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: adminEmail, password: adminPassword }),
    });
    const session = await login.json();
    assert.equal(login.status, 200);
    const created = await fetch(`${legacyUrl}/api/admin/tables`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ tableNumber: "05", name: "Bagtas Dine In", branchId: bagtasBranchId }),
    });
    assert.equal(created.status, 201);
    const migratedDb = new DatabaseSync(legacyDbPath);
    assert.equal(migratedDb.prepare("SELECT COUNT(*) count FROM tables WHERE table_number='05'").get().count, 2);
    assert.deepEqual(migratedDb.prepare("PRAGMA foreign_key_check").all(), []);
    migratedDb.close();
  } finally {
    if (legacyServer.exitCode === null) {
      const exited = once(legacyServer, "exit");
      legacyServer.kill();
      await exited;
    }
    fs.rmSync(legacyDirectory, { recursive: true, force: true });
  }
});

test("admins can create, edit, list, and deactivate business branches", async () => {
  const unauthenticated = await request("/api/admin/branches", { headers: { authorization: "" } });
  assert.equal(unauthenticated.status, 401);

  const initial = await request("/api/admin/branches");
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body.map(branch => branch.id).sort(), [mainBranchId, bagtasBranchId].sort());

  const invalid = await request("/api/admin/branches", {
    method: "POST",
    body: JSON.stringify({ name: " " }),
  });
  assert.equal(invalid.status, 400);

  const created = await request("/api/admin/branches", {
    method: "POST",
    body: JSON.stringify({ name: "North Branch", location: "12 Main Street" }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, "North Branch");
  assert.equal(created.body.is_active, 1);

  const duplicate = await request("/api/admin/branches", {
    method: "POST",
    body: JSON.stringify({ name: "north branch" }),
  });
  assert.equal(duplicate.status, 409);

  const updated = await request(`/api/admin/branches/${created.body.id}`, {
    method: "PATCH",
    body: JSON.stringify({ location: "34 New Avenue", is_active: false }),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.location, "34 New Avenue");
  assert.equal(updated.body.is_active, 0);

  const listed = await request("/api/admin/branches");
  assert.equal(listed.body.length, 3);
  const northBranch = listed.body.find(branch => branch.name === "North Branch");
  assert.ok(northBranch);
  assert.equal(northBranch.is_active, 0);
});
