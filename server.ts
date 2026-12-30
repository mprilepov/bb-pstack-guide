import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { buildPrompt, parseSuggestions, type Message, type Suggestion } from "./suggest.ts";

const items = z.array(z.object({ id: z.string(), phrase: z.string() }));
const place = { threadId: z.string().min(1).max(100).nullable() };

export const rpcContract = defineRpcContract({
  /** Phrases already prepared for the chat as it is now. Never starts a model. */
  prepared: { input: z.object(place), output: z.object({ items }) },
  /** Runs only when the person presses the button. */
  suggest: {
    input: z.object({ ...place, projectId: z.string().max(100).nullable(), draft: z.string().max(200_000) }),
    output: z.object({ items, failed: z.boolean() }),
  },
});

// The chat text is untrusted, so the helper that reads it runs in a folder where
// Claude Code offers no tools at all. The hook stops any call that still appears.
const noTools = JSON.stringify({
  permissions: { deny: [
    "*", "mcp__*", "Bash", "Read", "Edit", "Write", "NotebookEdit", "Glob", "Grep",
    "WebFetch", "WebSearch", "Agent", "Task", "Skill", "ToolSearch", "Workflow",
  ] },
  hooks: { PreToolUse: [{ matcher: "*", hooks: [
    { type: "command", command: "echo 'Tools are disabled in this folder' >&2; exit 2" },
  ] }] },
}, null, 2);

const waitMs = 60_000;
const keep = 50;

export default async function pstackGuide(bb: BbPluginApi): Promise<void> {
  const settings = bb.settings.define({
    model: { type: "string", label: "Модель Claude для подбора под чат", default: "claude-sonnet-5-6" },
  });
  const stop = new AbortController();
  bb.onDispose(() => stop.abort());

  // Phrases retell the chat, so they live in memory only and vanish on reload.
  const ready = new Map<string, { version: string; items: Suggestion[] }>();
  const running = new Map<string, Promise<{ items: Suggestion[]; failed: boolean }>>();

  async function read(threadId: string): Promise<{ version: string; messages: Message[] }> {
    const { rows } = await bb.sdk.threads.timeline({ threadId, segmentLimit: 8, signal: stop.signal });
    const messages: Message[] = [];
    let version = "";
    for (const row of rows) {
      if (row.kind !== "conversation") continue;
      if (row.role === "user" && row.initiator === "system") continue;
      messages.push({ role: row.role, text: row.text });
      version = row.id + ":" + row.text.length;
    }
    return { version, messages };
  }

  async function emptyFolder(): Promise<string> {
    const folder = join(await bb.storage.experimental_directory(), "helper");
    await mkdir(join(folder, ".claude"), { recursive: true });
    await writeFile(join(folder, ".claude", "settings.json"), noTools);
    return folder;
  }

  async function ask(prompt: string, projectId: string | null): Promise<Suggestion[]> {
    const { model } = await settings.get();
    // bb keeps projectless chats in folders of its own, so borrow a project.
    const projects = (await bb.sdk.projects.list()).filter(p => p.kind === "standard");
    const project = projects.find(p => p.id === projectId) ?? projects[0];
    if (!project) throw new Error("no project");
    // The folder is on this server's own machine, whichever machine the chat uses.
    const { primaryHostId } = await bb.sdk.system.config();
    if (!primaryHostId) throw new Error("no local machine");
    const worker = await bb.sdk.threads.spawn({
      projectId: project.id,
      environment: { type: "host", hostId: primaryHostId, workspace: { type: "unmanaged", path: await emptyFolder() } },
      providerId: "claude-code",
      model,
      reasoningLevel: "low",
      permissionMode: "accept-edits",
      visibility: "hidden",
      title: "pstack: подбор фраз под чат",
      prompt,
    });
    try {
      const deadline = Date.now() + waitMs;
      while (!stop.signal.aborted && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 700));
        const status = await bb.sdk.threads.get({ threadId: worker.id }).then(t => t.status, () => null);
        if (status === "error") throw new Error("worker failed");
        if (status !== "idle") continue;
        const { output } = await bb.sdk.threads.output({ threadId: worker.id });
        if (output) return parseSuggestions(output);
      }
      throw new Error("no answer in time");
    } finally {
      await bb.sdk.threads.archive({ threadId: worker.id }).catch(() => bb.log.warn("worker was not archived"));
      await bb.sdk.threads.stop({ threadId: worker.id }).catch(() => undefined);
    }
  }

  async function suggest(threadId: string | null, projectId: string | null, draft: string) {
    try {
      const chat = threadId ? await read(threadId) : { version: "", messages: [] };
      if (!chat.messages.length && !draft.trim()) return { items: [], failed: false };
      const found = await ask(buildPrompt(chat.messages, draft), projectId);
      if (threadId && found.length) {
        ready.delete(threadId);
        ready.set(threadId, { version: chat.version, items: found });
        const oldest = ready.keys().next().value;
        if (ready.size > keep && oldest !== undefined) ready.delete(oldest);
      }
      return { items: found, failed: !found.length };
    } catch (error) {
      // SDK errors can quote the request, which holds chat text.
      bb.log.warn("suggestions failed: " + (error instanceof Error ? error.name : "unknown"));
      return { items: [], failed: true };
    }
  }

  bb.rpc.register(rpcContract, {
    prepared: async ({ threadId }) => {
      const saved = threadId ? ready.get(threadId) : undefined;
      if (!threadId || !saved) return { items: [] };
      try {
        return { items: (await read(threadId)).version === saved.version ? saved.items : [] };
      } catch {
        return { items: [] };
      }
    },
    suggest: ({ threadId, projectId, draft }) => {
      const key = JSON.stringify([threadId, projectId, draft]);
      const current = running.get(key);
      if (current) return current;
      const job = suggest(threadId, projectId, draft).finally(() => running.delete(key));
      running.set(key, job);
      return job;
    },
  });
}
