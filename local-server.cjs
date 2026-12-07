const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");
const QRCode = require("qrcode");
const root = __dirname;
try {
  process.loadEnvFile(path.join(root, ".env"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const stripe = process.env.STRIPE_SECRET_KEY ? require("stripe")(process.env.STRIPE_SECRET_KEY) : null;

const db = new DatabaseSync(process.env.KAPE_DB_PATH || path.join(root, "data.sqlite"));

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS roles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL);
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL, role_id INTEGER NOT NULL REFERENCES roles(id), created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, sort_order INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS branches (
    id TEXT PRIMARY KEY NOT NULL, name TEXT COLLATE NOCASE UNIQUE NOT NULL,
    location TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT, category_id INTEGER REFERENCES categories(id),
    price REAL NOT NULL CHECK(price >= 0), image_url TEXT, available INTEGER NOT NULL DEFAULT 1,
    featured INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS product_sizes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name TEXT NOT NULL, price_adjustment REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS product_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name TEXT NOT NULL, price REAL NOT NULL DEFAULT 0, required INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT, table_number TEXT NOT NULL, name TEXT,
    branch_id TEXT NOT NULL REFERENCES branches(id), qr_token TEXT UNIQUE, active INTEGER NOT NULL DEFAULT 1,
    UNIQUE(branch_id, table_number)
  );
  CREATE TABLE IF NOT EXISTS promotions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, description TEXT,
    discount_type TEXT NOT NULL CHECK(discount_type IN ('percent','fixed')),
    discount_value REAL NOT NULL CHECK(discount_value >= 0), starts_at TEXT, expires_at TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), table_id INTEGER REFERENCES tables(id),
    branch_id TEXT NOT NULL REFERENCES branches(id),
    order_type TEXT NOT NULL CHECK(order_type IN ('dine-in','takeout')), service_type TEXT,
    status TEXT NOT NULL DEFAULT 'pending', payment_status TEXT NOT NULL DEFAULT 'unpaid',
    payment_method TEXT, subtotal REAL NOT NULL, discount REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL, notes TEXT, estimated_minutes INTEGER NOT NULL DEFAULT 12,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price REAL NOT NULL, customizations TEXT, special_instructions TEXT
  );
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id),
    provider TEXT NOT NULL, provider_reference TEXT, amount REAL NOT NULL,
    status TEXT NOT NULL, raw_response TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    status TEXT NOT NULL, changed_by INTEGER REFERENCES users(id), changed_at TEXT NOT NULL
  );
`);
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS payments_one_active_paymongo_per_order
  ON payments(order_id) WHERE provider='paymongo' AND status='active'`);

if (db.prepare("SELECT COUNT(*) AS count FROM branches").get().count === 0) {
  const insertBranch = db.prepare("INSERT INTO branches (id,name,location,is_active,created_at) VALUES (?,?,?,?,?)");
  const now = new Date().toISOString();
  insertBranch.run("76a8a5e7-b9b5-4825-8983-431ab5621e45", "Main Branch", null, 1, now);
  insertBranch.run("f797a41d-7934-44ea-b97b-004f1d3e2565", "Bagtas Branch", null, 1, now);
}
const defaultBranch = db.prepare(`
  SELECT id FROM branches WHERE is_active=1
  ORDER BY CASE WHEN lower(name)='main branch' THEN 0 ELSE 1 END,name LIMIT 1
`).get();
if (!defaultBranch) throw new Error("At least one active business branch is required");

const tableColumns = db.prepare("PRAGMA table_info(tables)").all();
if (!tableColumns.some(column => column.name === "branch_id")) {
  db.exec("ALTER TABLE tables ADD COLUMN branch_id TEXT REFERENCES branches(id)");
}
const orderColumns = db.prepare("PRAGMA table_info(orders)").all();
if (!orderColumns.some(column => column.name === "branch_id")) {
  db.exec("ALTER TABLE orders ADD COLUMN branch_id TEXT REFERENCES branches(id)");
}
db.prepare("UPDATE tables SET branch_id=? WHERE branch_id IS NULL").run(defaultBranch.id);
db.prepare(`UPDATE orders SET branch_id=COALESCE(
  (SELECT branch_id FROM tables WHERE tables.id=orders.table_id),?
) WHERE branch_id IS NULL`).run(defaultBranch.id);

if (!db.prepare("PRAGMA table_info(tables)").all().some(column => column.name === "qr_token")) {
  db.exec("ALTER TABLE tables ADD COLUMN qr_token TEXT");
}
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS tables_qr_token_unique ON tables(qr_token)");
for (const table of db.prepare("SELECT id FROM tables WHERE qr_token IS NULL").all()) {
  db.prepare("UPDATE tables SET qr_token=? WHERE id=?").run(crypto.randomUUID(), table.id);
}

