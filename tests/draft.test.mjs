import { test } from "node:test";
import { strict as assert } from "node:assert";
import { addToDraft, insertFromGuide, rulesInDraft } from "../draft.ts";
import { findEntry, rules } from "../catalog.ts";

const fresh = text => ({ text, mentions: [] });
const contents = "🧭 Сверь @отчёт и @файл\n  До конца недели.  ";
const mention = (word, props) => Object.freeze({
  label: word.slice(1), from: contents.indexOf(word),
  to: contents.indexOf(word) + word.length, ...props,
});
const draft = Object.freeze({
  text: contents,
  mentions: Object.freeze([
    mention("@отчёт", { kind: "thread", threadId: "test-thread" }),
    mention("@файл", { kind: "attachment", path: "demo.txt" }),
  ]),
  attachments: Object.freeze([{ type: "localFile", name: "demo.txt", path: "demo.txt" }]),
});

test("prepends the command without losing spaces, lines, attachments or Unicode mention offsets", () => {
  for (const [provider, trigger] of [["codex", "$"], ["claude-code", "/"]]) {
    const command = trigger + "pstack:how";
    const next = addToDraft(draft, provider, { id: "how" });
    assert.equal(next.text, command + " " + contents);
    assert.equal("attachments" in next, false, "BB keeps attachments when omitted");
    const phrase = findEntry("how").example;
    const example = addToDraft(next, provider, { id: "how", phrase });
    assert.equal(example.text, command + " " + phrase + "\n" + contents);
    for (const output of [next, example]) {
      assert.deepEqual(output.mentions.map(m => output.text.slice(m.from, m.to)), ["@отчёт", "@файл"]);
      assert.equal(output.mentions[0].threadId, draft.mentions[0].threadId);
    }
    assert.equal(addToDraft(example, provider, { id: "how", phrase }), example);
  }
  assert.equal(draft.text, contents);
  for (const tail of [" abc ", "\nтекст", "\t🧢", "$10", "/tmp/file", "а\r\nб"]) {
    assert(addToDraft(fresh(tail), "codex", { id: "bro" }).text.endsWith(tail));
  }
});

test("another pstack command replaces the previous one and its phrase, never the person's words", () => {
  const known = ["Фраза про наш чат."];
  let now = addToDraft(draft, "claude-code", { id: "how", phrase: known[0], known });
  now = addToDraft(now, "claude-code", { id: "bro", known });
  assert.equal(now.text, "/pstack:bro " + contents);
  now = addToDraft(now, "claude-code", { id: "why", phrase: findEntry("why").example, known });
  now = addToDraft(now, "codex", { id: "blast-radius", phrase: known[0], known });
  assert.equal(now.text, "$pstack:blast-radius " + known[0] + "\n" + contents);
  assert.deepEqual(now.mentions.map(m => now.text.slice(m.from, m.to)), ["@отчёт", "@файл"]);
  const edited = addToDraft(fresh("/pstack:how Моя собственная фраза"), "claude-code", { id: "bro", known });
  assert.equal(edited.text, "/pstack:bro Моя собственная фраза");
  const pill = { text: "/pstack:how текст", mentions: [{ kind: "command", from: 0, to: 11, label: "how" }] };
  assert.deepEqual(addToDraft(pill, "claude-code", { id: "bro" }), { text: "/pstack:bro текст", mentions: [] });
});

test("rules are added once at the end, change with the selection and can be removed", () => {
  const [a, b] = rules;
  const block = (...items) => "\n\nПравила работы:\n" + items.map(r => "— " + r.rule.say).join("\n");
  const base = contents.trimEnd();
  let now = addToDraft(draft, "codex", { id: "how", rules: [b.id, a.id] });
  assert.equal(now.text, "$pstack:how " + base + block(a, b));
  assert.deepEqual(rulesInDraft(now.text), [a.id, b.id]);
  assert.equal(addToDraft(now, "codex", { id: "how", rules: [a.id, b.id] }), now);
  now = addToDraft(now, "codex", { id: "bro", rules: [b.id] });
  assert.equal(now.text, "$pstack:bro " + base + block(b));
  now = addToDraft(now, "codex", { id: null, rules: [] });
  assert.equal(now.text, "$pstack:bro " + base);
  assert.deepEqual(now.mentions.map(m => now.text.slice(m.from, m.to)), ["@отчёт", "@файл"]);
  assert.equal(addToDraft(fresh(""), "codex", { id: null, rules: [a.id] }).text, block(a).trim());
  const tail = addToDraft(fresh("Задача" + block(a) + "\nи моя строка после"), "codex", { id: null, rules: [b.id] });
  assert.equal(tail.text, "Задача" + block(b) + "\nи моя строка после", "text after the rules stays and they are not doubled");
  assert.equal(addToDraft(tail, "codex", { id: null, rules: [] }).text, "Задача\nи моя строка после");
  const spaced = { text: "Сверь @a ", mentions: [{ kind: "path", from: 6, to: 9 }] };
  assert.equal(addToDraft(spaced, "codex", { id: null, rules: [a.id] }).text, "Сверь @a " + block(a));
  const own = "Правила работы:\n— моё правило";
  assert.deepEqual(rulesInDraft(own), []);
  assert(addToDraft(fresh(own), "codex", { id: null, rules: [a.id] }).text.startsWith(own));
});

test("keeps foreign commands and refuses unlisted actions", () => {
  for (const existing of ["/reset текст", "$unknown", "/other:entry", "/pstack:not-listed x"]) {
    assert.equal(typeof addToDraft(fresh(existing), "codex", { id: "how" }), "string", existing);
  }
  assert.equal(typeof addToDraft(draft, "codex", { id: "bad-id" }), "string");
  assert.equal(typeof addToDraft({ ...draft, mentions: [{ kind: "command", from: 5, to: 9 }] }, "codex", { id: "how" }), "string");
  assert.equal(typeof addToDraft({ text: "$pstack:how материал", mentions: [{ kind: "path", from: 0, to: 14 }] }, "codex", { id: "bro" }), "string");
});

test("only the current editor is changed, using the latest draft inside BB's replacement callback", () => {
  let mutations = 0;
  let latest = draft;
  const editor = {
    key: "A", selection: { providerId: "codex" }, isSubmitting: false,
    replace(change) {
      const result = change(latest);
      if (result === latest) return;
      mutations++;
      latest = { ...latest, ...result };
    },
  };
  const insert = (provider, id = "ketchup") => insertFromGuide(editor, "A", provider, { id });
  assert.equal(insert("codex"), null);
  assert.equal(latest.text, "$pstack:ketchup " + contents);
  assert.equal(latest.attachments, draft.attachments);
  assert.equal(insert("codex"), null);
  assert(insert("codex", "other"));
  assert(insert("claude-code"));
  assert(insert(null));
  editor.isSubmitting = true;
  assert(insert("codex"));
  editor.isSubmitting = false;
  editor.key = "B";
  latest = fresh("нет изменений");
  assert(insert("codex"));
  assert.equal(latest.text, "нет изменений");
  editor.key = "A";
  editor.selection = null;
  assert(insert("codex"));
  editor.selection = {providerId:"unsupported"};
  assert(insert("codex"));
  assert.equal(mutations,1);
  editor.selection = {providerId:"claude-code"};
  editor.replace = () => { throw Error("not for display " + contents); };
  const message = insert("claude-code");
  assert(message && !message.includes(contents));
});
