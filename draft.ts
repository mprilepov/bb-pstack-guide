import type { ComposerDraft, PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { command, commands, findEntry, rules, supportedProvider, type Provider } from "./catalog.ts";

const conflict = "В черновике уже есть команда не из pstack. Убери её и вставь снова.";
const overlap = "Не удалось вставить: мешает упоминание в черновике. Передвинь его и попробуй снова.";
const unavailable = "Не удалось изменить черновик. Открой справочник заново.";
const leadingCommand = /^\s*([$\/][a-zA-Z][\w:-]*)(?=\s|$)/;
const header = "Правила работы:";

export type Insertion = Readonly<{
  /** A catalogue command, or null to change only the rules. */
  id: string | null;
  phrase?: string | null;
  rules?: readonly string[];
  /** Phrases this guide may have inserted earlier, besides the catalogue's own. */
  known?: readonly string[];
}>;

/** The rules this guide wrote. The person may have added text after them. */
function rulesBlock(text: string): { from: number; to: number; ids: string[] } | null {
  const at = text.lastIndexOf(header);
  if (at < 0 || (at > 0 && text[at - 1] !== "\n")) return null;
  let to = at + header.length;
  const ids: string[] = [];
  while (text[to] === "\n") {
    const end = text.indexOf("\n", to + 1);
    const line = text.slice(to + 1, end < 0 ? text.length : end);
    const rule = rules.find(r => line.trimEnd() === "— " + r.rule.say);
    if (!rule) break;
    ids.push(rule.id);
    to += 1 + line.length;
  }
  return ids.length ? { from: text.slice(0, at).trimEnd().length, to, ids } : null;
}

export function rulesInDraft(text: string): string[] {
  return rulesBlock(text)?.ids ?? [];
}

// BB counts mention offsets in UTF-16. Returns null if a mention would be cut.
function splice(draft: ComposerDraft, from: number, to: number, text: string): ComposerDraft | null {
  if (draft.mentions.some(m => m.from < to && m.to > from)) return null;
  const shift = text.length - (to - from);
  return {
    text: draft.text.slice(0, from) + text + draft.text.slice(to),
    mentions: draft.mentions.map(m => m.from >= to ? { ...m, from: m.from + shift, to: m.to + shift } : m),
  };
}

// Attachments are omitted so the host keeps them intact, including files
// referenced from a different project.
export function addToDraft(current: ComposerDraft, provider: Provider, insertion: Insertion): ComposerDraft | string {
  const item = insertion.id === null ? null : findEntry(insertion.id);
  if (item === undefined) return unavailable;
  const chosen = rules.filter(r => insertion.rules?.includes(r.id));
  let draft: ComposerDraft = { text: current.text, mentions: current.mentions };

  if (item) {
    const old = leadingCommand.exec(draft.text);
    const token = old?.[1] ?? "";
    const end = old?.[0].length ?? 0;
    if (old && !(/^[$\/]pstack:/.test(token) && findEntry(token.slice(8)))) return conflict;
    // The pill of the command being replaced goes with it. Any other command stays a conflict.
    const kept = draft.mentions.filter(m => !(m.kind === "command" && old && m.from >= end - token.length && m.to <= end));
    if (kept.some(m => m.kind === "command")) return conflict;
    draft = { text: draft.text, mentions: kept };

    let cut = end;
    if (old) {
      const rest = draft.text.slice(end);
      const start = end + (rest.length - rest.trimStart().length);
      const phrases = [...(insertion.known ?? []), ...commands.map(c => c.example)];
      const previous = phrases.filter(p => p && draft.text.startsWith(p, start)).sort((a, b) => b.length - a.length)[0];
      if (previous) {
        cut = start + previous.length;
        if (draft.text[cut] === "\n") cut++;
      } else if (draft.text[end] === " ") cut++;
    }
    const tail = draft.text.slice(cut);
    const phrase = insertion.phrase?.trim();
    const prefix = command(item, provider) + (phrase
      ? " " + phrase + (tail.trim() ? "\n" : "")
      : /^\s/.test(tail) ? "" : " ");
    const next = splice(draft, 0, cut, prefix);
    if (!next) return overlap;
    draft = next;
  }

  const block = rulesBlock(draft.text);
  if (block || chosen.length) {
    // A mention can own trailing whitespace, so never cut before its end.
    const from = block ? block.from : Math.max(draft.text.trimEnd().length, ...draft.mentions.map(m => m.to));
    const to = block ? block.to : draft.text.length;
    const text = chosen.length
      ? (from ? "\n\n" : "") + header + "\n" + chosen.map(r => "— " + r.rule.say).join("\n")
      : "";
    const next = splice(draft, from, to, text);
    if (!next) return overlap;
    draft = next;
  }
  return draft.text === current.text ? current : draft;
}

// A restricted editor surface keeps this action unable to send or queue.
type Editor = Pick<PluginComposerApi, "key" | "selection" | "isSubmitting" | "replace">;

export function insertFromGuide(
  editor: Editor,
  openingKey: string,
  provider: Provider | null,
  insertion: Insertion,
): string | null {
  try {
    if (openingKey !== editor.key || !provider ||
        supportedProvider(editor.selection?.providerId) !== provider) {
      return "Чат или программа изменились. Открой справочник заново.";
    }
    if (editor.isSubmitting) return "Дождись окончания отправки и попробуй снова.";
    let problem: string | null = null;
    editor.replace(current => {
      const result = addToDraft(current, provider, insertion);
      if (typeof result === "string") {
        problem = result;
        return current;
      }
      return result;
    });
    return problem;
  } catch {
    // Host errors may include draft or attachment details.
    return unavailable;
  }
}
