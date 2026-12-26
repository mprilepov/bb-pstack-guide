import { test } from "node:test";
import { strict as assert } from "node:assert";
import { entries } from "../catalog.ts";
import { favoritesKey, parseFavorites, readFavorites, saveFavorites, toggleFavorite } from "../favorites.ts";

test("accepts only known favourites, stays bounded and tolerates missing or corrupt storage", () => {
  for (const raw of [null, "", "{}", "[", "true", "42", "null", '"string"', '["bad-id"]', "a".repeat(9000), JSON.stringify(Array(500).fill("how"))]) {
    assert.equal(parseFavorites(raw).size, 0);
  }
  const a = parseFavorites('["ketchup","bad-id","ketchup",false,{},null,"how"]');
  assert.deepEqual([...a], ["ketchup","how"]);
  assert.deepEqual([...toggleFavorite(a, "how")], ["ketchup"]);
  assert.deepEqual([...toggleFavorite(a, "unknown")], ["ketchup","how"]);
  const all = entries.map(e => e.id);
  assert.equal(parseFavorites(JSON.stringify(all)).size, all.length);
  assert.equal(readFavorites(), null);
  assert.equal(saveFavorites(a), false);
});

test("only catalogue IDs are saved in a dedicated local slot", () => {
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }};
  try {
    assert(saveFavorites(new Set(["bro","unrelated text"])));
    assert.deepEqual(Array.from(values), [[favoritesKey, '["bro"]']]);
    assert.deepEqual([...readFavorites()], ["bro"]);
    window.localStorage.setItem = () => { throw Error("storage disabled"); };
    assert(!saveFavorites(new Set(["how"])));
    assert.deepEqual([...readFavorites()], ["bro"]);
  } finally { delete globalThis.window; }
});
