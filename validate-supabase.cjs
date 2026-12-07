#!/usr/bin/env node

/**
 * Supabase Connection Validator
 * Tests your Supabase configuration and database setup
 */

const { createClient } = require('@supabase/supabase-js');

async function validateConnection() {
  console.log('\n╔════════════════════════════════════════════════════════╗');
  console.log('║   Supabase Connection Validator                        ║');
  console.log('╚════════════════════════════════════════════════════════╝\n');

  // Load environment variables
  require('dotenv').config({ path: '.env' });

  const checks = {
    envFile: false,
    envVariables: false,
    connection: false,
    tables: false,
    adminUser: false
  };

  // Check 1: .env file exists
  console.log('⏳ Checking .env file...');
  const fs = require('fs');
  if (!fs.existsSync('.env')) {
    console.log('❌ .env file not found');
    console.log('   Run: node setup-supabase.cjs\n');
    return;
  }
  checks.envFile = true;
  console.log('✅ .env file exists\n');

  // Check 2: Environment variables
  console.log('⏳ Checking environment variables...');
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !anonKey || !serviceKey) {
    console.log('❌ Missing required environment variables');
    console.log('   Required: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY\n');
    return;
  }
  checks.envVariables = true;
  console.log('✅ Environment variables configured');
  console.log(`   URL: ${url}`);
  console.log(`   Anon Key: ${anonKey.substring(0, 20)}...`);
  console.log(`   Service Key: ${serviceKey.substring(0, 20)}...\n`);

  // Check 3: Connection
  console.log('⏳ Testing Supabase connection...');
  try {
    const client = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    // Simple query to test connection
    const { error } = await client.from('roles').select('id').limit(1);
    if (error) throw error;

    checks.connection = true;
    console.log('✅ Connected to Supabase successfully\n');
  } catch (error) {
    console.log('❌ Connection failed:', error.message);
    console.log('   Check your credentials and network connection\n');
    return;
  }

  // Check 4: Database schema
  console.log('⏳ Checking database schema...');
  try {
    const client = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const requiredTables = [
      'roles', 'staff_profiles', 'categories', 'products',
      'product_sizes', 'product_options', 'tables', 'promotions',
      'orders', 'order_items', 'payments', 'order_status_history'
    ];

    const results = await Promise.all(
      requiredTables.map(table =>
        client.from(table).select('id').limit(1)
      )
    );

    const missingTables = requiredTables.filter((_, i) => results[i].error);

    if (missingTables.length > 0) {
      console.log('❌ Missing tables:', missingTables.join(', '));
      console.log('   Apply migrations: supabase db push');
      console.log('   Or run SQL files manually in Supabase SQL Editor\n');
      return;
    }

    checks.tables = true;
    console.log('✅ All required tables exist\n');

    // Check 5: Admin user
    console.log('⏳ Checking for admin users...');
    const { data: profiles, error: profileError } = await client
      .from('staff_profiles')
      .select('user_id, display_name, roles(name)')
      .eq('roles.name', 'admin')
      .limit(1);

    if (profileError) throw profileError;

    if (!profiles || profiles.length === 0) {
      console.log('⚠️  No admin users found');
      console.log('   Create an admin user:');
      console.log('   1. Go to Authentication > Users in Supabase');
      console.log('   2. Create a new user');
      console.log('   3. Run SQL to add staff_profiles entry\n');
    } else {
      checks.adminUser = true;
      console.log('✅ Admin user configured:', profiles[0].display_name, '\n');
    }

  } catch (error) {
    console.log('❌ Schema check failed:', error.message, '\n');
    return;
  }

  // Summary
  console.log('═══════════════════════════════════════════════════════');
  console.log('                    SUMMARY                            ');
  console.log('═══════════════════════════════════════════════════════');
  console.log(checks.envFile ? '✅' : '❌', '.env file');
  console.log(checks.envVariables ? '✅' : '❌', 'Environment variables');
  console.log(checks.connection ? '✅' : '❌', 'Supabase connection');
  console.log(checks.tables ? '✅' : '❌', 'Database schema');
  console.log(checks.adminUser ? '✅' : '⚠️ ', 'Admin user');
  console.log('═══════════════════════════════════════════════════════\n');

  const allChecks = Object.values(checks).every(v => v === true);
  
  if (allChecks) {
    console.log('🎉 All checks passed! Your system is ready.');
    console.log('   Start the server: npm start');
    console.log('   Admin panel: http://localhost:4173/admin.html\n');
  } else if (checks.tables && !checks.adminUser) {
    console.log('⚠️  Almost ready! Create an admin user to complete setup.');
    console.log('   See SUPABASE_SETUP.md for instructions.\n');
  } else {
    console.log('⚠️  Setup incomplete. Follow the failed checks above.\n');
  }
}

validateConnection().catch(error => {
  console.error('\n❌ Validation failed:', error.message, '\n');
  process.exit(1);
});
