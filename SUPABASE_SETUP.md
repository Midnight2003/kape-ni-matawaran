# Supabase Integration Guide for Kape ni Jamie

## Prerequisites
- Active Supabase account and project
- Node.js 22.5.0 or higher installed
- Database migrations ready to apply

## Step 1: Get Your Supabase Credentials

1. Go to your Supabase project dashboard: https://supabase.com/dashboard
2. Select your organization and project
3. Navigate to **Settings** > **API**
4. Copy the following values:
   - **Project URL** (e.g., `https://xxxxxxxxxxxxx.supabase.co`)
   - **anon/public key** (starts with `eyJ...`)
   - **service_role key** (starts with `eyJ...`) - Keep this SECRET!

## Step 2: Create Environment Configuration

Create a `.env` file in your project root with the following content:

```env
PORT=4173
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=your_anon_public_key_here
SUPABASE_SECRET_KEY=your_service_role_key_here
STRIPE_SECRET_KEY=
STRIPE_PUBLISHABLE_KEY=
STRIPE_WEBHOOK_SECRET=
```

**Replace the placeholder values:**
- `SUPABASE_URL` - Your project URL from Step 1
- `SUPABASE_PUBLISHABLE_KEY` - Your anon/public key
- `SUPABASE_SECRET_KEY` - Your service_role key

## Step 3: Apply Database Schema

You have two options:

### Option A: Using Supabase CLI (Recommended)

1. Install Supabase CLI:
   ```bash
   npm install -g supabase
   ```

2. Link your project:
   ```bash
   supabase link --project-ref your-project-ref
   ```

3. Push migrations:
   ```bash
   supabase db push
   ```

### Option B: Manual Migration via SQL Editor

1. Go to your Supabase dashboard
2. Navigate to **SQL Editor**
3. Run the migration files in order:
   - `supabase/migrations/20261127110010_initial_vercel_schema.sql`
   - `supabase/migrations/20261127110107_add_foreign_key_indexes.sql`

## Step 4: Create Admin User

After migrations are applied, create your first admin user:

1. Go to **Authentication** > **Users** in Supabase dashboard
2. Click **Add user** > **Create new user**
3. Enter email and password
4. After user is created, note the **User ID (UUID)**
5. Run this SQL in **SQL Editor**:

```sql
-- Replace 'USER_ID_HERE' with the actual UUID from step 4
INSERT INTO public.staff_profiles (user_id, role_id, display_name)
VALUES (
  'USER_ID_HERE',
  (SELECT id FROM public.roles WHERE name = 'admin'),
  'Admin User'
);
```

## Step 5: Install Dependencies

```bash
npm install
```

## Step 6: Start the Application

```bash
```

The application will be available at `http://localhost:4173`

## Step 7: Test the Connection

1. Open your browser and go to `http://localhost:4173/admin.html`
2. Login with the admin credentials you created
3. You should see the admin dashboard

## Verification Checklist

- [ ] `.env` file created with valid credentials
- [ ] Database migrations applied successfully
- [ ] Admin user created in Supabase Auth
- [ ] Admin profile linked in `staff_profiles` table
- [ ] Application starts without errors
- [ ] Can login to admin panel
- [ ] Can view dashboard and orders

## Troubleshooting

### "Database service is not configured"
- Check that all three Supabase environment variables are set correctly
- Verify URL format: `https://xxxxx.supabase.co`
- Ensure keys start with `eyJ`

### "The database schema is not initialized"
- Migrations haven't been applied yet
- Run migrations using Option A or B above
- Verify tables exist in Supabase Table Editor

### "Invalid credentials" on login
- Verify user exists in Authentication > Users
- Check that `staff_profiles` entry exists for the user
- Ensure role is set to 'admin', 'staff', or 'kitchen'

### "This account is not authorized for staff access"
- User exists but no `staff_profiles` entry
- Run the INSERT statement from Step 4

## Security Best Practices

1. **Never commit `.env` to version control**
   - Already in `.gitignore`
   - Use `.env.example` as template only

2. **Protect your service_role key**
   - Only use in backend/server code
   - Never expose in frontend/client code

3. **Enable Row Level Security (RLS)**
   - Already configured in migrations
   - Review policies in Supabase dashboard

4. **Use strong passwords**
   - For admin accounts
   - Enable MFA if available

## Environment Variables Reference

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No | Local development server port (default: 4173) |
| `SUPABASE_URL` | Yes | Your Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Yes | Public/anon key for client-side |
| `SUPABASE_SECRET_KEY` | Yes | Service role key for server-side |
| `STRIPE_SECRET_KEY` | No | Stripe secret key (if using payments) |
| `STRIPE_PUBLISHABLE_KEY` | No | Stripe publishable key |
| `STRIPE_WEBHOOK_SECRET` | No | Stripe webhook signing secret |

## Production Deployment

When deploying to production (Vercel, Netlify, etc.):

1. Set all environment variables in your hosting platform
2. Ensure HTTPS is enabled
3. Update CORS settings in Supabase if needed
4. Test thoroughly before going live

## Need Help?

- Check `ARCHITECTURE.md` for system overview
- Review `PROJECT.md` for project details
- Check Supabase docs: https://supabase.com/docs

---

**Next Steps:** Once you have your Supabase credentials, follow this guide to complete the integration!
