# Quick Start: Supabase Integration

## 🚀 Fast Setup (5 Minutes)

### Step 1: Run Setup Script
```bash
npm run setup:supabase
```

The script will prompt you for:
- Supabase Project URL
- Anon/Public Key
- Service Role Key
- Port (optional, default: 4173)

### Step 2: Apply Database Migrations

**Option A: Supabase CLI (Recommended)**
```bash
# Install Supabase CLI globally
npm install -g supabase

# Login to Supabase
supabase login

# Link your project (get ref from your Supabase URL)
supabase link --project-ref YOUR_PROJECT_REF

# Push migrations
supabase db push
```

**Option B: Manual SQL**
1. Open Supabase SQL Editor: https://supabase.com/dashboard
2. Copy and run `supabase/migrations/20261127110010_initial_vercel_schema.sql`
3. Copy and run `supabase/migrations/20261127110107_add_foreign_key_indexes.sql`
4. Copy and run `supabase/migrations/20261201122851_mark_unpaid_orders_paid_on_acceptance.sql`
5. Copy and run `supabase/migrations/20261201130446_branch_scoped_operations.sql` to associate existing tables and orders with the existing `public.branches` records. This migration does not create a branches or inventory table; it assigns existing rows to Main Branch (or the first active branch) and scopes tables and orders by branch.

### Step 3: Create Admin User

1. **In Supabase Dashboard:**
   - Go to Authentication > Users
   - Click "Add user" > "Create new user"
   - Enter email: `admin@kapenimatawaran.local`
   - Enter password (save it!)
   - Copy the User ID (UUID)

2. **In SQL Editor, run:**
```sql
INSERT INTO public.staff_profiles (user_id, role_id, display_name)
VALUES (
  'YOUR_USER_UUID_HERE',  -- Replace with actual UUID
  (SELECT id FROM public.roles WHERE name = 'admin'),
  'Admin User'
);
```

### Step 4: Validate Setup
```bash
npm run validate:supabase
```

Should show all ✅ checks passed!

### Step 5: Start Application
```bash
npm start
```

Visit: http://localhost:4173/admin.html

---

## 📝 Where to Get Credentials

### Supabase Dashboard
1. Go to: https://supabase.com/dashboard
2. Select your project
3. Navigate to: **Settings** > **API**

You'll find:
- **Project URL**: `https://xxxxxxxxxxxxx.supabase.co`
- **Project API keys:**
  - `anon` / `public` - Use for SUPABASE_PUBLISHABLE_KEY
  - `service_role` - Use for SUPABASE_SECRET_KEY (keep secret!)

---

## 🔧 Troubleshooting

### Issue: "Database service is not configured"
**Fix:** Environment variables missing or incorrect
```bash
# Check .env file exists
ls -la .env

# Verify variables are set
npm run validate:supabase
```

### Issue: "The database schema is not initialized"
**Fix:** Migrations not applied
```bash
# Using CLI
supabase db push

# Or apply manually in SQL Editor
```

### Issue: "Invalid credentials" on login
**Fix:** User exists but no staff profile
```bash
# Verify user exists in Supabase Auth
# Then run INSERT query from Step 3
```

### Issue: Can't connect to Supabase
**Fix:** Check credentials and network
```bash
# Test connection
npm run validate:supabase

# Common issues:
# - Wrong URL format (must include https://)
# - Keys don't start with 'eyJ'
# - Firewall blocking connection
```

---

## 📂 Files Created

After setup, you'll have:
- `.env` - Your configuration (DO NOT COMMIT!)
- Database tables in Supabase
- Admin user ready to login

---

## ✅ Verification Checklist

- [ ] `.env` file created with valid keys
- [ ] All database migrations applied
- [ ] Admin user created in Authentication
- [ ] Staff profile linked to admin role
- [ ] `npm run validate:supabase` shows all green
- [ ] Application starts without errors
- [ ] Can login to admin panel
- [ ] Dashboard loads with data

---

## 🎯 Next Steps After Setup

1. **Add More Products**
   - Login to admin panel
   - Go to Products section
   - Add your coffee menu items

2. **Set Up Tables**
   - Go to Tables & QR section
   - Add your physical tables
   - Generate and print QR codes

3. **Create Staff Accounts**
   - Add users in Supabase Auth
   - Assign roles (admin, staff, kitchen)
   - Link via staff_profiles table

4. **Configure Payments (Optional)**
   - Get Stripe keys
   - Add to .env file
   - Test payment flow

5. **Deploy to Production**
   - Push code to GitHub
   - Deploy on Vercel/Netlify
   - Set environment variables
   - Test live site

---

## 📚 Additional Resources

- **Full Setup Guide:** [SUPABASE_SETUP.md](./SUPABASE_SETUP.md)
- **Admin Features:** [ADMIN_ENHANCEMENTS.md](./ADMIN_ENHANCEMENTS.md)
- **System Architecture:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Project Overview:** [PROJECT.md](./PROJECT.md)
- **Supabase Docs:** https://supabase.com/docs

---

## 🆘 Need Help?

Run the validation script for diagnostics:
```bash
npm run validate:supabase
```

It will check:
- ✅ .env file exists
- ✅ Environment variables configured
- ✅ Supabase connection working
- ✅ Database schema applied
- ✅ Admin user created

**Still stuck?** Check the detailed [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) guide.
