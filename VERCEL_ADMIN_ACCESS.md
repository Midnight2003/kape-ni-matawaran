# Vercel Deployment Checklist for Admin Access

## ✅ Required Setup Before Admin Panel Works

### 1. Environment Variables in Vercel

Go to Vercel Dashboard → Your Project → Settings → Environment Variables

Add these variables:
```
SUPABASE_URL=https://xxxxx.supabase.co
SUPABASE_PUBLISHABLE_KEY=your_anon_key_here
SUPABASE_SECRET_KEY=your_service_role_key_here
SUPABASE_ANON_KEY=your_anon_key_here
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key_here
```

**Optional (for payments):**
```
STRIPE_SECRET_KEY=sk_test_or_live_key
STRIPE_PUBLISHABLE_KEY=pk_test_or_live_key
STRIPE_WEBHOOK_SECRET=whsec_webhook_secret
```

### 2. Database Migrations Applied

✅ Run both migrations in Supabase SQL Editor:
- `supabase/migrations/20261127110010_initial_vercel_schema.sql`
- `supabase/migrations/20261127110107_add_foreign_key_indexes.sql`

### 3. Admin User Created

✅ In Supabase Dashboard:
1. Go to **Authentication** → **Users**
2. Create a new user with email and password
3. Copy the User ID (UUID)
4. Run in SQL Editor:
```sql
INSERT INTO public.staff_profiles (user_id, role_id, display_name)
VALUES (
  'YOUR_USER_UUID_HERE',
  (SELECT id FROM public.roles WHERE name = 'admin'),
  'Admin User'
);
```

### 4. Redeploy After Environment Variables

After adding environment variables:
1. Go to Vercel Dashboard → Deployments
2. Click on the latest deployment
3. Click the "⋮" menu → "Redeploy"
4. Wait for deployment to complete

---

## 🌐 Accessing Admin Panel

### Production URL
```
https://your-project-name.vercel.app/admin.html
```

### Custom Domain (if configured)
```
https://yourdomain.com/admin.html
```

### Local Testing (before deployment)
```
http://localhost:4173/admin.html
```

---

## 🔐 Login Credentials

Use the email and password you created in Supabase Authentication.

**Example:**
- Email: `admin@kapenimatawaran.local`
- Password: (the one you set)

---

## ❌ Troubleshooting

### "Database service is not configured"
**Fix:** Add Supabase environment variables in Vercel and redeploy

### "Invalid credentials"
**Fix:** Check that:
1. User exists in Supabase Authentication
2. `staff_profiles` entry was created with correct UUID
3. Email/password are correct

### "Session expired"
**Fix:** Just login again - this is normal after long inactivity

### Can't access admin panel (404)
**Fix:** 
- Make sure `admin.html` is in your GitHub repository root
- Verify it was pushed to GitHub
- Redeploy on Vercel

### "The database schema is not initialized"
**Fix:** Run the migration SQL files in Supabase SQL Editor

---

## 🚀 Quick Deploy Steps

1. **Push to GitHub** (already done ✅)
2. **Connect to Vercel** (if not already)
   - Go to vercel.com
   - Import your GitHub repository
3. **Add Environment Variables**
   - Settings → Environment Variables
   - Add all Supabase keys
4. **Deploy**
   - Vercel will auto-deploy
5. **Apply Migrations** (if not done)
   - Run SQL in Supabase
6. **Create Admin User**
   - In Supabase Authentication
7. **Access Admin Panel**
   - `https://your-project.vercel.app/admin.html`

---

## 📱 Mobile Access

The admin panel is fully responsive and works on mobile devices:
- Access the same URL on your phone/tablet
- Login with same credentials
- Full functionality available

---

## 🔗 Useful Links

- **Vercel Dashboard**: https://vercel.com/dashboard
- **Supabase Dashboard**: https://supabase.com/dashboard
- **Your Repo**: https://github.com/Midnight2003/kape-ni-matawaran

---

**TIP:** Bookmark the admin panel URL on your devices for quick access!
