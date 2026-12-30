export type OrderLine = { menu_id: string; quantity: number };
export type OrderSummary = { id: string; status: string; items: OrderLine[] };
export type Recipe = {
  id: string;
  menu_code: string;
  ingredient_id: string;
  quantity_per_unit: number;
};
export type MenuComponent = {
  package_code: string;
  component_code: string;
  quantity: number;
};
export type StockBatch = { quantity: number; expiry_date: string | null };
export type StockIngredient = {
  id: string;
  nama: string;
  satuan: string;
  batches: StockBatch[];
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_contact: string | null;
};
export type MaterialNeed = {
  ingredient_id: string;
  name: string;
  unit: string;
  required: number;
  available: number;
  shortage: number;
  supplier_id: string | null;
  supplier_name: string | null;
  supplier_contact: string | null;
};

export function calculateMaterialNeeds(
  orders: OrderSummary[],
  recipes: Recipe[],
  components: MenuComponent[],
  inventory: StockIngredient[],
  productionDate: string,
) {
  const recipeByMenu = new Map<string, Recipe[]>();
  const componentsByPackage = new Map<string, MenuComponent[]>();
  const ingredientById = new Map(inventory.map((ingredient) => [ingredient.id, ingredient]));

  for (const recipe of recipes) {
    const current = recipeByMenu.get(recipe.menu_code) ?? [];
    current.push(recipe);
    recipeByMenu.set(recipe.menu_code, current);
  }
  for (const component of components) {
    const current = componentsByPackage.get(component.package_code) ?? [];
    current.push(component);
    componentsByPackage.set(component.package_code, current);
  }

  const requiredByIngredient = new Map<string, number>();
  const missingRecipes = new Set<string>();

  function expandMenu(menuCode: string, quantity: number, ancestry: Set<string>) {
    if (ancestry.has(menuCode)) {
      missingRecipes.add(`Paket melingkar: ${[...ancestry, menuCode].join(" → ")}`);
      return;
    }

    const packageComponents = componentsByPackage.get(menuCode) ?? [];
    if (packageComponents.length > 0) {
      const nextAncestry = new Set(ancestry).add(menuCode);
      for (const component of packageComponents) {
        expandMenu(component.component_code, quantity * component.quantity, nextAncestry);
      }
      return;
    }

    const menuRecipes = recipeByMenu.get(menuCode) ?? [];
    if (menuRecipes.length === 0) {
      missingRecipes.add(menuCode);
      return;
    }
    for (const recipe of menuRecipes) {
      if (!ingredientById.has(recipe.ingredient_id)) {
        missingRecipes.add(`Bahan resep tidak ditemukan untuk ${menuCode}`);
        continue;
      }
      requiredByIngredient.set(
        recipe.ingredient_id,
        (requiredByIngredient.get(recipe.ingredient_id) ?? 0) +
          quantity * recipe.quantity_per_unit,
      );
    }
  }

  for (const order of orders) {
    if (order.status !== "draft" && order.status !== "terkonfirmasi") continue;
    for (const item of order.items) {
      if (Number.isFinite(item.quantity) && item.quantity > 0) {
        expandMenu(item.menu_id, item.quantity, new Set());
      }
    }
  }

  const needs: MaterialNeed[] = [];
  for (const [ingredientId, required] of requiredByIngredient) {
    const ingredient = ingredientById.get(ingredientId);
    if (!ingredient) continue;
    const available = ingredient.batches.reduce((total, batch) => {
      if (batch.expiry_date && batch.expiry_date < productionDate) return total;
      return total + Math.max(0, batch.quantity);
    }, 0);
    needs.push({
      ingredient_id: ingredient.id,
      name: ingredient.nama,
      unit: ingredient.satuan,
      required,
      available,
      shortage: Math.max(0, required - available),
      supplier_id: ingredient.supplier_id,
      supplier_name: ingredient.supplier_name,
      supplier_contact: ingredient.supplier_contact,
    });
  }

  return {
    production_date: productionDate,
    order_count: orders.filter((order) => order.status === "draft" || order.status === "terkonfirmasi").length,
    needs: needs.sort((left, right) => left.name.localeCompare(right.name, "id")),
    missing_recipes: [...missingRecipes].sort((left, right) => left.localeCompare(right, "id")),
  };
}
