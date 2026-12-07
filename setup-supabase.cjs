#!/usr/bin/env node

/**
 * Supabase Setup Script for Kape ni Jamie
 * This script helps configure your Supabase connection
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function question(prompt) {
  return new Promise(resolve => rl.question(prompt, resolve));
}

async function main() {
  console.log('\n╔════════════════════════════════════════════════════════╗');
  console.log('║   Kape ni Jamie - Supabase Integration Setup          ║');
  console.log('╚════════════════════════════════════════════════════════╝\n');

  console.log('This script will help you configure your Supabase connection.\n');
  console.log('You will need:');
  console.log('  1. Supabase Project URL');
  console.log('  2. Supabase Anon/Public Key');
  console.log('  3. Supabase Service Role Key\n');
  console.log('Find these at: https://supabase.com/dashboard > Settings > API\n');

  const proceed = await question('Do you have your Supabase credentials ready? (yes/no): ');
  
  if (proceed.toLowerCase() !== 'yes' && proceed.toLowerCase() !== 'y') {
    console.log('\n📋 Please get your credentials first, then run this script again.');
    console.log('See SUPABASE_SETUP.md for detailed instructions.\n');
    rl.close();
    return;
  }

  console.log('\n--- Configuration ---\n');

  const supabaseUrl = await question('Supabase Project URL (e.g., https://xxxxx.supabase.co): ');
  if (!supabaseUrl.startsWith('http')) {
    console.error('\n❌ Error: URL must start with http:// or https://');
    rl.close();
    return;
  }

  const anonKey = await question('Supabase Anon/Public Key (starts with eyJ...): ');
  if (!anonKey.startsWith('eyJ')) {
    console.error('\n❌ Error: Anon key should start with "eyJ"');
    rl.close();
    return;
  }

  const serviceKey = await question('Supabase Service Role Key (starts with eyJ...): ');
  if (!serviceKey.startsWith('eyJ')) {
    console.error('\n❌ Error: Service role key should start with "eyJ"');
    rl.close();
    return;
  }

  const port = await question('Local development port (default 4173): ') || '4173';

  const envContent = `# Local Development Configuration
PORT=${port}

# Supabase Configuration
SUPABASE_URL=${supabaseUrl}
SUPABASE_PUBLISHABLE_KEY=${anonKey}
SUPABASE_SECRET_KEY=${serviceKey}
SUPABASE_ANON_KEY=${anonKey}
SUPABASE_SERVICE_ROLE_KEY=${serviceKey}

# Stripe Configuration (Optional - for payment processing)
STRIPE_SECRET_KEY=
STRIPE_PUBLISHABLE_KEY=
STRIPE_WEBHOOK_SECRET=
`;

  const envPath = path.join(process.cwd(), '.env');
  
  if (fs.existsSync(envPath)) {
    const overwrite = await question('\n⚠️  .env file already exists. Overwrite? (yes/no): ');
    if (overwrite.toLowerCase() !== 'yes' && overwrite.toLowerCase() !== 'y') {
      console.log('\n❌ Setup cancelled. Your existing .env file was not modified.\n');
      rl.close();
      return;
    }
  }

  try {
    fs.writeFileSync(envPath, envContent, 'utf8');
    console.log('\n✅ .env file created successfully!\n');
  } catch (error) {
    console.error('\n❌ Error writing .env file:', error.message);
    rl.close();
    return;
  }

  console.log('--- Next Steps ---\n');
  console.log('1. ✅ Environment variables configured');
  console.log('2. ⏳ Apply database migrations');
  console.log('3. ⏳ Create admin user\n');

  const applyMigrations = await question('Would you like guidance on applying migrations? (yes/no): ');
  
  if (applyMigrations.toLowerCase() === 'yes' || applyMigrations.toLowerCase() === 'y') {
    console.log('\n--- Database Migration Options ---\n');
    console.log('Option A: Using Supabase CLI (Recommended)');
    console.log('  1. Install CLI: npm install -g supabase');
    console.log('  2. Login: supabase login');
    console.log('  3. Link project: supabase link --project-ref YOUR_PROJECT_REF');
    console.log('  4. Push migrations: supabase db push\n');
    
    console.log('Option B: Manual via SQL Editor');
    console.log('  1. Go to: ' + supabaseUrl + '/project/default/sql');
    console.log('  2. Run: supabase/migrations/20261127110010_initial_vercel_schema.sql');
    console.log('  3. Run: supabase/migrations/20261127110107_add_foreign_key_indexes.sql\n');
  }

  console.log('--- Create Admin User ---\n');
  console.log('After migrations are applied:');
  console.log('  1. Go to: ' + supabaseUrl + '/project/default/auth/users');
  console.log('  2. Create a new user (email + password)');
  console.log('  3. Copy the User ID (UUID)');
  console.log('  4. Run this SQL in SQL Editor:\n');
  console.log("     INSERT INTO public.staff_profiles (user_id, role_id, display_name)");
  console.log("     VALUES (");
  console.log("       'YOUR_USER_UUID_HERE',");
  console.log("       (SELECT id FROM public.roles WHERE name = 'admin'),");
  console.log("       'Admin User'");
  console.log("     );\n");

  console.log('--- Start Application ---\n');
  console.log('Once setup is complete, run:');
  console.log('  npm start\n');
  console.log('Then visit: http://localhost:' + port + '/admin.html\n');

  console.log('📚 For detailed instructions, see: SUPABASE_SETUP.md\n');

  rl.close();
}

main().catch(error => {
  console.error('\n❌ Setup failed:', error.message);
  rl.close();
  process.exit(1);
});
