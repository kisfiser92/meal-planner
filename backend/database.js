const { Pool } = require('pg');
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');

const DATABASE_URL = process.env.DATABASE_URL;
const USE_POSTGRES = !!DATABASE_URL;

let db = null;
let pool = null;

const dbPath = path.join(__dirname, 'db.sqlite');

async function initDatabase() {
  if (USE_POSTGRES) {
    console.log('📦 Databáze: PostgreSQL');
    pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    });

    await pool.query(`
      CREATE TABLE IF NOT EXISTS recipes (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        ingredients TEXT NOT NULL,
        instructions TEXT NOT NULL,
        source TEXT,
        tags TEXT,
        rating INTEGER DEFAULT 0,
        notes TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS meal_plans (
        id SERIAL PRIMARY KEY,
        week_start DATE NOT NULL,
        meals TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS recipe_history (
        id SERIAL PRIMARY KEY,
        recipe_id INTEGER,
        used_at DATE
      );

      CREATE TABLE IF NOT EXISTS tags (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS recipe_tags (
        recipe_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (recipe_id, tag_id)
      );
    `);

    console.log('Databáze inicializována');
  } else {
    console.log('📦 Databáze:', dbPath);
    const SQL = await initSqlJs();

    if (fs.existsSync(dbPath)) {
      const buffer = fs.readFileSync(dbPath);
      db = new SQL.Database(buffer);
    } else {
      db = new SQL.Database();
    }

    db.run(`
      CREATE TABLE IF NOT EXISTS recipes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        ingredients TEXT NOT NULL,
        instructions TEXT NOT NULL,
        source TEXT,
        tags TEXT,
        rating INTEGER DEFAULT 0,
        notes TEXT DEFAULT "",
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS meal_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        week_start DATE NOT NULL,
        meals TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS recipe_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        recipe_id INTEGER,
        used_at DATE,
        FOREIGN KEY (recipe_id) REFERENCES recipes(id)
      );

      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS recipe_tags (
        recipe_id INTEGER NOT NULL,
        tag_id INTEGER NOT NULL,
        PRIMARY KEY (recipe_id, tag_id),
        FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE,
        FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
      );
    `);

    saveDatabase();
    console.log('Databáze inicializována');
  }
}

function saveDatabase() {
  if (!db || USE_POSTGRES) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
}

async function runSQL(sql, params = []) {
  if (USE_POSTGRES) {
    const pgSql = sql.replace(/\?/g, (_, i) => `$${params.indexOf(_) + 1}`);
    let paramIndex = 0;
    const pgSqlFixed = sql.replace(/\?/g, () => `$${++paramIndex}`);
    await pool.query(pgSqlFixed, params);
  } else {
    if (!db) throw new Error('Databáze není inicializována');
    db.run(sql, params);
    saveDatabase();
  }
}

