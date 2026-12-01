export function calculateAvailableCups(recipeItems, inventoryRows) {
  if (!Array.isArray(recipeItems) || recipeItems.length === 0 || !Array.isArray(inventoryRows)) {
    return null;
  }

  const requiredByIngredient = new Map();
  for (const item of recipeItems) {
    const quantity = Number(item.quantity);
    if (!item.ingredient_id || !Number.isFinite(quantity) || quantity <= 0) return null;
    requiredByIngredient.set(
      item.ingredient_id,
      (requiredByIngredient.get(item.ingredient_id) || 0) + quantity,
    );
  }

  const stockByIngredient = new Map(
    inventoryRows.map(row => [row.ingredient_id, Number(row.current_stock)]),
  );
  if (inventoryRows.some(row => row.current_stock === null || row.current_stock === undefined || row.current_stock === "")) {
    return null;
  }
  const cupCounts = [];
  for (const [ingredientId, requiredQuantity] of requiredByIngredient) {
    const currentStock = stockByIngredient.get(ingredientId);
    if (!Number.isFinite(currentStock) || currentStock < 0) return null;
    cupCounts.push(Math.floor(currentStock / requiredQuantity));
  }

  return cupCounts.length ? Math.max(0, Math.min(...cupCounts)) : null;
}
