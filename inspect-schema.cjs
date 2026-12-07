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

if (!supabaseUrl || !supabaseKey) {
  console.error('❌ Missing Supabase credentials in .env file');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function inspectSchema() {
  console.log('🔍 Inspecting Database Schema...\n');

  // Try to get one product to see its structure
  console.log('📦 Products table structure:');
  const { data: sampleProduct, error: prodError } = await supabase
    .from('products')
    .select('*')
    .limit(1);
  
  if (prodError) {
    console.error('❌ Error:', prodError.message);
  } else {
    if (sampleProduct && sampleProduct.length > 0) {
      console.log('Columns:', Object.keys(sampleProduct[0]).join(', '));
    } else {
      console.log('Table is empty - cannot determine columns');
    }
  }

  // Try to get one table to see its structure
  console.log('\n🪑 Tables table structure:');
  const { data: sampleTable, error: tableError } = await supabase
    .from('tables')
    .select('*')
    .limit(1);
  
  if (tableError) {
    console.error('❌ Error:', tableError.message);
  } else {
    if (sampleTable && sampleTable.length > 0) {
      console.log('Columns:', Object.keys(sampleTable[0]).join(', '));
    } else {
      console.log('Table is empty - cannot determine columns');
    }
  }

  // Check categories structure
  console.log('\n📂 Categories table structure:');
  const { data: sampleCategory, error: catError } = await supabase
    .from('categories')
    .select('*')
    .limit(1);
  
  if (catError) {
    console.error('❌ Error:', catError.message);
  } else {
    if (sampleCategory && sampleCategory.length > 0) {
      console.log('Columns:', Object.keys(sampleCategory[0]).join(', '));
      console.log('Sample:', sampleCategory[0]);
    }
  }
}

inspectSchema().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
