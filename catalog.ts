import data from "./commands.json" with { type: "json" };

export type BlockId = "back" | "understand" | "task" | "choose" | "do" | "check" | "text" | "agents";
export const blocks: readonly Readonly<{ id: BlockId; name: string }>[] = [
  { id: "back", name: "Вернуться" },
  { id: "understand", name: "Понять" },
  { id: "task", name: "Поставить задачу" },
  { id: "choose", name: "Выбрать решение" },
  { id: "do", name: "Сделать" },
  { id: "check", name: "Проверить" },
  { id: "text", name: "Поправить тексты" },
  { id: "agents", name: "Научить агентов" },
];

export type Entry = Readonly<{
  id: string;
  title: string;
  desc: string;
  when: string;
  example: string;
  tags: string;
  block: BlockId;
  /** Set for principles: a short label and the plain sentence added to a draft. */
  rule: Readonly<{ label: string; say: string }> | null;
}>;
export type RuleEntry = Entry & { rule: NonNullable<Entry["rule"]> };

export const entries = data as readonly Entry[];
export const commands = entries.filter(e => !e.rule);
export const rules = entries.filter((e): e is RuleEntry => e.rule !== null);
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

const blockNames = new Map(blocks.map(b => [b.id, b.name]));
const index = entries.map(e => normalize([
  e.id, blockNames.get(e.block), e.title, e.desc, e.when, e.example, e.tags, e.rule?.label, e.rule?.say,
].join(" ")));

export function search(query: string): readonly Entry[] {
  const clean = normalize(query).replace(/^[$/]?(?:pstack:)?/, "").trim();
  if (!clean) return entries;
  const exact = findEntry(clean);
  if (exact) return [exact];
  const words = clean.split(/\s+/);
  return entries.filter((_, n) => words.every(word => index[n]?.includes(word)));
}
