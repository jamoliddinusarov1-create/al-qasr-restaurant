// public/data/menu.json -> seed/seed.sql
// Ishlatish: npm run seed:build
import { readFileSync, writeFileSync } from "node:fs";
const m = JSON.parse(readFileSync(new URL("../public/data/menu.json", import.meta.url), "utf8"));
const q = v => "'" + String(v).replace(/'/g, "''") + "'";
const out = ["-- Avtomatik yaratilgan: npm run seed:build", "DELETE FROM dishes;", "DELETE FROM categories;"];
m.categories.forEach((c, i) =>
  out.push(`INSERT INTO categories (id,name_uz,name_ru,name_en,sort) VALUES (${[c.id, c.name.uz, c.name.ru, c.name.en].map(q).join(",")},${i});`));
m.dishes.forEach((d, i) =>
  out.push(`INSERT INTO dishes (id,category,name_uz,name_ru,name_en,ing_uz,ing_ru,ing_en,portion,price,image,tags,allergens,halal,available,sort) VALUES (${d.id},${[d.category, d.name.uz, d.name.ru, d.name.en, d.ingredients.uz, d.ingredients.ru, d.ingredients.en, d.portion].map(q).join(",")},${d.price},${q(d.image)},${q(JSON.stringify(d.tags))},${q(JSON.stringify(d.allergens))},${d.halal ? 1 : 0},1,${i});`));
writeFileSync(new URL("../seed/seed.sql", import.meta.url), out.join("\n") + "\n");
console.log(`seed/seed.sql: ${m.categories.length} bo'lim, ${m.dishes.length} taom`);
