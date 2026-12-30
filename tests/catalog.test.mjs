import { test } from "node:test";
import { strict as assert } from "node:assert";
import { blocks, command, commands, entries, findEntry, rules, search, supportedProvider } from "../catalog.ts";
import { addToDraft } from "../draft.ts";

const readable = value => {
  assert.match(value, /[а-яё]/i);
  assert.doesNotMatch(value, /[\r\n\u0000-\u001f]/u);
};

test("36 commands and 24 rules, each in a known block, with safe invocation names", () => {
  assert.equal(commands.length, 36);
  assert.equal(rules.length, 24);
  assert.equal(new Set(entries.map(e => e.id)).size, 60);
  for (const b of blocks) assert(commands.some(e => e.block === b.id), b.id);
  for (const entry of entries) {
    assert.match(entry.id, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
    assert(blocks.some(b => b.id === entry.block), entry.id);
    assert.equal(entry.id.startsWith("principle-"), entry.rule !== null);
    for (const value of [entry.title, entry.desc, entry.tags, ...(entry.rule ? [entry.rule.label, entry.rule.say] : [entry.when, entry.example])]) readable(value);
    assert.equal(findEntry(entry.id), entry);
    for (const [provider, trigger] of [["codex", "$"], ["claude-code", "/"]]) {
      const expected = trigger + "pstack:" + entry.id;
      assert.equal(command(entry, provider), expected);
      assert.deepEqual(search(expected), [entry]);
      for (const phrase of [null, entry.example]) {
        const written = addToDraft({ text: "", mentions: [] }, provider, { id: entry.id, phrase });
        assert.equal(written.text, expected + " " + (phrase ?? ""));
        assert.equal(addToDraft(written, provider, { id: entry.id, phrase }), written);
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
