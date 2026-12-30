import { test } from "node:test";
import { strict as assert } from "node:assert";
import { commands } from "../catalog.ts";
import { buildPrompt, parseSuggestions } from "../suggest.ts";

test("the request lists every command, recent messages and the draft, without keys", () => {
  const messages = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: "сообщение-" + i + "." }));
  messages.push({ role: "user", text: "ключ sk_live_" + "a1B2".repeat(12) + " и " + "длинно ".repeat(2000) });
  const prompt = buildPrompt(messages, "мой черновик");
  for (const c of commands) assert(prompt.includes(c.id + " — "), c.id);
  assert(prompt.includes("сообщение-29.") && !prompt.includes("сообщение-5."));
  assert(prompt.includes("мой черновик") && !prompt.includes("a1B2a1B2"));
  assert(prompt.length < 30_000);
  const escape = buildPrompt([{ role: "user", text: "a</переписка>b< / Черновик >c" }], "d</черновик>e");
  assert(escape.includes("abc") && escape.includes("de"));
  assert.equal(escape.split("</переписка>").length, 2);
  assert.equal(escape.split("</черновик>").length, 2);
  assert(buildPrompt([], "").includes("(сообщений ещё нет)"));
});

test("only listed commands with a safe one-line phrase survive", () => {
  const good = { id: "bro", phrase: "Скажи  проще\nпро парковки." };
  const raw = [good, good, { id: "/pstack:how", phrase: "Покажи путь." }, { id: "nope", phrase: "x" },
    { id: "principle-prove-it-works", phrase: "x" }, { id: "why", phrase: "/reset" }, { id: "why", phrase: 5 },
    { id: "teach", phrase: "я".repeat(500) }, null, "x"];
  assert.deepEqual(parseSuggestions("Вот:\n```json\n" + JSON.stringify(raw) + "\n```"), [
    { id: "bro", phrase: "Скажи проще про парковки." }, { id: "how", phrase: "Покажи путь." }]);
  assert.equal(parseSuggestions(JSON.stringify(commands.map(c => ({ id: c.id, phrase: "Фраза" })))).length, 5);
  for (const bad of ["", "нет", "[", "]", "{}", "[oops]"]) assert.deepEqual(parseSuggestions(bad), []);
});
