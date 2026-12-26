import { entries, findEntry } from "./catalog.ts";

export const favoritesKey = "pstack-guide.favorites.v1";
const limit = 8192;

export function parseFavorites(value: string | null): Set<string> {
  if (!value || value.length > limit) return new Set();
  try {
    const ids: unknown = JSON.parse(value);
    if (!Array.isArray(ids) || ids.length > entries.length) return new Set();
    return new Set(ids.filter(id => typeof id === "string" && findEntry(id)));
  } catch {
    return new Set();
  }
}

export function readFavorites(): Set<string> | null {
  try {
    return parseFavorites(window.localStorage.getItem(favoritesKey));
  } catch {
    return null;
  }
}

export function toggleFavorite(current: ReadonlySet<string>, id: string) {
  const next = new Set(current);
  if (findEntry(id)) {
    if (next.has(id)) next.delete(id);
    else next.add(id);
  }
  return next;
}

export function saveFavorites(ids: ReadonlySet<string>): boolean {
  try {
    const known = entries.filter(entry => ids.has(entry.id)).map(entry => entry.id);
    window.localStorage.setItem(favoritesKey, JSON.stringify(known));
    return true;
  } catch {
    return false;
  }
}
