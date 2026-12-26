import data from "./commands.json" with { type: "json" };

export type Entry = Readonly<{
  id: string;
  title: string;
  desc: string;
  example: string;
  tags: string;
  group: string;
}>;

export const entries: readonly Entry[] = data;
export type Provider = "codex" | "claude-code";

export function supportedProvider(value: unknown): Provider | null {
  return value === "codex" || value === "claude-code" ? value : null;
}

export function command(item: Entry, provider: Provider): string {
  return (provider === "codex" ? "$" : "/") + "pstack:" + item.id;
}

const byId = new Map(entries.map(item => [item.id, item]));

export function findEntry(id: string): Entry | undefined {
  return byId.get(id);
}

function normalize(text: string): string {
  return text.toLowerCase().replaceAll("ё", "е")
    .replace(/[«»“”!?.,…()]/g, " ").trim();
}

const index = entries.map(({id, group, title, desc, example, tags}) =>
  normalize([id, group, title, desc, example, tags].join(" ")),
);

export function search(query: string): readonly Entry[] {
  const clean = normalize(query).replace(/^[$/]?(?:pstack:)?/, "").trim();
  if (!clean) return entries;
  const exact = findEntry(clean);
  if (exact) return [exact];
  const words = clean.split(/\s+/);
  return entries.filter((_, n) => words.every(word => index[n]?.includes(word)));
}
