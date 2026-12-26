import { test } from "node:test";
import { strict as assert } from "node:assert";
import { command, entries, findEntry, search, supportedProvider } from "../catalog.ts";
import { addToDraft } from "../draft.ts";

test("the approved catalogue has 36 commands and 24 principles with safe invocation names", () => {
  assert.equal(entries.length, 60);
  assert.equal(new Set(entries.map(e => e.id)).size, entries.length);
  assert.equal(entries.filter(e => e.id.startsWith("principle-")).length, 24);
  for (const entry of entries) {
    assert.match(entry.id, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
    for (const key of ["title", "desc", "group", "example", "tags"]) {
      assert.match(entry[key], /[а-яё]/i);
      assert.doesNotMatch(entry[key], /[\r\n\u0000-\u001f]/u);
    }
    assert.equal(findEntry(entry.id), entry);
    for (const [provider, trigger] of [["codex", "$"], ["claude-code", "/"]]) {
      const expected = trigger + "pstack:" + entry.id;
      assert.equal(command(entry, provider), expected);
      assert.deepEqual(search(expected), [entry]);
      for (const example of [true, false]) {
        const input = { text: "", mentions: [] };
        const written = addToDraft(input, entry.id, provider, example);
        assert.equal(written.text, expected + " " + (example ? entry.example : ""));
        assert.equal(addToDraft(written, entry.id, provider, example), written);
      }
    }
  }
});

test("Russian tasks, aliases, punctuation and both chat formats are searchable", () => {
  for (const [query, id] of [
    ["  Пока меня не было  ", "ketchup"],
    ["«Что может сломаться?»", "blast-radius"],
    ["ПРОСТЫМИ СЛОВАМИ", "bro"],
    ["на чем остановились?", "recall"],
    ["что может пойти не так", "blast-radius"],
    ["повторный импорт", "principle-make-operations-idempotent"],
    ["$pstack:KETCHUP", "ketchup"],
    ["/pstack:in-your-own-words", "in-your-own-words"],
    ["sharpen", "sharpen"],
  ]) assert(search(query).some(e => e.id === id), query);
  assert.equal(search("  ").length, entries.length);
  assert.equal(search("ketchup").length, 1);
  assert.deepEqual(search("нет-такой-команды"), []);
  assert.deepEqual(search("<x-never-render-as-html>"), []);
  assert.deepEqual(search(".*[a-z]"), []);
  assert.equal(supportedProvider("codex"), "codex");
  assert.equal(supportedProvider("claude-code"), "claude-code");
  for (const v of ["claude", "other", null, "", undefined, 0, {}]) assert.equal(supportedProvider(v), null);
  for (const v of ["constructor", "__proto__", "other", "unlisted\ntext"]) assert.equal(findEntry(v), undefined);
});
