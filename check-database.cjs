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

console.log('Debug - URL:', supabaseUrl ? '✅' : '❌');
console.log('Debug - Key:', supabaseKey ? '✅' : '❌');

if (!supabaseUrl || !supabaseKey) {
  console.error('❌ Missing Supabase credentials in .env file');
  console.error('SUPABASE_URL:', supabaseUrl);
  console.error('SUPABASE_SECRET_KEY:', process.env.SUPABASE_SECRET_KEY ? 'exists' : 'missing');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function checkDatabase() {
  console.log('🔍 Checking Supabase Database...\n');

  // Check categories
  console.log('📂 Categories:');
  const { data: categories, error: catError } = await supabase
    .from('categories')
    .select('*')
    .order('id');
  
  if (catError) {
    console.error('❌ Error fetching categories:', catError.message);
  } else {
    console.log(`Found ${categories?.length || 0} categories:`);
    if (categories && categories.length > 0) {
      categories.forEach(cat => {
        console.log(`  - ${cat.name} (ID: ${cat.id})`);
      });
    } else {
      console.log('  (No categories found - table is empty)');
    }
  }

  console.log('\n☕ Products:');
  const { data: products, error: prodError } = await supabase
    .from('products')
    .select('*, categories(name)')
    .order('id');
  
  if (prodError) {
    console.error('❌ Error fetching products:', prodError.message);
  } else {
    console.log(`Found ${products?.length || 0} products:`);
    if (products && products.length > 0) {
      products.forEach(prod => {
        console.log(`  - ${prod.name} (₱${prod.base_price}) [${prod.categories?.name || 'N/A'}]`);
      });
    } else {
      console.log('  (No products found - table is empty)');
    }
  }

  console.log('\n🪑 Tables:');
  const { data: tables, error: tableError } = await supabase
    .from('tables')
    .select('*')
    .order('table_number');
  
  if (tableError) {
    console.error('❌ Error fetching tables:', tableError.message);
  } else {
    console.log(`Found ${tables.length} tables:`);
    tables.forEach(tbl => {
      console.log(`  - Table ${tbl.table_number} (Capacity: ${tbl.capacity}, Status: ${tbl.status})`);
    });
  }

  console.log('\n📋 Summary:');
  console.log(`  Categories: ${categories?.length || 0}`);
  console.log(`  Products: ${products?.length || 0}`);
  console.log(`  Tables: ${tables?.length || 0}`);

  console.log('\n✅ Database check complete!');
}

checkDatabase().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
