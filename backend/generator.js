const { recipeDb, historyDb } = require('./database');

class MealGenerator {
  constructor() {
    this.usedRecently = new Set();
  }

  async loadRecentHistory(weeks = 4) {
    const recent = await historyDb.getRecent(weeks);
    this.usedRecently = new Set(recent.map(r => r.recipe_id));
  }

  async selectRecipe(excludeIds = []) {
    const allRecipes = await recipeDb.getAll();
    let available = allRecipes.filter(r => !excludeIds.includes(r.id));

    if (available.length === 0) return null;

    const notRecent = available.filter(r => !this.usedRecently.has(r.id));
    let pool = notRecent.length > 0 ? notRecent : available;

    return pool[Math.floor(Math.random() * pool.length)];
  }

  async generateWeekPlan(count = 4, lockedMeals = []) {
    await this.loadRecentHistory();

    const selected = [];
    const usedIds = [];

    for (let i = 0; i < count; i++) {
      const locked = lockedMeals.find(m => m.index === i);

      if (locked && locked.locked) {
        selected.push({
          recipeId: locked.recipeId,
          day: i < 3 ? `${i + 1}. jídlo` : 'Alternativa',
          recipe: this.parseRecipe(locked.recipe),
          locked: true
        });
        usedIds.push(locked.recipeId);
      } else {
        const recipe = await this.selectRecipe(usedIds);
        if (!recipe) {
          selected.push(null);
          continue;
        }

        selected.push({
          recipeId: recipe.id,
          day: i < 3 ? `${i + 1}. jídlo` : 'Alternativa',
          recipe: this.parseRecipe(recipe),
          locked: false
        });

        usedIds.push(recipe.id);
      }
    }

    return selected.filter(m => m !== null);
  }

  async regenerateSingleMeal(currentPlanIds = []) {
    await this.loadRecentHistory();
    const recipe = await this.selectRecipe(currentPlanIds);
    return recipe ? {
      recipeId: recipe.id,
      recipe: this.parseRecipe(recipe),
      locked: false
    } : null;
  }

  parseRecipe(dbRecipe) {
    if (dbRecipe.ingredients && Array.isArray(dbRecipe.ingredients)) {
      return dbRecipe;
    }

    return {
      id: dbRecipe.id,
      name: dbRecipe.name,
      ingredients: JSON.parse(dbRecipe.ingredients),
      instructions: dbRecipe.instructions,
      source: dbRecipe.source,
      tags: JSON.parse(dbRecipe.tags || '[]'),
      rating: dbRecipe.rating || 0,
      notes: dbRecipe.notes || ''
    };
  }
}

module.exports = new MealGenerator();