async function querySQL(sql, params = []) {
  if (USE_POSTGRES) {
    let paramIndex = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++paramIndex}`);
    const result = await pool.query(pgSql, params);
    return result.rows;
  } else {
    if (!db) throw new Error('Databáze není inicializována');
    const stmt = db.prepare(sql);
    if (params.length > 0) stmt.bind(params);
    const results = [];
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
    stmt.free();
    return results;
  }
}

async function queryOneSQL(sql, params = []) {
  const results = await querySQL(sql, params);
  return results.length > 0 ? results[0] : null;
}

const recipeDb = {
  getAll: async () => {
    return await querySQL('SELECT * FROM recipes ORDER BY created_at DESC');
  },

  getById: async (id) => {
    return await queryOneSQL('SELECT * FROM recipes WHERE id = ?', [id]);
  },

  create: async (recipe) => {
    if (USE_POSTGRES) {
      const result = await pool.query(
        `INSERT INTO recipes (name, ingredients, instructions, source, tags, rating, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          recipe.name,
          JSON.stringify(recipe.ingredients),
          recipe.instructions,
          recipe.source || null,
          JSON.stringify(recipe.tags || []),
          recipe.rating || 0,
          recipe.notes || ''
        ]
      );
      return result.rows[0].id;
    } else {
      await runSQL(
        `INSERT INTO recipes (name, ingredients, instructions, source, tags, rating, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          recipe.name,
          JSON.stringify(recipe.ingredients),
          recipe.instructions,
          recipe.source || null,
          JSON.stringify(recipe.tags || []),
          recipe.rating || 0,
          recipe.notes || ''
        ]
      );
      const result = await queryOneSQL('SELECT last_insert_rowid() as id');
      return result.id;
    }
  },

  update: async (id, recipe) => {
    await runSQL(
      `UPDATE recipes
       SET name = ?, ingredients = ?, instructions = ?, source = ?, tags = ?, rating = ?, notes = ?
       WHERE id = ?`,
      [
        recipe.name,
        JSON.stringify(recipe.ingredients),
        recipe.instructions,
        recipe.source || null,
        JSON.stringify(recipe.tags || []),
        recipe.rating || 0,
        recipe.notes || '',
        id
      ]
    );
  },

  updateRating: async (id, rating) => {
    await runSQL('UPDATE recipes SET rating = ? WHERE id = ?', [rating, id]);
  },

  updateNotes: async (id, notes) => {
    await runSQL('UPDATE recipes SET notes = ? WHERE id = ?', [notes, id]);
  },

  delete: async (id) => {
    await runSQL('DELETE FROM recipes WHERE id = ?', [id]);
  }
};

const mealPlanDb = {
  getCurrent: async () => {
    const monday = getMonday(new Date());
    return await queryOneSQL('SELECT * FROM meal_plans WHERE week_start = ?', [monday]);
  },

  create: async (weekStart, meals) => {
    await runSQL(
      'INSERT INTO meal_plans (week_start, meals) VALUES (?, ?)',
      [weekStart, JSON.stringify(meals)]
    );
  },

  update: async (weekStart, meals) => {
    await runSQL(
      'UPDATE meal_plans SET meals = ? WHERE week_start = ?',
      [JSON.stringify(meals), weekStart]
    );
  }
};

const historyDb = {
  add: async (recipeId, date) => {
    await runSQL(
      'INSERT INTO recipe_history (recipe_id, used_at) VALUES (?, ?)',
      [recipeId, date]
    );
  },

  getRecent: async (weeks = 4) => {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - (weeks * 7));
    return await querySQL(
      `SELECT recipe_id, COUNT(*) as count
       FROM recipe_history
       WHERE used_at >= ?
       GROUP BY recipe_id
       ORDER BY count DESC`,
      [cutoffDate.toISOString().split('T')[0]]
    );
  }
};

const tagDb = {
  getAll: async () => {
    return await querySQL('SELECT * FROM tags ORDER BY category, name');
  },

  getById: async (id) => {
    return await queryOneSQL('SELECT * FROM tags WHERE id = ?', [id]);
  },

  create: async (name, category) => {
    if (USE_POSTGRES) {
      const result = await pool.query(
        'INSERT INTO tags (name, category) VALUES ($1, $2) RETURNING id',
        [name, category]
      );
      return result.rows[0].id;
    } else {
      await runSQL(
        'INSERT INTO tags (name, category) VALUES (?, ?)',
        [name, category]
      );
      const result = await queryOneSQL('SELECT last_insert_rowid() as id');
      return result.id;
    }
  },

  update: async (id, name, category) => {
    await runSQL(
      'UPDATE tags SET name = ?, category = ? WHERE id = ?',
      [name, category, id]
    );
  },

  delete: async (id) => {
    await runSQL('DELETE FROM tags WHERE id = ?', [id]);
  },

  getByRecipeId: async (recipeId) => {
    return await querySQL(
      `SELECT t.* FROM tags t
       INNER JOIN recipe_tags rt ON t.id = rt.tag_id
       WHERE rt.recipe_id = ?
       ORDER BY t.category, t.name`,
      [recipeId]
    );
  },

  addToRecipe: async (recipeId, tagId) => {
    if (USE_POSTGRES) {
      await pool.query(
        'INSERT INTO recipe_tags (recipe_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [recipeId, tagId]
      );
    } else {
      await runSQL(
        'INSERT OR IGNORE INTO recipe_tags (recipe_id, tag_id) VALUES (?, ?)',
        [recipeId, tagId]
      );
    }
  },

  removeFromRecipe: async (recipeId, tagId) => {
    await runSQL(
      'DELETE FROM recipe_tags WHERE recipe_id = ? AND tag_id = ?',
      [recipeId, tagId]
    );
  },

  setRecipeTags: async (recipeId, tagIds) => {
    await runSQL('DELETE FROM recipe_tags WHERE recipe_id = ?', [recipeId]);

    for (const tagId of tagIds) {
      if (USE_POSTGRES) {
        await pool.query(
          'INSERT INTO recipe_tags (recipe_id, tag_id) VALUES ($1, $2)',
          [recipeId, tagId]
        );
      } else {
        await runSQL(
          'INSERT INTO recipe_tags (recipe_id, tag_id) VALUES (?, ?)',
          [recipeId, tagId]
        );
      }
    }
  }
};

function getMonday(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  return d.toISOString().split('T')[0];
}

module.exports = {
  initDatabase,
  recipeDb,
  mealPlanDb,
  historyDb,
  tagDb,
  getMonday
};

if (require.main === module) {
  initDatabase().then(() => {
    console.log('Databáze připravena!');
    process.exit(0);
  });
}
