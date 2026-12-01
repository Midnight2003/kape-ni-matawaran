import assert from "node:assert/strict";
import test from "node:test";
import { calculateAvailableCups } from "../api/recipe-availability.mjs";

test("available cups use the limiting ingredient and round down", () => {
  const recipe = [
    { ingredient_id: "coffee", quantity: 10 },
    { ingredient_id: "milk", quantity: 100 },
  ];
  const inventory = [
    { ingredient_id: "coffee", current_stock: 35 },
    { ingredient_id: "milk", current_stock: 250 },
  ];

  assert.equal(calculateAvailableCups(recipe, inventory), 2);
});

test("duplicate recipe entries are combined before calculating capacity", () => {
  const recipe = [
    { ingredient_id: "syrup", quantity: 5 },
    { ingredient_id: "syrup", quantity: 5 },
  ];

  assert.equal(
    calculateAvailableCups(recipe, [{ ingredient_id: "syrup", current_stock: 30 }]),
    3,
  );
});

test("missing recipes or inventory return unknown, while zero stock returns zero", () => {
  const recipe = [{ ingredient_id: "coffee", quantity: 10 }];

  assert.equal(calculateAvailableCups([], []), null);
  assert.equal(calculateAvailableCups(recipe, []), null);
  assert.equal(
    calculateAvailableCups(recipe, [{ ingredient_id: "coffee", current_stock: null }]),
    null,
  );
  assert.equal(
    calculateAvailableCups(recipe, [{ ingredient_id: "coffee", current_stock: 0 }]),
    0,
  );
});
