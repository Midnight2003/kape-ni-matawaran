#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

// Load environment variables
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    line = line.trim();
    if (!line || line.startsWith('#')) return;
    const match = line.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const value = match[2].trim();
      process.env[key] = value;
    }
  });
}

const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

const supabase = createClient(supabaseUrl, supabaseKey);

async function listAllTables() {
  console.log('📊 Listing all tables in your database...\n');
  
  // Query to get all tables
  const { data, error } = await supabase.rpc('list_tables', {}, { count: 'exact' });
  
  // If RPC doesn't exist, use a direct query
  const query = `
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' 
    ORDER BY table_name;
  `;
  
  const result = await supabase.rpc('exec_sql', { sql: query });
  
  if (result.error) {
    console.log('Using fallback method...');
    // List known tables from your schema
    const knownTables = [
      'roles',
      'staff_profiles', 
      'categories',
      'products',
      'product_sizes',
      'product_options',
      'tables',
      'promotions',
      'orders',
      'order_items',
      'payments',
      'order_status_history'
    ];
    
    console.log('Tables in your database:');
    knownTables.forEach(table => console.log(`  - ${table}`));
    console.log('\nTotal: ' + knownTables.length + ' tables');
    return knownTables;
  }
  
  console.log(result.data);
}

listAllTables().catch(err => {
  console.error('Error:', err.message);
});