const globalTableNumberUnique = db.prepare("PRAGMA index_list(tables)").all().some(index => {
  if (!index.unique) return false;
  const identifier = index.name.replace(/"/g, '""');
  const columns = db.prepare(`PRAGMA index_info("${identifier}")`).all();
  return columns.length === 1 && columns[0].name === "table_number";
});
if (globalTableNumberUnique) {
  db.exec("PRAGMA foreign_keys=OFF");
  try {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE tables_branch_migration (
        id INTEGER PRIMARY KEY AUTOINCREMENT, table_number TEXT NOT NULL, name TEXT,
        branch_id TEXT NOT NULL REFERENCES branches(id), qr_token TEXT UNIQUE,
        active INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO tables_branch_migration (id,table_number,name,branch_id,qr_token,active)
        SELECT id,table_number,name,branch_id,qr_token,active FROM tables;
      DROP TABLE tables;
      ALTER TABLE tables_branch_migration RENAME TO tables;
      COMMIT;`);
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  } finally {
    db.exec("PRAGMA foreign_keys=ON");
  }
}
db.exec("CREATE INDEX IF NOT EXISTS tables_branch_id_idx ON tables(branch_id)");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS tables_branch_number_idx ON tables(branch_id,table_number)");
db.exec("CREATE INDEX IF NOT EXISTS orders_branch_created_at_idx ON orders(branch_id,created_at)");

function seed() {
  const now = new Date().toISOString();
  db.exec("INSERT OR IGNORE INTO roles (name) VALUES ('customer'),('staff'),('admin'),('kitchen')");
  const insertCategory = db.prepare(`
    INSERT INTO categories (name,sort_order) VALUES (?,?)
    ON CONFLICT(name) DO UPDATE SET sort_order=excluded.sort_order
  `);
  for (const [name, sortOrder] of [["Coffee", 1], ["Milk Tea", 2], ["Fruit Tea", 3], ["Soda", 4], ["Other", 5]]) {
    insertCategory.run(name, sortOrder);
  }
  const mergeLegacyCategory = db.prepare(`
    UPDATE products SET category_id=? WHERE category_id=?
  `);
  const deleteLegacyCategory = db.prepare("DELETE FROM categories WHERE id=?");
  for (const [legacyName, currentName] of [["Non-Coffee", "Milk Tea"], ["Pastries", "Other"], ["Meals", "Other"]]) {
    const legacy = db.prepare("SELECT id FROM categories WHERE name=?").get(legacyName);
    const current = db.prepare("SELECT id FROM categories WHERE name=?").get(currentName);
    if (legacy && current) {
      mergeLegacyCategory.run(current.id, legacy.id);
      deleteLegacyCategory.run(legacy.id);
    }
  }
  const insertTable = db.prepare("INSERT OR IGNORE INTO tables (table_number,name,branch_id,active,qr_token) VALUES (?,?,?,1,?)");
  for (const [number, name] of [["05", "Dine In Area"], ["06", "Dine In Area"], ["10", "Window Table"]]) {
    insertTable.run(number, name, defaultBranch.id, crypto.randomUUID());
  }
  db.exec("INSERT OR IGNORE INTO promotions (code,description,discount_type,discount_value,expires_at,active) VALUES ('WELCOME10','10% welcome discount','percent',10,datetime('now','+365 days'),1)");

  const count = db.prepare("SELECT COUNT(*) AS count FROM products").get().count;
  if (!count) {
    const insert = db.prepare("INSERT INTO products (name,description,category_id,price,image_url,available,featured,stock) VALUES (?,?,?,?,?,?,?,?)");
    const cat = name => db.prepare("SELECT id FROM categories WHERE name=?").get(name).id;
    insert.run("Caramel Latte","Smooth espresso with caramel",cat("Coffee"),4.5,"",1,1,50);
    insert.run("Matcha Latte","Premium Japanese matcha",cat("Milk Tea"),5,"",1,1,50);
    insert.run("Cold Brew","12-hour slow-steeped coffee",cat("Coffee"),4.8,"",1,1,50);
    insert.run("Butter Croissant","Butter-baked and flaky",cat("Other"),3.2,"",1,1,30);
    insert.run("Iced Americano","Espresso over ice",cat("Coffee"),3.9,"",1,0,40);
    insert.run("Chicken Pesto","Grilled chicken, pesto and cheese",cat("Other"),7.5,"",1,0,20);
  }
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (adminEmail && adminPassword && adminPassword.length >= 12 && !db.prepare("SELECT id FROM users WHERE email=?").get(adminEmail)) {
    const role = db.prepare("SELECT id FROM roles WHERE name='admin'").get();
    db.prepare("INSERT INTO users (name,email,password_hash,role_id,created_at) VALUES (?,?,?,?,?)")
      .run("Kape Admin",adminEmail,bcrypt.hashSync(adminPassword,12),role.id,now);
  }
}
seed();

function sendJson(res, status, value) {
  res.writeHead(status, {"Content-Type":"application/json","Cache-Control":"no-store"});
  res.end(JSON.stringify(value));
}
function requestError(message,status=400) { return Object.assign(new Error(message),{status}); }
function payMongoConfigured() {
  return process.env.PAYMONGO_ENABLED?.toLowerCase() === "true"
    && Boolean(process.env.PAYMONGO_SECRET_KEY && process.env.PAYMONGO_WEBHOOK_SECRET);
}
function payMongoUnavailableMessage() {
  return process.env.PAYMONGO_ENABLED?.toLowerCase() === "true"
    ? "PayMongo online payment is not configured"
    : "Online payment is under development. Please pay at the counter for now.";
}
function payMongoSignatureValid(rawBody, signatureHeader, secret) {
  const parts = Object.fromEntries(String(signatureHeader || "").split(",").map(part => {
    const separator = part.indexOf("=");
    return separator < 0 ? ["", ""] : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
  }));
  const signatures = parts.te || parts.li ? [parts.te, parts.li].filter(Boolean) : [String(signatureHeader || "").trim()];
  const signedBodies = [rawBody];
  if (parts.t) signedBodies.unshift(`${parts.t}.${rawBody}`);
  return signatures.some(signature => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const actual = Buffer.from(signature, "hex");
    return signedBodies.some(body => crypto.timingSafeEqual(crypto.createHmac("sha256", secret).update(body).digest(), actual));
  });
}
function payMongoEvent(payload) {
  const envelope = payload?.type ? payload : payload?.data || payload;
  const delivery = envelope?.type === "send.webhook" ? envelope.data : envelope;
  return {
    type: delivery?.type || delivery?.attributes?.type,
    session: delivery?.data || delivery?.attributes?.data,
  };
}
function payMongoErrorMessage(payload) {
  return payload?.errors?.[0]?.detail || "PayMongo could not complete the request";
}
function readJson(req) {
  return new Promise((resolve,reject) => {
    let body=""; req.on("data",chunk => {body += chunk; if(body.length>2e6) reject(requestError("Request too large",413));});
    req.on("end",() => {try {resolve(body ? JSON.parse(body) : {});} catch {reject(requestError("Invalid JSON"));}});
  });
}
function requireAuth(req,res,roles) {
  const token=(req.headers.authorization || "").replace(/^Bearer /,"");
  if(!token) {sendJson(res,401,{error:"Authentication required"}); return null;}
  const session=db.prepare("SELECT s.*,u.role_id,r.name role FROM sessions s JOIN users u ON u.id=s.user_id JOIN roles r ON r.id=u.role_id WHERE s.token=?").get(token);
  if(!session || new Date(session.expires_at)<=new Date()) {sendJson(res,401,{error:"Session expired"}); return null;}
  if(roles && !roles.includes(session.role)) {sendJson(res,403,{error:"Forbidden"}); return null;}
  return session;
}
function roleFor(req,res,userId) {
  return db.prepare("SELECT r.name role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=?").get(userId);
}

function validateTable(tableNumber, token) {
  if (!tableNumber || !token) return null;
  return db.prepare(`SELECT t.id,t.table_number,t.name,t.qr_token,t.active,t.branch_id,
    b.name branch_name,b.is_active branch_active
    FROM tables t JOIN branches b ON b.id=t.branch_id
    WHERE t.table_number=? AND t.qr_token=?`)
    .get(tableNumber, token);
}
function requireActiveBranch(id) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw requestError("Select an active business branch");
  }
  const branch = db.prepare("SELECT id,name FROM branches WHERE id=? AND is_active=1").get(id);
  if (!branch) throw requestError("The selected business branch is unavailable",404);
  return branch;
}
function validatePromotion(code,subtotal) {
  if(!Number.isFinite(subtotal)||subtotal<0) throw requestError("Invalid order subtotal");
  if(!code) return {discount:0,promotion:null};
  const now=new Date().toISOString();
  const promo=db.prepare("SELECT * FROM promotions WHERE code=? COLLATE NOCASE AND active=1").get(code);
  if(!promo) throw requestError("Invalid promotional code");
  if(promo.starts_at && promo.starts_at>now) throw requestError("Promotional code is not active");
  if(promo.expires_at && promo.expires_at<=now) throw requestError("Promotional code has expired");
  const discount=promo.discount_type==="percent" ? Math.round(subtotal*promo.discount_value)/100 : promo.discount_value;
  return {discount:Math.min(Math.round(discount*100)/100,subtotal),promotion:promo};
}
function createOrder(payload) {
  if(!Array.isArray(payload.items) || !payload.items.length) throw requestError("At least one item is required");
  const orderTypeText=String(payload.orderType||"").toLowerCase();
  if(!["dine-in","takeout"].includes(orderTypeText)) throw requestError("Invalid order type");
  const isTakeout=orderTypeText==="takeout";
  const paymentMethod=String(payload.paymentMethod||"cash").toLowerCase();
  if(!["cash","card","paymongo"].includes(paymentMethod)) throw requestError("Invalid payment method");
  if(paymentMethod==="card"&&(!stripe||!process.env.STRIPE_PUBLISHABLE_KEY)) throw requestError("Card payment is not available",503);
  if(paymentMethod==="paymongo"&&!payMongoConfigured()) throw requestError(payMongoUnavailableMessage(),503);
  let table=null;
  if(!isTakeout) {
    table=validateTable(payload.tableNumber,payload.tableToken);
    if(!table || !table.active || !table.branch_active) throw requestError("Invalid or inactive table");
    if(payload.branchId&&payload.branchId!==table.branch_id) {
      throw requestError("The selected branch does not match this table QR code");
    }
  }
  const branchId=isTakeout?requireActiveBranch(payload.branchId).id:table.branch_id;
  db.exec("BEGIN");
  try {
    let subtotal=0;
    const normalized=[],reserved=new Map();
    for(const item of payload.items) {
      if(!item||typeof item!=="object"||Array.isArray(item)) throw requestError("Invalid order item");
      if(!Number.isInteger(item.quantity) || item.quantity<1) throw requestError("Invalid item quantity");
      const product=db.prepare("SELECT id,name,price,available,stock FROM products WHERE id=?").get(item.productId);
      if(!product) throw requestError("Product not found");
      if(!product.available) throw requestError(product.name+" is unavailable");
      const alreadyReserved=reserved.get(product.id)||0;
      if(product.stock-alreadyReserved<item.quantity) throw requestError(product.name+" is out of stock");
      reserved.set(product.id,alreadyReserved+item.quantity);
      const hasSize=item.sizeId!==undefined&&item.sizeId!==null&&item.sizeId!=="";
      const size=hasSize?db.prepare("SELECT name,price_adjustment FROM product_sizes WHERE id=? AND product_id=?").get(item.sizeId,product.id):null;
      if(hasSize&&!size) throw requestError("Invalid product size");
      let unit=product.price+(size?.price_adjustment || 0);
      const addOns=[];
      if(item.addOnIds!==undefined&&!Array.isArray(item.addOnIds)) throw requestError("Invalid product add-ons");
      const addOnIds=item.addOnIds||[];
      if(new Set(addOnIds.map(Number)).size!==addOnIds.length) throw requestError("Duplicate product add-on");
      for(const addOnId of addOnIds) {
          const addOn=db.prepare("SELECT id,name,price FROM product_options WHERE id=? AND product_id=?").get(addOnId,product.id);
          if(!addOn) throw requestError("Invalid product add-on");
          unit += addOn.price;
          addOns.push({id:addOn.id,name:addOn.name,price:addOn.price});
      }
      const requiredAddOns=db.prepare("SELECT id FROM product_options WHERE product_id=? AND required=1").all(product.id);
      if(requiredAddOns.some(option=>!addOnIds.some(id=>Number(id)===option.id))) {
        throw requestError("Select all required add-ons for "+product.name);
      }
      if(!Number.isFinite(unit)||unit<0) throw requestError("Invalid product customization price");
      unit=Math.round(unit*100)/100;
      subtotal = Math.round((subtotal+unit*item.quantity)*100)/100;
      normalized.push({productId:product.id,name:product.name,quantity:item.quantity,unitPrice:unit,
        customizations:JSON.stringify({size:size?.name||null,temperature:item.temperature||null,addOns}),
        specialInstructions:typeof item.specialInstructions==="string"?item.specialInstructions.slice(0,500):null});
    }
    for(const [productId,quantity] of reserved) {
      db.prepare("UPDATE products SET stock=stock-? WHERE id=?").run(quantity,productId);
    }
    const promo=validatePromotion(payload.promoCode,subtotal);
    const total=Math.round(Math.max(0,subtotal-promo.discount)*100)/100;
    const now=new Date().toISOString();
    let id;
    do {id="BR-"+crypto.randomBytes(16).toString("hex").toUpperCase();} while(db.prepare("SELECT 1 FROM orders WHERE id=?").get(id));
    db.prepare(`INSERT INTO orders (id,table_id,branch_id,order_type,service_type,status,payment_status,payment_method,
      subtotal,discount,total,notes,estimated_minutes,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,table?.id||null,branchId,isTakeout?"takeout":"dine-in",
      payload.serviceType||"counter", "pending","unpaid",paymentMethod,
      subtotal,promo.discount,total,typeof payload.notes==="string"?payload.notes.slice(0,1000):null,
      12,now,now);
    const itemInsert=db.prepare(`INSERT INTO order_items (order_id,product_id,name,quantity,unit_price,customizations,special_instructions)
      VALUES (?,?,?,?,?,?,?)`);
    for(const item of normalized) itemInsert.run(id,item.productId,item.name,item.quantity,item.unitPrice,item.customizations,item.specialInstructions);
    db.prepare("INSERT INTO order_status_history (order_id,status,changed_at) VALUES (?,?,?)").run(id,"pending",now);
    if(promo.promotion) db.prepare("INSERT INTO payments (order_id,provider,amount,status,created_at,updated_at) VALUES (?,?,?,?,?,?)")
      .run(id,"promotion",promo.discount,"applied",now,now);
    db.exec("COMMIT");
    return getOrder(id);
  } catch(error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
function getOrder(id) {
  const row=db.prepare(`SELECT o.*,t.table_number,b.name branch_name FROM orders o
    LEFT JOIN tables t ON t.id=o.table_id JOIN branches b ON b.id=o.branch_id WHERE o.id=?`).get(id);
  if(!row) return null;
  const items=db.prepare("SELECT oi.*,p.available,p.stock FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE oi.order_id=?").all(id)
    .map(i=>({...i,customizations:JSON.parse(i.customizations||"{}")}));
  const history=db.prepare("SELECT status,changed_at FROM order_status_history WHERE order_id=? ORDER BY changed_at").all(id);
  return {...row,items,history};
}

const statusTransitions={
  pending:["accepted","rejected","cancelled"],
  accepted:["preparing","rejected","cancelled"],
  preparing:["ready"],
  ready:["completed"],
  completed:[],
  rejected:[],
  cancelled:[]
};
function changeOrderStatus(orderId,status,actorId,role,allowPaymentCancellation=false) {
  const order=db.prepare("SELECT * FROM orders WHERE id=?").get(orderId);
  if(!order) throw requestError("Order not found",404);
  if(!statusTransitions[order.status]?.includes(status)) {
    throw requestError(`Cannot change order from ${order.status} to ${status}`,409);
  }
  if(role==="kitchen"&&!["preparing","ready"].includes(status)) {
    throw requestError("Kitchen staff can only update preparation status",403);
  }
  if(["rejected","cancelled"].includes(status)&&order.payment_status==="paid") {
    throw requestError("A paid order cannot be rejected or cancelled",409);
  }
  if(["rejected","cancelled"].includes(status)&&order.payment_status==="pending"&&!allowPaymentCancellation) {
    throw requestError("Cancel the pending payment before rejecting or cancelling this order",409);
  }
  const now=new Date().toISOString();
  db.exec("BEGIN");
  try {
    if(["rejected","cancelled"].includes(status)) {
      db.prepare(`UPDATE products SET stock=stock+(
        SELECT COALESCE(SUM(quantity),0) FROM order_items
        WHERE order_id=? AND product_id=products.id
      ) WHERE id IN (SELECT product_id FROM order_items WHERE order_id=?)`).run(orderId,orderId);
    }
    const paymentStatus=status==="cancelled"?"failed"
      :status==="accepted"&&order.payment_status==="unpaid"&&order.payment_method==="cash"?"paid":order.payment_status;
    db.prepare("UPDATE orders SET status=?,payment_status=?,updated_at=? WHERE id=?")
      .run(status,paymentStatus,now,orderId);
    db.prepare("INSERT INTO order_status_history (order_id,status,changed_by,changed_at) VALUES (?,?,?,?)")
      .run(orderId,status,actorId||null,now);
    db.exec("COMMIT");
  } catch(error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return getOrder(orderId);
}

async function cancelCustomerOrder(orderId) {
  const order=db.prepare("SELECT * FROM orders WHERE id=?").get(orderId);
  if(!order) throw requestError("Order not found",404);
  if(order.status!=="pending") throw requestError("Only pending orders can be cancelled",409);
  if(order.payment_status==="paid") throw requestError("A paid order cannot be cancelled",409);
  const payment=db.prepare(`SELECT provider,provider_reference FROM payments
    WHERE order_id=? AND provider IN ('stripe','paymongo') AND provider_reference IS NOT NULL
    ORDER BY id DESC LIMIT 1`).get(orderId);
  if(payment?.provider==="stripe") {
    if(!stripe) throw requestError("Online payment cancellation is unavailable",503);
    try {
      const intent=await stripe.paymentIntents.retrieve(payment.provider_reference);
      if(intent.status==="succeeded"||intent.status==="processing") {
        throw requestError("Payment is still processing and cannot be cancelled yet",409);
      }
      if(intent.status!=="canceled") await stripe.paymentIntents.cancel(payment.provider_reference);
    } catch(error) {
      if(error.status) throw error;
      throw requestError("The online payment could not be cancelled; please retry",409);
    }
  }
  if(payment?.provider==="paymongo") {
    if(!process.env.PAYMONGO_SECRET_KEY) throw requestError("Online payment cancellation is unavailable",503);
    const response=await fetch(`https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(payment.provider_reference)}/expire`,{
      method:"POST",
      headers:{Authorization:`Basic ${Buffer.from(`${process.env.PAYMONGO_SECRET_KEY}:`).toString("base64")}`},
    });
    const result=await response.json().catch(()=>null);
    if(!response.ok) throw requestError(payMongoErrorMessage(result),409);
    db.prepare("UPDATE payments SET status='expired',raw_response=?,updated_at=? WHERE provider_reference=? AND provider='paymongo'")
      .run(JSON.stringify(result),new Date().toISOString(),payment.provider_reference);
  }
  return changeOrderStatus(orderId,"cancelled",null,"customer",true);
}

const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost");
  const method=req.method;
  try {
    if(method==="GET"&&url.pathname==="/api/health") {
      try {
        const existing=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
        const required=["branches","categories","products","product_sizes","product_options","tables","promotions","orders","order_items","payments","order_status_history"];
        const missing=required.filter(name=>!existing.has(name));
        if(missing.length) throw new Error("Missing required tables: "+missing.join(", "));
        return sendJson(res,200,{ready:true});
      } catch(error) {
        console.error("Local database health check failed",error);
        return sendJson(res,503,{ready:false,error:"The local café database is unavailable or missing required tables. Restore the database and restart the app."});
      }
    }
    if(method==="GET"&&url.pathname==="/api/tables/validate") {
      const table=validateTable(url.searchParams.get("number"),url.searchParams.get("token"));
      const valid=Boolean(table?.active&&table.branch_active);
      return table ? sendJson(res,valid?200:410,{valid,table}) : sendJson(res,404,{valid:false,error:"Table not found"});
    }
    if(method==="GET"&&url.pathname==="/api/tables/qr") {
      const number=url.searchParams.get("number"),token=url.searchParams.get("token");
      const table=validateTable(number,token);
      if(!table) return sendJson(res,404,{error:"Invalid table QR code"});
      if(!table.active||!table.branch_active) return sendJson(res,410,{error:"This table is not accepting orders"});
      const protocol=(req.headers["x-forwarded-proto"]|| (req.socket.encrypted?"https":"http")).split(",")[0].trim();
      const host=req.headers["x-forwarded-host"]||req.headers.host;
      if(!host) return sendJson(res,503,{error:"Cannot determine the application address to create the table QR code"});
      const target=new URL("/",`${protocol}://${host}`);
      target.searchParams.set("table",table.table_number);
      target.searchParams.set("token",table.qr_token);
      return sendJson(res,200,{table:table.table_number,branch_id:table.branch_id,branch_name:table.branch_name,
        dataUrl:await QRCode.toDataURL(target.href,{width:300,margin:1})});
    }
    if(method==="GET"&&url.pathname==="/api/branches") {
      return sendJson(res,200,db.prepare("SELECT id,name,location FROM branches WHERE is_active=1 ORDER BY name").all());
    }
    if(method==="GET"&&url.pathname==="/api/categories") {
      return sendJson(res,200,db.prepare("SELECT * FROM categories ORDER BY sort_order,name").all());
    }
    if(method==="GET"&&url.pathname==="/api/products") {
      const category=url.searchParams.get("category"), search=(url.searchParams.get("search")||"").toLowerCase();
      let sql=`SELECT p.*,c.name category FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE 1=1`;
      const params=[];
      if(category) {sql+=" AND c.name=?";params.push(category);}
      if(search) {sql+=" AND (LOWER(p.name) LIKE ? OR LOWER(p.description) LIKE ?)";params.push("%"+search+"%","%"+search+"%");}
      const products=db.prepare(sql+" ORDER BY p.featured DESC,p.name").all(...params);
      return sendJson(res,200,products.map(p=>({...p,sizes:db.prepare("SELECT * FROM product_sizes WHERE product_id=?").all(p.id),
        options:db.prepare("SELECT * FROM product_options WHERE product_id=?").all(p.id)})));
    }
    if(method==="GET"&&url.pathname==="/api/promotions/validate") {
      try {const result=validatePromotion(url.searchParams.get("code"),Number(url.searchParams.get("subtotal")||0));return sendJson(res,200,{valid:true,discount:result.discount,code:result.promotion?.code||null});}
      catch(e){return sendJson(res,400,{valid:false,error:e.message});}
    }
    if(method==="POST"&&url.pathname==="/api/orders") {
      const body=await readJson(req);
      if(!body||typeof body!=="object"||Array.isArray(body)) return sendJson(res,400,{error:"Invalid order details"});
      const order=createOrder(body);
      return sendJson(res,201,order);
    }
    if(method==="GET"&&url.pathname==="/api/orders") {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      const branch=requireActiveBranch(url.searchParams.get("branch_id"));
      const rows=db.prepare("SELECT o.*,t.table_number,b.name branch_name FROM orders o LEFT JOIN tables t ON t.id=o.table_id JOIN branches b ON b.id=o.branch_id WHERE o.branch_id=? ORDER BY o.created_at DESC LIMIT 100").all(branch.id);
      return sendJson(res,200,rows.map(r=>({...r,items:db.prepare("SELECT * FROM order_items WHERE order_id=?").all(r.id)})));
    }
    const orderMatch=url.pathname.match(/^\/api\/orders\/([^/]+)$/);
    const cancelMatch=url.pathname.match(/^\/api\/orders\/([^/]+)\/cancel$/);
    if(method==="POST"&&cancelMatch) {
      return sendJson(res,200,await cancelCustomerOrder(cancelMatch[1]));
    }
    if(method==="GET"&&orderMatch) {
      const order=getOrder(orderMatch[1]); return order?sendJson(res,200,order):sendJson(res,404,{error:"Order not found"});
    }
    if(method==="PATCH"&&orderMatch) {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      const branch=requireActiveBranch(url.searchParams.get("branch_id"));
      const order=db.prepare("SELECT branch_id FROM orders WHERE id=?").get(orderMatch[1]);
      if(!order||order.branch_id!==branch.id) return sendJson(res,404,{error:"Order not found"});
      const body=await readJson(req);
      return sendJson(res,200,changeOrderStatus(orderMatch[1],body.status,auth.user_id,auth.role));
    }
    if(method==="POST"&&url.pathname==="/api/auth/login") {
      const body=await readJson(req);
      const user=db.prepare("SELECT u.*,r.name role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.email=?").get(body.email?.toLowerCase());
      if(!user||!bcrypt.compareSync(body.password||"",user.password_hash)) return sendJson(res,401,{error:"Invalid credentials"});
      const token=crypto.randomBytes(32).toString("hex"), expires=new Date(Date.now()+8*60*60*1000).toISOString();
      db.prepare("INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)").run(token,user.id,expires);
      return sendJson(res,200,{token,user:{id:user.id,name:user.name,email:user.email,role:user.role}});
    }
    if(method==="GET"&&url.pathname==="/api/payment-methods") {
      const card=Boolean(stripe&&process.env.STRIPE_PUBLISHABLE_KEY);
      return sendJson(res,200,{cash:true,card,digitalWallet:card,paymongo:payMongoConfigured(),publishableKey:card?process.env.STRIPE_PUBLISHABLE_KEY:null});
    }
    if(method==="POST"&&url.pathname==="/api/payments/create") {
      const body=await readJson(req), order=getOrder(body.orderId);
      if(!order) return sendJson(res,404,{error:"Order not found"});
      if(order.payment_method==="paymongo") {
        if(!payMongoConfigured()) return sendJson(res,503,{error:payMongoUnavailableMessage()});
        if(order.status!=="pending"||order.payment_status==="paid") {
          return sendJson(res,409,{error:"This order is not awaiting PayMongo payment"});
        }
        if(order.total<1) return sendJson(res,400,{error:"PayMongo checkout requires an order total of at least PHP 1.00"});
        const existing=db.prepare(`SELECT provider_reference,raw_response,status FROM payments
          WHERE order_id=? AND provider='paymongo' ORDER BY id DESC LIMIT 1`).get(order.id);
        const existingCheckoutUrl=existing?.raw_response&&JSON.parse(existing.raw_response)?.data?.attributes?.checkout_url;
        if(existing?.status!=="expired"&&existingCheckoutUrl) {
          return sendJson(res,200,{checkoutUrl:existingCheckoutUrl});
        }
        const host=req.headers["x-forwarded-host"]||req.headers.host;
        if(!host) throw requestError("Cannot determine the application address for checkout",503);
        const protocol=(req.headers["x-forwarded-proto"]||"http").split(",")[0].trim();
        const returnUrl=new URL("/",`${protocol}://${host}`);
        returnUrl.searchParams.set("orderId",order.id);
        const paymongoResponse=await fetch("https://api.paymongo.com/v2/checkout_sessions",{
          method:"POST",
          headers:{
            Authorization:`Basic ${Buffer.from(`${process.env.PAYMONGO_SECRET_KEY}:`).toString("base64")}`,
            "Content-Type":"application/json",
          },
          body:JSON.stringify({
            data:{
              attributes:{
                line_items:[{currency:"PHP",amount:Math.round(order.total*100),name:`Order ${order.order_number}`,quantity:1}],
                payment_method_types:["card","gcash","paymaya","qrph"],
                reference_number:order.id,
                success_url:returnUrl.toString(),
                cancel_url:returnUrl.toString(),
              },
            },
          }),
        });
        const session=await paymongoResponse.json().catch(()=>null);
        if(!paymongoResponse.ok) throw requestError(payMongoErrorMessage(session),502);
        const checkoutUrl=session?.data?.attributes?.checkout_url;
        const sessionId=session?.data?.id;
        if(!checkoutUrl||!sessionId) throw requestError("PayMongo did not return a valid checkout session",502);
        const now=new Date().toISOString();
        db.prepare(`INSERT INTO payments (order_id,provider,provider_reference,amount,status,raw_response,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?)`).run(order.id,"paymongo",sessionId,order.total,"active",JSON.stringify(session),now,now);
        db.prepare("UPDATE orders SET payment_status='pending',updated_at=? WHERE id=?").run(now,order.id);
        return sendJson(res,200,{checkoutUrl});
      }
      if(!stripe||!process.env.STRIPE_PUBLISHABLE_KEY) return sendJson(res,503,{error:"Stripe sandbox is not configured"});
      if(order.status!=="pending"||order.payment_status==="paid"||order.payment_method!=="card") {
        return sendJson(res,409,{error:"This order is not awaiting card payment"});
      }
      const intent=await stripe.paymentIntents.create({amount:Math.round(order.total*100),currency:"php",
        automatic_payment_methods:{enabled:true},metadata:{orderId:order.id}},{idempotencyKey:`order-${order.id}`});
      const now=new Date().toISOString();
      const existingPayment=db.prepare("SELECT id FROM payments WHERE provider_reference=?").get(intent.id);
      if(existingPayment) {
        db.prepare("UPDATE payments SET status=?,updated_at=? WHERE id=?").run(intent.status,now,existingPayment.id);
      } else {
        db.prepare(`INSERT INTO payments (order_id,provider,provider_reference,amount,status,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?)`).run(order.id,"stripe",intent.id,order.total,intent.status,now,now);
      }
      db.prepare("UPDATE orders SET payment_status='pending',payment_method='stripe',updated_at=? WHERE id=?").run(now,order.id);
      return sendJson(res,200,{clientSecret:intent.client_secret});
    }
    if(method==="POST"&&url.pathname==="/api/payments/webhook") {
      const chunks=[];
      await new Promise((resolve,reject)=>{req.on("data",chunk=>chunks.push(chunk));req.on("end",resolve);req.on("error",reject);});
      const rawBody=Buffer.concat(chunks);
      const payMongoSignature=req.headers["x-paymongo-signature"];
      if(payMongoSignature) {
        if(!process.env.PAYMONGO_WEBHOOK_SECRET) return sendJson(res,503,{error:"PayMongo webhook is not configured"});
        if(!payMongoSignatureValid(rawBody,payMongoSignature,process.env.PAYMONGO_WEBHOOK_SECRET)) {
          return sendJson(res,400,{error:"Invalid PayMongo webhook signature"});
        }
        let event;
        try {event=JSON.parse(rawBody.toString("utf8"));} catch {return sendJson(res,400,{error:"Invalid PayMongo webhook payload"});}
        const {type,session}=payMongoEvent(event);
        if(type==="checkout_session.payment.paid") {
          const sessionId=session?.id;
          if(!sessionId) return sendJson(res,400,{error:"PayMongo checkout session is missing"});
          const payment=db.prepare("SELECT * FROM payments WHERE provider_reference=? AND provider='paymongo'").get(sessionId);
          const order=payment&&getOrder(payment.order_id);
          if(!payment||!order||order.payment_method!=="paymongo"||session?.attributes?.reference_number!==order.id) {
            return sendJson(res,400,{error:"PayMongo payment does not match an order"});
          }
          const paid=Array.isArray(session?.attributes?.payments)
            ?session.attributes.payments.find(entry=>String(entry?.attributes?.status).toLowerCase()==="paid")
            :null;
          const paidAmount=Number(paid?.attributes?.amount);
          const currency=String(paid?.attributes?.currency||"").toUpperCase();
          if(!Number.isSafeInteger(paidAmount)||currency!=="PHP"||paidAmount!==Math.round(order.total*100)) {
            return sendJson(res,400,{error:"PayMongo payment amount or currency does not match the order"});
          }
          const now=new Date().toISOString();
          db.exec("BEGIN");
          try {
            db.prepare("UPDATE payments SET status='paid',raw_response=?,updated_at=? WHERE provider_reference=? AND provider='paymongo'")
              .run(rawBody.toString("utf8"),now,sessionId);
            db.prepare("UPDATE orders SET payment_status='paid',payment_method='paymongo',updated_at=? WHERE id=?")
              .run(now,order.id);
            db.exec("COMMIT");
          } catch(error) {
            db.exec("ROLLBACK");
            throw error;
          }
        }
        return sendJson(res,200,{received:true});
      }
      if(!stripe) return sendJson(res,503,{error:"Stripe webhook is not configured"});
      let event;
      try {event=stripe.webhooks.constructEvent(rawBody,req.headers["stripe-signature"]||"",process.env.STRIPE_WEBHOOK_SECRET||"");}
      catch(error){return sendJson(res,400,{error:"Invalid webhook signature"});}
      if(event.type==="payment_intent.succeeded") {
        const intent=event.data.object, orderId=intent.metadata?.orderId;
        const payment=db.prepare("SELECT * FROM payments WHERE provider_reference=? AND provider='stripe'").get(intent.id);
        const order=orderId&&getOrder(orderId);
        if(!payment||payment.order_id!==orderId||!order) return sendJson(res,400,{error:"Payment does not match an order"});
        if(intent.currency!=="php"||intent.amount_received!==Math.round(order.total*100)) {
          return sendJson(res,400,{error:"Payment amount does not match the order"});
        }
        const now=new Date().toISOString();
        db.exec("BEGIN");
        try {
          db.prepare("UPDATE payments SET status='paid',raw_response=?,updated_at=? WHERE provider_reference=?")
            .run(JSON.stringify(intent),now,intent.id);
          db.prepare("UPDATE orders SET payment_status='paid',payment_method='stripe',updated_at=? WHERE id=?")
            .run(now,orderId);
          db.exec("COMMIT");
        } catch(error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      if(event.type==="payment_intent.payment_failed"||event.type==="payment_intent.canceled") {
        const intent=event.data.object, orderId=intent.metadata?.orderId;
        const payment=db.prepare("SELECT order_id FROM payments WHERE provider_reference=? AND provider='stripe'").get(intent.id);
        if(!payment||payment.order_id!==orderId) return sendJson(res,400,{error:"Payment does not match an order"});
        const now=new Date().toISOString();
        db.exec("BEGIN");
        try {
          db.prepare("UPDATE payments SET status='failed',raw_response=?,updated_at=? WHERE provider_reference=?")
            .run(JSON.stringify(intent),now,intent.id);
          db.prepare("UPDATE orders SET payment_status='failed',updated_at=? WHERE id=? AND payment_status!='paid'")
            .run(now,orderId);
          db.exec("COMMIT");
        } catch(error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      return sendJson(res,200,{received:true});
    }
    if(method==="GET"&&url.pathname==="/api/admin/dashboard") {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      const branch=requireActiveBranch(url.searchParams.get("branch_id"));
      const totalOrders=db.prepare("SELECT COUNT(*) count FROM orders WHERE branch_id=?").get(branch.id).count;
      const active=db.prepare("SELECT COUNT(*) count FROM orders WHERE branch_id=? AND status IN ('pending','accepted','preparing')").get(branch.id).count;
      const sales=db.prepare("SELECT COALESCE(SUM(total),0) sales FROM orders WHERE branch_id=? AND payment_status='paid'").get(branch.id).sales;
      return sendJson(res,200,{totalOrders,activeOrders:active,totalSales:sales});
    }
    if(method==="GET"&&url.pathname==="/api/admin/branches") {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      return sendJson(res,200,db.prepare("SELECT * FROM branches ORDER BY name").all());
    }
    if(method==="POST"&&url.pathname==="/api/admin/branches") {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const body=await readJson(req);
      const name=typeof body.name==="string"?body.name.trim():"";
      const location=typeof body.location==="string"?body.location.trim():"";
      if(!name||name.length>120||location.length>500
        ||(body.location!==undefined&&typeof body.location!=="string")
        ||(body.is_active!==undefined&&typeof body.is_active!=="boolean")) {
        return sendJson(res,400,{error:"Provide a branch name (up to 120 characters) and location (up to 500 characters)"});
      }
      if(db.prepare("SELECT 1 FROM branches WHERE name=? COLLATE NOCASE").get(name)) {
        return sendJson(res,409,{error:"A business branch with that name already exists"});
      }
      const now=new Date().toISOString();
      const id=crypto.randomUUID();
      db.prepare("INSERT INTO branches (id,name,location,is_active,created_at) VALUES (?,?,?,?,?)")
        .run(id,name,location||null,body.is_active===false?0:1,now);
      return sendJson(res,201,db.prepare("SELECT * FROM branches WHERE id=?").get(id));
    }
    const businessBranchMatch=url.pathname.match(/^\/api\/admin\/branches\/([0-9a-f-]{36})$/i);
    if(method==="PATCH"&&businessBranchMatch) {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const body=await readJson(req),existing=db.prepare("SELECT * FROM branches WHERE id=?").get(businessBranchMatch[1]);
      if(!existing) return sendJson(res,404,{error:"Branch not found"});
      if(body.name===undefined&&body.location===undefined&&body.is_active===undefined) {
        return sendJson(res,400,{error:"Provide at least one branch field to update"});
      }
      const name=body.name===undefined?existing.name:(typeof body.name==="string"?body.name.trim():"");
      const location=body.location===undefined?existing.location:(typeof body.location==="string"?body.location.trim():null);
      if(!name||name.length>120||(body.location!==undefined&&location===null)||location?.length>500
        ||(body.is_active!==undefined&&typeof body.is_active!=="boolean")) {
        return sendJson(res,400,{error:"Branch name or location is invalid"});
      }
      if(db.prepare("SELECT 1 FROM branches WHERE name=? COLLATE NOCASE AND id<>?").get(name,existing.id)) {
        return sendJson(res,409,{error:"A business branch with that name already exists"});
      }
      const isActive=body.is_active===undefined?existing.is_active:(body.is_active?1:0);
      db.prepare("UPDATE branches SET name=?,location=?,is_active=? WHERE id=?")
        .run(name,location, isActive,existing.id);
      return sendJson(res,200,db.prepare("SELECT * FROM branches WHERE id=?").get(existing.id));
    }
    if(method==="GET"&&url.pathname==="/api/admin/tables") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const branch=requireActiveBranch(url.searchParams.get("branch_id"));
      return sendJson(res,200,db.prepare("SELECT * FROM tables WHERE branch_id=? ORDER BY table_number").all(branch.id));
    }
    if(method==="POST"&&url.pathname==="/api/admin/tables") {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const body=await readJson(req);
      if(typeof body.tableNumber!=="string"||!body.tableNumber.trim()) return sendJson(res,400,{error:"Table number is required"});
      const branch=requireActiveBranch(body.branchId);
      if(db.prepare("SELECT 1 FROM tables WHERE branch_id=? AND table_number=?").get(branch.id,body.tableNumber.trim())) {
        return sendJson(res,409,{error:"A table with that number already exists at this branch"});
      }
      db.prepare("INSERT INTO tables (table_number,name,branch_id,active,qr_token) VALUES (?,?,?,?,?)")
        .run(body.tableNumber.trim(),body.name||"",branch.id,body.active===false?0:1,crypto.randomUUID());
      return sendJson(res,201,db.prepare("SELECT * FROM tables WHERE branch_id=? AND table_number=?").get(branch.id,body.tableNumber.trim()));
    }
    const productAdminRoute=url.pathname.match(/^\/api\/admin\/products(?:\/\d+)?$/);
    if(productAdminRoute&&["POST","PUT","PATCH","DELETE"].includes(method)) {
      const roles=method==="DELETE"?["admin"]:["admin","staff"];
      const auth=requireAuth(req,res,roles); if(!auth)return;
      return sendJson(res,405,{error:"Product management is read-only"});
    }
    const tableMatch=url.pathname.match(/^\/api\/admin\/tables\/(\d+)$/);
    if(method==="PATCH"&&tableMatch) {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const body=await readJson(req), existing=db.prepare("SELECT * FROM tables WHERE id=?").get(Number(tableMatch[1]));
      if(!existing) return sendJson(res,404,{error:"Table not found"});
      const branch=requireActiveBranch(url.searchParams.get("branch_id"));
      if(existing.branch_id!==branch.id) return sendJson(res,404,{error:"Table not found"});
      if(body.tableNumber!==undefined&&typeof body.tableNumber!=="string") return sendJson(res,400,{error:"Table number must be text"});
      if(body.tableNumber!==undefined&&!body.tableNumber.trim()) return sendJson(res,400,{error:"Table number is required"});
      const nextNumber=body.tableNumber?.trim()||existing.table_number;
      if(db.prepare("SELECT 1 FROM tables WHERE branch_id=? AND table_number=? AND id<>?").get(branch.id,nextNumber,existing.id)) {
        return sendJson(res,409,{error:"A table with that number already exists"});
      }
      db.prepare("UPDATE tables SET table_number=?,name=?,active=? WHERE id=?").run(
        nextNumber,body.name??existing.name,
        body.active===undefined?existing.active:(body.active?1:0),existing.id);
      return sendJson(res,200,db.prepare("SELECT * FROM tables WHERE id=?").get(existing.id));
    }
    if(method==="POST"&&url.pathname==="/api/orders/bulk-accept") {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      if(auth.role==="kitchen") return sendJson(res,403,{error:"Kitchen staff cannot accept orders"});
      const body=await readJson(req), branch=requireActiveBranch(body.branchId);
      if(!Array.isArray(body.orderIds)||body.orderIds.length<1||body.orderIds.length>50) {
        return sendJson(res,400,{error:"Provide 1 to 50 order IDs"});
      }
      const accepted=[],failed=[];
      for(const orderId of body.orderIds) {
        const order=db.prepare("SELECT id,status,branch_id FROM orders WHERE id=?").get(orderId);
        if(!order||order.branch_id!==branch.id) {failed.push({orderId,reason:"Order not found"});continue;}
        if(order.status!=="pending") {failed.push({orderId,reason:`Order is ${order.status}`});continue;}
        changeOrderStatus(orderId,"accepted",auth.user_id,auth.role);
        accepted.push(orderId);
      }
      return sendJson(res,200,{accepted,failed});
    }
    if(method==="GET"&&url.pathname==="/api/admin/promotions") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      return sendJson(res,200,db.prepare("SELECT * FROM promotions ORDER BY expires_at DESC").all());
    }
    if(method==="POST"&&url.pathname==="/api/admin/promotions") {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const body=await readJson(req);
      const code=typeof body.code==="string"?body.code.trim().toUpperCase():"";
      const value=Number(body.discountValue);
      if(!/^[A-Z0-9_-]{1,32}$/.test(code)||!["percent","fixed"].includes(body.discountType)
        ||!Number.isFinite(value)||value<0||(body.discountType==="percent"&&value>100)) {
        return sendJson(res,400,{error:"Valid code, discount type and value are required"});
      }
      if(db.prepare("SELECT 1 FROM promotions WHERE code=?").get(code)) return sendJson(res,409,{error:"Promotion code already exists"});
      const startsAt=body.startsAt?Date.parse(body.startsAt):null,expiresAt=body.expiresAt?Date.parse(body.expiresAt):null;
      if((body.startsAt&&(!Number.isFinite(startsAt)||Number.isNaN(startsAt)))
        ||(body.expiresAt&&(!Number.isFinite(expiresAt)||Number.isNaN(expiresAt)))
        ||(expiresAt!==null&&expiresAt<=Date.now())
        ||(startsAt!==null&&expiresAt!==null&&startsAt>=expiresAt)) {
        return sendJson(res,400,{error:"Promotion dates must be valid and expiration must follow the start date"});
      }
      db.prepare(`INSERT INTO promotions (code,description,discount_type,discount_value,starts_at,expires_at,active)
        VALUES (?,?,?,?,?,?,?)`).run(code,body.description||"",body.discountType,value,
        body.startsAt?new Date(startsAt).toISOString():null,body.expiresAt?new Date(expiresAt).toISOString():null,body.active===false?0:1);
      return sendJson(res,201,db.prepare("SELECT * FROM promotions WHERE code=?").get(code));
    }
    if(method==="GET"&&url.pathname==="/api/admin/qr") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const baseUrl=url.searchParams.get("baseUrl")||"http://127.0.0.1:4173";
      const branch=requireActiveBranch(url.searchParams.get("branch_id"));
      const tableNumber=url.searchParams.get("tableNumber");
      if(tableNumber) {
        const table=db.prepare("SELECT * FROM tables WHERE branch_id=? AND table_number=? AND active=1")
          .get(branch.id,tableNumber);
        if(!table) return sendJson(res,404,{error:"Table not found"});
        return sendJson(res,200,{table:table.table_number,name:table.name,branch_name:branch.name,
          dataUrl:await QRCode.toDataURL(`${baseUrl}/?table=${encodeURIComponent(table.table_number)}&token=${encodeURIComponent(table.qr_token)}`,{width:300,margin:1})});
      }
      const tables=db.prepare("SELECT * FROM tables WHERE active=1 AND branch_id=?").all(branch.id);
      const qr=await Promise.all(tables.map(async t=>({
        table:t.table_number,
        branch:branch.name,
        dataUrl:await QRCode.toDataURL(`${baseUrl}/?table=${encodeURIComponent(t.table_number)}&token=${encodeURIComponent(t.qr_token)}`,{width:300,margin:1})
      })));
      return sendJson(res,200,qr);
    }

    const publicPath=url.pathname==="/"?"index.html":decodeURIComponent(url.pathname.slice(1));
    const filePath=path.resolve(root,publicPath);
    if(!filePath.startsWith(root+path.sep)||!fs.existsSync(filePath)||fs.statSync(filePath).isDirectory()) {res.writeHead(404);return res.end("Not found");}
    const ext=path.extname(filePath),types={".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json",".png":"image/png",".jpg":"image/jpeg",".svg":"image/svg+xml"};
    res.writeHead(200,{"Content-Type":types[ext]||"application/octet-stream"});
    fs.createReadStream(filePath).pipe(res);
  } catch(error) {
    const status=error.status||500;
    if(status>=500) console.error("Request failed",error);
    sendJson(res,status,{error:error.message||"Request failed"});
  }
});

const port=Number(process.env.PORT||4173);
server.listen(port,"127.0.0.1",()=>console.log(`Kape ni Matawaran running at http://127.0.0.1:${port}`));
