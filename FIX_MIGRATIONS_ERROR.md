# 🚨 URGENT: Apply Database Migrations

## ❌ Error You're Seeing
```
ERROR: 42P01: relation "public.staff_profiles" does not exist
```

This means the database tables haven't been created yet.

## ✅ Solution: Run Migrations in Supabase

### Step 1: Open Supabase SQL Editor

Go to your Supabase project and open SQL Editor:
- Dashboard → SQL Editor (left sidebar)
- Or direct link: https://supabase.com/dashboard/project/YOUR_PROJECT/sql

### Step 2: Run Migration 1 (Initial Schema)

**Copy ALL the content from this file:**
`supabase/migrations/20261127110010_initial_vercel_schema.sql`

**Paste it into Supabase SQL Editor and click "RUN"**

This will create:
- ✅ `roles` table (admin, staff, kitchen)
- ✅ `staff_profiles` table ← This is what's missing!
- ✅ `categories` table (Coffee, Non-Coffee, etc.)
- ✅ `products` table
- ✅ `product_sizes` table
- ✅ `product_options` table
- ✅ `tables` table
- ✅ `promotions` table
- ✅ `orders` table
- ✅ `order_items` table
- ✅ `payments` table
- ✅ `order_status_history` table
- ✅ Database functions (create_order, set_order_status, etc.)

### Step 3: Run Migration 2 (Indexes)

**Copy ALL the content from this file:**
`supabase/migrations/20261127110107_add_foreign_key_indexes.sql`

**Paste it into Supabase SQL Editor and click "RUN"**

This adds performance indexes.

### Step 4: Verify Tables Exist

Run this in SQL Editor to check:
```sql
SELECT table_name 
FROM information_schema.tables 
WHERE table_schema = 'public' 
ORDER BY table_name;
```

You should see all 12 tables listed.

### Step 5: NOW Create Admin User

After migrations are applied successfully, run your INSERT statement:

```sql
INSERT INTO public.staff_profiles (user_id, role_id, display_name)
VALUES (
  'YOUR_USER_UUID_HERE',  -- Replace with actual UUID from Auth Users
  (SELECT id FROM public.roles WHERE name = 'admin'),
  'Admin User'
);
```

## 🎯 Quick Checklist

- [ ] Open Supabase SQL Editor
- [ ] Copy and run migration 1 file (20261127110010_initial_vercel_schema.sql)
- [ ] Copy and run migration 2 file (20261127110107_add_foreign_key_indexes.sql)
- [ ] Verify tables exist with SELECT query above
- [ ] Create user in Authentication → Users
- [ ] Copy the User ID (UUID)
- [ ] Run INSERT INTO staff_profiles with the UUID
- [ ] Success! Now you can login

## 📂 Migration Files Location

Both migration files are in:
```
C:\Users\hacke\Desktop\PROJECT\KapeNiJamie\supabase\migrations\
```

---

**After completing these steps, the error will be fixed and you can create your admin user!**
