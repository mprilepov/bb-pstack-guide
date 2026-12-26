import type { ComposerDraft, PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { command, findEntry, supportedProvider, type Provider } from "./catalog.ts";

const conflict = "В черновике уже есть другая команда. Убери её перед вставкой новой.";
const unavailable = "Не удалось изменить черновик. Открой справочник заново.";
const leadingCommand = /^\s*([$\/][a-zA-Z][\w:-]*)(?=\s|$)/;

// BB counts mention offsets in UTF-16. Omit attachments so the host keeps them
// intact, including files referenced from a different project.
export function addToDraft(
  current: ComposerDraft,
  id: string,
  provider: Provider,
  withExample: boolean,
): ComposerDraft | string {
  const item = findEntry(id);
  if (!item) return unavailable;
  const token = command(item, provider);
  const old = leadingCommand.exec(current.text);
  const same = old?.[1] === token && old[0] === token;
  if (old && !same) return conflict;
  if (current.mentions.some(m => m.kind === "command" && !(same && m.from === 0 && m.to === token.length))) {
    return conflict;
  }

  const at = same ? token.length : 0;
  const tail = current.text.slice(at);
  if (same && (!withExample || tail.trimStart().startsWith(item.example))) return current;
  if (current.mentions.some(m => m.from < at && m.to > at)) return conflict;
  let prefix = same ? "" : token;
  if (withExample) {
    prefix += " " + item.example;
    if (tail.trim()) prefix += "\n";
  } else if (!/^\s/.test(tail)) {
    prefix += " ";
  }

  return {
    text: current.text.slice(0, at) + prefix + tail,
    mentions: current.mentions.map(m => m.from < at ? m : {
      ...m, from: m.from + prefix.length, to: m.to + prefix.length,
    }),
  };
}

// A restricted editor surface keeps this action unable to send or queue.
type Editor = Pick<PluginComposerApi, "key" | "selection" | "isSubmitting" | "replace">;

export function insertFromGuide(
  editor: Editor,
  openingKey: string,
  provider: Provider | null,
  id: string,
  withExample: boolean,
): string | null {
  try {
    if (openingKey !== editor.key || !provider ||
        supportedProvider(editor.selection?.providerId) !== provider) {
      return "Чат или программа изменились. Открой справочник заново.";
    }
    if (editor.isSubmitting) return "Дождись окончания отправки и попробуй снова.";
    let problem: string | null = null;
    editor.replace(current => {
      const result = addToDraft(current, id, provider, withExample);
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
