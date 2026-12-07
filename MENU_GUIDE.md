# 🎉 Your Menu is Now Live!

## ✅ What We Just Did

Your Supabase database has been successfully populated with:
- **4 Categories**: Coffee, Non-Coffee, Pastries, Meals
- **18 Products**: Complete menu items with prices and descriptions
- **8 Tables**: Table 1-8 for dine-in orders

---

## 🌐 How to View Your Menu

### **Local Testing**
```bash
npm start
```
Then open: `http://localhost:4173`

### **On Vercel (Production)**
Your menu is automatically available at:
```
https://your-project-name.vercel.app
```

---

## 📋 Current Menu Items

### ☕ Coffee (6 items)
- Espresso - ₱85
- Americano - ₱95
- Cappuccino - ₱115 ⭐ Featured
- Latte - ₱120 ⭐ Featured
- Mocha - ₱130
- Caramel Macchiato - ₱135 ⭐ Featured

### 🥤 Non-Coffee (4 items)
- Hot Chocolate - ₱110
- Matcha Latte - ₱125 ⭐ Featured
- Fruit Tea - ₱95
- Fresh Lemonade - ₱85

### 🥐 Pastries (4 items)
- Croissant - ₱75
- Chocolate Muffin - ₱65
- Blueberry Cheesecake - ₱120 ⭐ Featured
- Cinnamon Roll - ₱85

### 🍽️ Meals (4 items)
- Club Sandwich - ₱185
- Pasta Carbonara - ₱195 ⭐ Featured
- Caesar Salad - ₱155
- Chicken Panini - ₱175

---

## 🛠️ How to Manage Your Menu

### **Option 1: Through Admin Panel** (Recommended)
Access your admin panel at:
```
https://your-project.vercel.app/admin.html
```

Navigate to the **Products** section to:
- Add new products
- Edit existing products
- Change prices
- Mark items as unavailable
- Update descriptions

### **Option 2: Direct Database Access** (Advanced)

#### Add a New Product
Go to Supabase Dashboard → SQL Editor:

```sql
INSERT INTO products (name, description, category_id, price, available, stock, featured)
VALUES (
  'Iced Spanish Latte',           -- Product name
  'Cold coffee with condensed milk', -- Description
  1,                               -- category_id: 1=Coffee, 2=Non-Coffee, 3=Pastries, 4=Meals
  145,                             -- Price in pesos
  true,                            -- Available: true/false
  999,                             -- Stock quantity
  true                             -- Featured on homepage: true/false
);
```

#### Update Product Price
```sql
UPDATE products
SET price = 150
WHERE name = 'Latte';
```

#### Mark Product as Unavailable (Out of Stock)
```sql
UPDATE products
SET available = false
WHERE name = 'Blueberry Cheesecake';
```

#### Add a New Category
```sql
INSERT INTO categories (name, sort_order)
VALUES ('Desserts', 5);
```

---

## 📱 Testing Your Menu

### **Test as a Customer**
1. Open `http://localhost:4173` or your Vercel URL
2. Scan QR code or enter table number
3. Browse categories and products
4. Add items to cart and place order

### **Test Admin Panel**
1. Open `/admin.html`
2. Login with your Supabase admin credentials
3. View incoming orders
4. Accept/reject orders
5. Update order status

---

## 🔧 Helpful Scripts

We've created several utility scripts for you:

### Check What's in Your Database
```bash
node check-database.cjs
```
Shows all categories, products, and tables

### Reseed Database (if needed)
```bash
node seed-database.cjs
```
⚠️ Warning: This adds MORE products. It doesn't clear existing ones first.

### Inspect Database Schema
```bash
node inspect-schema.cjs
```
Shows the structure of your tables

---

## 📊 Database Schema Reference

### Products Table
| Column | Type | Description |
|--------|------|-------------|
| `id` | bigint | Auto-generated ID |
| `name` | text | Product name |
| `description` | text | Product description |
| `category_id` | bigint | 1=Coffee, 2=Non-Coffee, 3=Pastries, 4=Meals |
| `price` | numeric | Price in pesos (e.g., 150.00) |
| `image_url` | text | Optional product image URL |
| `available` | boolean | true = available, false = out of stock |
| `featured` | boolean | true = show on homepage |
| `stock` | integer | Quantity available |

### Categories Table
| Column | Type | Description |
|--------|------|-------------|
| `id` | bigint | Category ID |
| `name` | text | Category name |
| `sort_order` | integer | Display order (1, 2, 3, ...) |

### Tables Table
| Column | Type | Description |
|--------|------|-------------|
| `id` | bigint | Auto-generated ID |
| `table_number` | text | Table number (e.g., "1", "2", "VIP-1") |
| `name` | text | Display name (e.g., "Table 1") |
| `qr_token` | uuid | Unique token for QR code |
| `active` | boolean | true = table is active |

---

## 🎨 Adding Product Images

### **Option 1: Use External URLs**
Upload images to a service like:
- Cloudinary
- Imgur
- Your own image hosting

Then update the product:
```sql
UPDATE products
SET image_url = 'https://your-cdn.com/latte.jpg'
WHERE name = 'Latte';
```

### **Option 2: Use Supabase Storage** (Coming Soon)
Your system supports Supabase Storage for images.

---

## 🚀 Next Steps

1. **Customize the menu** - Edit products to match your actual offerings
2. **Add product images** - Make your menu more appealing
3. **Print QR codes** - Generate QR codes for each table (Admin Panel → QR Codes)
4. **Test ordering flow** - Place a test order and accept it from admin panel
5. **Go live!** - Share your Vercel URL with customers

---

## 💡 Tips

- **Featured products** appear first on the homepage
- **Stock = 999** means "unlimited stock" for drinks
- **Stock < 20** for pastries reflects actual inventory
- Use `available = false` for temporary out-of-stock items
- Use descriptive names and appealing descriptions
- Keep prices as whole numbers for easier reading (₱120 instead of ₱119.99)

---

## 📞 Quick Reference

**Check database contents:**
```bash
node check-database.cjs
```

**Start local server:**
```bash
npm start
```

**Access admin panel:**
```
/admin.html
```

**Supabase Dashboard:**
```
https://supabase.com/dashboard
```

---

## ✅ Your System is Ready!

Your Kape ni Jamie ordering system is now fully functional with:
- ✅ Menu displayed from Supabase database
- ✅ 18 products across 4 categories
- ✅ 8 tables ready for QR codes
- ✅ Admin panel for order management
- ✅ Real-time order notifications

Enjoy your café management system! ☕
