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

// Sample menu data
const products = [
  // Coffee
  { category_id: 1, name: 'Espresso', description: 'Rich and bold espresso shot', price: 85, available: true, stock: 999, featured: false },
  { category_id: 1, name: 'Americano', description: 'Espresso with hot water', price: 95, available: true, stock: 999, featured: false },
  { category_id: 1, name: 'Cappuccino', description: 'Espresso with steamed milk and foam', price: 115, available: true, stock: 999, featured: true },
  { category_id: 1, name: 'Latte', description: 'Espresso with steamed milk', price: 120, available: true, stock: 999, featured: true },
  { category_id: 1, name: 'Mocha', description: 'Espresso with chocolate and steamed milk', price: 130, available: true, stock: 999, featured: false },
  { category_id: 1, name: 'Caramel Macchiato', description: 'Espresso with vanilla, milk, and caramel', price: 135, available: true, stock: 999, featured: true },
  
  // Non-Coffee
  { category_id: 2, name: 'Hot Chocolate', description: 'Rich hot chocolate drink', price: 110, available: true, stock: 999, featured: false },
  { category_id: 2, name: 'Matcha Latte', description: 'Japanese green tea latte', price: 125, available: true, stock: 999, featured: true },
  { category_id: 2, name: 'Fruit Tea', description: 'Refreshing fruit-infused tea', price: 95, available: true, stock: 999, featured: false },
  { category_id: 2, name: 'Fresh Lemonade', description: 'Freshly squeezed lemonade', price: 85, available: true, stock: 999, featured: false },
  
  // Pastries
  { category_id: 3, name: 'Croissant', description: 'Buttery flaky croissant', price: 75, available: true, stock: 50, featured: false },
  { category_id: 3, name: 'Chocolate Muffin', description: 'Moist chocolate chip muffin', price: 65, available: true, stock: 30, featured: false },
  { category_id: 3, name: 'Blueberry Cheesecake', description: 'Creamy blueberry cheesecake slice', price: 120, available: true, stock: 15, featured: true },
  { category_id: 3, name: 'Cinnamon Roll', description: 'Warm cinnamon roll with icing', price: 85, available: true, stock: 20, featured: false },
  
  // Meals
  { category_id: 4, name: 'Club Sandwich', description: 'Triple-decker club sandwich with fries', price: 185, available: true, stock: 999, featured: false },
  { category_id: 4, name: 'Pasta Carbonara', description: 'Creamy bacon pasta', price: 195, available: true, stock: 999, featured: true },
  { category_id: 4, name: 'Caesar Salad', description: 'Fresh romaine with Caesar dressing', price: 155, available: true, stock: 999, featured: false },
  { category_id: 4, name: 'Chicken Panini', description: 'Grilled chicken panini sandwich', price: 175, available: true, stock: 999, featured: false },
];

// Sample tables (note: table_number is text, not integer)
const tables = [
  { table_number: '1', name: 'Table 1', active: true },
  { table_number: '2', name: 'Table 2', active: true },
  { table_number: '3', name: 'Table 3', active: true },
  { table_number: '4', name: 'Table 4', active: true },
  { table_number: '5', name: 'Table 5', active: true },
  { table_number: '6', name: 'Table 6', active: true },
  { table_number: '7', name: 'Table 7', active: true },
  { table_number: '8', name: 'Table 8', active: true },
];

async function seedDatabase() {
  console.log('🌱 Seeding Kape ni Jamie Database...\n');

  // Insert products
  console.log('☕ Adding products...');
  const { data: insertedProducts, error: productError } = await supabase
    .from('products')
    .insert(products)
    .select();

  if (productError) {
    console.error('❌ Error adding products:', productError.message);
  } else {
    console.log(`✅ Added ${insertedProducts.length} products`);
  }

  // Insert tables
  console.log('\n🪑 Adding tables...');
  const { data: insertedTables, error: tableError } = await supabase
    .from('tables')
    .insert(tables)
    .select();

  if (tableError) {
    console.error('❌ Error adding tables:', tableError.message);
  } else {
    console.log(`✅ Added ${insertedTables.length} tables`);
  }

  console.log('\n✨ Database seeding complete!');
  console.log('\nRun `node check-database.cjs` to verify the data.');
}

seedDatabase().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
