const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");
const QRCode = require("qrcode");
const stripe = process.env.STRIPE_SECRET_KEY ? require("stripe")(process.env.STRIPE_SECRET_KEY) : null;

const root = __dirname;
const db = new DatabaseSync(path.join(root, "data.sqlite"));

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
    id INTEGER PRIMARY KEY AUTOINCREMENT, table_number TEXT UNIQUE NOT NULL, name TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS promotions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, description TEXT,
    discount_type TEXT NOT NULL CHECK(discount_type IN ('percent','fixed')),
    discount_value REAL NOT NULL CHECK(discount_value >= 0), starts_at TEXT, expires_at TEXT,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), table_id INTEGER REFERENCES tables(id),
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

function seed() {
  const now = new Date().toISOString();
  db.exec("INSERT OR IGNORE INTO roles (name) VALUES ('customer'),('staff'),('admin'),('kitchen')");
  db.exec("INSERT OR IGNORE INTO categories (name,sort_order) VALUES ('Coffee',1),('Non-Coffee',2),('Pastries',3),('Meals',4)");
  db.exec("INSERT OR IGNORE INTO tables (table_number,name,active) VALUES ('05','Dine In Area',1),('06','Dine In Area',1),('10','Window Table',1)");
  db.exec("INSERT OR IGNORE INTO promotions (code,description,discount_type,discount_value,expires_at,active) VALUES ('WELCOME10','10% welcome discount','percent',10,datetime('now','+365 days'),1)");

  const count = db.prepare("SELECT COUNT(*) AS count FROM products").get().count;
  if (!count) {
    const insert = db.prepare("INSERT INTO products (name,description,category_id,price,image_url,available,featured,stock) VALUES (?,?,?,?,?,?,?,?)");
    const cat = name => db.prepare("SELECT id FROM categories WHERE name=?").get(name).id;
    insert.run("Caramel Latte","Smooth espresso with caramel",cat("Coffee"),4.5,"",1,1,50);
    insert.run("Matcha Latte","Premium Japanese matcha",cat("Non-Coffee"),5,"",1,1,50);
    insert.run("Cold Brew","12-hour slow-steeped coffee",cat("Coffee"),4.8,"",1,1,50);
    insert.run("Butter Croissant","Butter-baked and flaky",cat("Pastries"),3.2,"",1,1,30);
    insert.run("Iced Americano","Espresso over ice",cat("Coffee"),3.9,"",1,0,40);
    insert.run("Chicken Pesto","Grilled chicken, pesto and cheese",cat("Meals"),7.5,"",1,0,20);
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
function readJson(req) {
  return new Promise((resolve,reject) => {
    let body=""; req.on("data",chunk => {body += chunk; if(body.length>2e6) reject(new Error("Request too large"));});
    req.on("end",() => {try {resolve(body ? JSON.parse(body) : {});} catch {reject(new Error("Invalid JSON"));}});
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

function validateTable(tableNumber) {
  if (!tableNumber) return null;
  return db.prepare("SELECT id,table_number,name,active FROM tables WHERE table_number=?").get(tableNumber);
}
function validatePromotion(code,subtotal) {
  if(!code) return {discount:0,promotion:null};
  const now=new Date().toISOString();
  const promo=db.prepare("SELECT * FROM promotions WHERE code=? COLLATE NOCASE AND active=1").get(code);
  if(!promo) throw new Error("Invalid promotional code");
  if(promo.starts_at && promo.starts_at>now) throw new Error("Promotional code is not active");
  if(promo.expires_at && promo.expires_at<now) throw new Error("Promotional code has expired");
  const discount=promo.discount_type==="percent" ? subtotal*promo.discount_value/100 : promo.discount_value;
  return {discount:Math.min(discount,subtotal),promotion:promo};
}
function createOrder(payload) {
  if(!Array.isArray(payload.items) || !payload.items.length) throw new Error("At least one item is required");
  const orderTypeText=String(payload.orderType||"dine-in").toLowerCase();
  const isTakeout=orderTypeText==="takeout"||orderTypeText.includes("take");
  let table=null;
  if(!isTakeout) {
    table=validateTable(payload.tableNumber);
    if(!table || !table.active) throw new Error("Invalid or inactive table");
  }
  db.exec("BEGIN");
  try {
    let subtotal=0;
    const normalized=[];
    for(const item of payload.items) {
      if(!Number.isInteger(item.quantity) || item.quantity<1) throw new Error("Invalid item quantity");
      const product=db.prepare("SELECT id,name,price,available,stock FROM products WHERE id=?").get(item.productId);
      if(!product) throw new Error("Product not found");
      if(!product.available) throw new Error(product.name+" is unavailable");
      if(product.stock<item.quantity) throw new Error(product.name+" is out of stock");
      const size=item.sizeId ? db.prepare("SELECT name,price_adjustment FROM product_sizes WHERE id=? AND product_id=?").get(item.sizeId,product.id) : null;
      let unit=product.price+(size?.price_adjustment || 0);
      const addOns=[];
      if(Array.isArray(item.addOnIds)) {
        for(const addOnId of item.addOnIds) {
          const addOn=db.prepare("SELECT id,name,price FROM product_options WHERE id=? AND product_id=?").get(addOnId,product.id);
          if(addOn) {unit += addOn.price; addOns.push({id:addOn.id,name:addOn.name,price:addOn.price});}
        }
      }
      subtotal += unit*item.quantity;
      normalized.push({productId:product.id,name:product.name,quantity:item.quantity,unitPrice:unit,
        customizations:JSON.stringify({size:size?.name||null,temperature:item.temperature||null,addOns}),
        specialInstructions:typeof item.specialInstructions==="string"?item.specialInstructions.slice(0,500):null});
      db.prepare("UPDATE products SET stock=stock-? WHERE id=?").run(item.quantity,product.id);
    }
    const promo=validatePromotion(payload.promoCode,subtotal);
    const total=Math.max(0,subtotal-promo.discount);
    const now=new Date().toISOString();
    let id;
    do {id="BR-"+crypto.randomBytes(3).toString("hex").toUpperCase();} while(db.prepare("SELECT 1 FROM orders WHERE id=?").get(id));
    db.prepare(`INSERT INTO orders (id,table_id,order_type,service_type,status,payment_status,payment_method,
      subtotal,discount,total,notes,estimated_minutes,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id,table?.id||null,isTakeout?"takeout":"dine-in",
      payload.serviceType||"counter", "pending","unpaid",payload.paymentMethod||"cash",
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
  const row=db.prepare("SELECT o.*,t.table_number FROM orders o LEFT JOIN tables t ON t.id=o.table_id WHERE o.id=?").get(id);
  if(!row) return null;
  const items=db.prepare("SELECT oi.*,p.available,p.stock FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE oi.order_id=?").all(id)
    .map(i=>({...i,customizations:JSON.parse(i.customizations||"{}")}));
  const history=db.prepare("SELECT status,changed_at FROM order_status_history WHERE order_id=? ORDER BY changed_at").all(id);
  return {...row,items,history};
}

const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,"http://localhost");
  const method=req.method;
  try {
    if(method==="GET"&&url.pathname==="/api/tables/validate") {
      const table=validateTable(url.searchParams.get("number"));
      return table ? sendJson(res,table.active?200:410,{valid:table.active,table}) : sendJson(res,404,{valid:false,error:"Table not found"});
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
      try {const result=validatePromotion(url.searchParams.get("code"),Number(url.searchParams.get("subtotal")||0));return sendJson(res,200,{valid:true,discount:result.discount,code:result.promotion.code});}
      catch(e){return sendJson(res,400,{valid:false,error:e.message});}
    }
    if(method==="POST"&&url.pathname==="/api/orders") {
      const order=createOrder(await readJson(req));
      return sendJson(res,201,order);
    }
    if(method==="GET"&&url.pathname==="/api/orders") {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      const rows=db.prepare("SELECT o.*,t.table_number FROM orders o LEFT JOIN tables t ON t.id=o.table_id ORDER BY o.created_at DESC").all();
      return sendJson(res,200,rows.map(r=>({...r,items:db.prepare("SELECT * FROM order_items WHERE order_id=?").all(r.id)})));
    }
    const orderMatch=url.pathname.match(/^\/api\/orders\/([^/]+)$/);
    if(method==="GET"&&orderMatch) {
      const order=getOrder(orderMatch[1]); return order?sendJson(res,200,order):sendJson(res,404,{error:"Order not found"});
    }
    if(method==="PATCH"&&orderMatch) {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      const body=await readJson(req);
      const allowed=["pending","accepted","preparing","ready","completed","rejected"];
      if(!allowed.includes(body.status)) return sendJson(res,400,{error:"Invalid status"});
      const now=new Date().toISOString();
      db.prepare("UPDATE orders SET status=?,updated_at=? WHERE id=?").run(body.status,now,orderMatch[1]);
      db.prepare("INSERT INTO order_status_history (order_id,status,changed_by,changed_at) VALUES (?,?,?,?)").run(orderMatch[1],body.status,auth.user_id,now);
      return sendJson(res,200,getOrder(orderMatch[1]));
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
      return sendJson(res,200,{cash:true,card:Boolean(stripe),digitalWallet:Boolean(stripe)});
    }
    if(method==="POST"&&url.pathname==="/api/payments/create") {
      const body=await readJson(req), order=getOrder(body.orderId);
      if(!order) return sendJson(res,404,{error:"Order not found"});
      if(!stripe) return sendJson(res,503,{error:"Stripe sandbox is not configured"});
      const intent=await stripe.paymentIntents.create({amount:Math.round(order.total*100),currency:"php",
        automatic_payment_methods:{enabled:true},metadata:{orderId:order.id}});
      db.prepare("INSERT INTO payments (order_id,provider,provider_reference,amount,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
        .run(order.id,"stripe",intent.id,order.total,"requires_confirmation",new Date().toISOString(),new Date().toISOString());
      return sendJson(res,200,{clientSecret:intent.client_secret});
    }
    if(method==="POST"&&url.pathname==="/api/payments/webhook") {
      if(!stripe) return sendJson(res,503,{error:"Stripe sandbox is not configured"});
      const chunks=[];
      await new Promise((resolve,reject)=>{req.on("data",chunk=>chunks.push(chunk));req.on("end",resolve);req.on("error",reject);});
      const rawBody=Buffer.concat(chunks);
      let event;
      try {event=stripe.webhooks.constructEvent(rawBody,req.headers["stripe-signature"]||"",process.env.STRIPE_WEBHOOK_SECRET||"");}
      catch(error){return sendJson(res,400,{error:"Invalid webhook signature"});}
      if(event.type==="payment_intent.succeeded") {
        const intent=event.data.object, orderId=intent.metadata?.orderId;
        if(orderId) {
          const now=new Date().toISOString();
          db.prepare("UPDATE payments SET status='paid',raw_response=?,updated_at=? WHERE provider_reference=?").run(JSON.stringify(intent),now,intent.id);
          db.prepare("UPDATE orders SET payment_status='paid',payment_method='stripe',updated_at=? WHERE id=?").run(now,orderId);
        }
      }
      if(event.type==="payment_intent.payment_failed") {
        const intent=event.data.object, orderId=intent.metadata?.orderId;
        if(orderId) {
          const now=new Date().toISOString();
          db.prepare("UPDATE payments SET status='failed',raw_response=?,updated_at=? WHERE provider_reference=?").run(JSON.stringify(intent),now,intent.id);
        }
      }
      return sendJson(res,200,{received:true});
    }
    if(method==="GET"&&url.pathname==="/api/admin/dashboard") {
      const auth=requireAuth(req,res,['staff','admin','kitchen']); if(!auth)return;
      const totalOrders=db.prepare("SELECT COUNT(*) count FROM orders").get().count;
      const active=db.prepare("SELECT COUNT(*) count FROM orders WHERE status IN ('pending','accepted','preparing')").get().count;
      const sales=db.prepare("SELECT COALESCE(SUM(total),0) sales FROM orders WHERE payment_status='paid'").get().sales;
      return sendJson(res,200,{totalOrders,activeOrders:active,totalSales:sales});
    }
    if(method==="GET"&&url.pathname==="/api/admin/tables") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      return sendJson(res,200,db.prepare("SELECT * FROM tables ORDER BY table_number").all());
    }
    if(method==="POST"&&url.pathname==="/api/admin/tables") {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const body=await readJson(req);
      if(!body.tableNumber?.trim()) return sendJson(res,400,{error:"Table number is required"});
      db.prepare("INSERT INTO tables (table_number,name,active) VALUES (?,?,?)").run(body.tableNumber.trim(),body.name||"",body.active===false?0:1);
      return sendJson(res,201,db.prepare("SELECT * FROM tables WHERE table_number=?").get(body.tableNumber.trim()));
    }
    if(method==="POST"&&url.pathname=== "/api/admin/products") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const body=await readJson(req), cat=db.prepare("SELECT id FROM categories WHERE name=?").get(body.category);
      if(!cat||!body.name||!Number.isFinite(Number(body.price))) return sendJson(res,400,{error:"Valid category, name and price are required"});
      const info=db.prepare("INSERT INTO products (name,description,category_id,price,image_url,available,featured,stock) VALUES (?,?,?,?,?,?,?,?)")
        .run(body.name,body.description||"",cat.id,Number(body.price),body.imageUrl||"",body.available===false?0:1,body.featured?1:0,Number(body.stock||0));
      return sendJson(res,201,db.prepare("SELECT * FROM products WHERE id=?").get(Number(info.lastInsertRowid)));
    }
    const productMatch=url.pathname.match(/^\/api\/admin\/products\/(\d+)$/);
    if(method==="PATCH"&&productMatch) {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const body=await readJson(req), existing=db.prepare("SELECT * FROM products WHERE id=?").get(Number(productMatch[1]));
      if(!existing) return sendJson(res,404,{error:"Product not found"});
      const cat=body.category ? db.prepare("SELECT id FROM categories WHERE name=?").get(body.category) : null;
      db.prepare(`UPDATE products SET name=?,description=?,category_id=?,price=?,image_url=?,available=?,featured=?,stock=? WHERE id=?`).run(
        body.name??existing.name,body.description??existing.description,cat?.id??existing.category_id,
        Number.isFinite(Number(body.price))?Number(body.price):existing.price,body.imageUrl??existing.image_url,
        body.available===undefined?existing.available:(body.available?1:0),body.featured===undefined?existing.featured:(body.featured?1:0),
        Number.isFinite(Number(body.stock))?Number(body.stock):existing.stock,existing.id);
      return sendJson(res,200,db.prepare("SELECT * FROM products WHERE id=?").get(existing.id));
    }
    if(method==="DELETE"&&productMatch) {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const result=db.prepare("DELETE FROM products WHERE id=?").run(Number(productMatch[1]));
      return result.changes?sendJson(res,200,{deleted:true}):sendJson(res,404,{error:"Product not found"});
    }
    const tableMatch=url.pathname.match(/^\/api\/admin\/tables\/(\d+)$/);
    if(method==="PATCH"&&tableMatch) {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const body=await readJson(req), existing=db.prepare("SELECT * FROM tables WHERE id=?").get(Number(tableMatch[1]));
      if(!existing) return sendJson(res,404,{error:"Table not found"});
      db.prepare("UPDATE tables SET table_number=?,name=?,active=? WHERE id=?").run(
        body.tableNumber?.trim()||existing.table_number,body.name??existing.name,
        body.active===undefined?existing.active:(body.active?1:0),existing.id);
      return sendJson(res,200,db.prepare("SELECT * FROM tables WHERE id=?").get(existing.id));
    }
    if(method==="GET"&&url.pathname==="/api/admin/promotions") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      return sendJson(res,200,db.prepare("SELECT * FROM promotions ORDER BY expires_at DESC").all());
    }
    if(method==="POST"&&url.pathname==="/api/admin/promotions") {
      const auth=requireAuth(req,res,['admin']); if(!auth)return;
      const body=await readJson(req);
      if(!body.code?.trim()||!["percent","fixed"].includes(body.discountType)||!Number.isFinite(Number(body.discountValue)))
        return sendJson(res,400,{error:"Valid code, discount type and value are required"});
      db.prepare(`INSERT INTO promotions (code,description,discount_type,discount_value,starts_at,expires_at,active)
        VALUES (?,?,?,?,?,?,?)`).run(body.code.trim().toUpper(),body.description||"",body.discountType,Number(body.discountValue),
        body.startsAt||null,body.expiresAt||null,body.active===false?0:1);
      return sendJson(res,201,db.prepare("SELECT * FROM promotions WHERE code=?").get(body.code.trim().toUpper()));
    }
    if(method==="GET"&&url.pathname==="/api/admin/qr") {
      const auth=requireAuth(req,res,['admin','staff']); if(!auth)return;
      const baseUrl=url.searchParams.get("baseUrl")||"http://127.0.0.1:4173";
      const tables=db.prepare("SELECT * FROM tables WHERE active=1").all();
      const qr=await Promise.all(tables.map(async t=>({table:t.table_number,dataUrl:await QRCode.toDataURL(`${baseUrl}/?table=${encodeURIComponent(t.table_number)}`,{width:300,margin:1})})));
      return sendJson(res,200,qr);
    }

    const publicPath=url.pathname==="/"?"index.html":decodeURIComponent(url.pathname.slice(1));
    const filePath=path.resolve(root,publicPath);
    if(!filePath.startsWith(root+path.sep)||!fs.existsSync(filePath)||fs.statSync(filePath).isDirectory()) {res.writeHead(404);return res.end("Not found");}
    const ext=path.extname(filePath),types={".html":"text/html",".css":"text/css",".js":"text/javascript",".json":"application/json",".png":"image/png",".jpg":"image/jpeg",".svg":"image/svg+xml"};
    res.writeHead(200,{"Content-Type":types[ext]||"application/octet-stream"});
    fs.createReadStream(filePath).pipe(res);
  } catch(error) {
    sendJson(res,400,{error:error.message||"Request failed"});
  }
});

const port=Number(process.env.PORT||4173);
server.listen(port,"127.0.0.1",()=>console.log(`Kape ni Matawaran running at http://127.0.0.1:${port}`));
