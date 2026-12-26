import { test } from "node:test";
import { strict as assert } from "node:assert";
import { addToDraft, insertFromGuide } from "../draft.ts";
import { findEntry } from "../catalog.ts";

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
    const next = addToDraft(draft, "how", provider, false);
    assert.equal(next.text, command + " " + contents);
    assert.equal("attachments" in next, false, "BB keeps attachments when omitted");
    assert.equal(next.mentions.length, 2);
    const example = addToDraft(next, "how", provider, true);
    assert.equal(example.text, command + " " + findEntry("how").example + "\n " + contents);
    for (const output of [next, example]) {
      assert.deepEqual(output.mentions.map(m => output.text.slice(m.from, m.to)), ["@отчёт", "@файл"]);
      assert.equal(output.mentions[0].threadId, draft.mentions[0].threadId);
      assert.equal(output.mentions[1].path, draft.attachments[0].path);
    }
    assert.equal(addToDraft(example, "how", provider, true), example);
  }
  assert.equal(draft.text, contents);
  for (const tail of [" abc ", "\nтекст", "\t🧢", "$10", "/tmp/file", "а\r\nб"]) {
    assert(addToDraft(fresh(tail), "bro", "codex", false).text.endsWith(tail));
  }
});

test("prevents a second command, an unlisted action and overlap with a structured mention", () => {
  for (const existing of ["/reset текст", "  /pstack:how", "$pstack:bro x", "/pstack:bro", "$unknown", "/other:entry"]) {
    const now = fresh(existing);
    assert.equal(typeof addToDraft(now, "how", "codex", false), "string");
    assert.equal(now.text, existing);
  }
  assert.equal(typeof addToDraft(draft, "bad-id", "codex", false), "string");
  const existing = { text:"$pstack:how материал", mentions:[{kind:"command",from:0,to:11,label:"how"}] };
  const attached = addToDraft(existing, "how", "codex", true);
  assert.equal(attached.mentions[0],existing.mentions[0]);
  assert.equal(typeof addToDraft({ ...existing, mentions:[{kind:"path",from:0,to:14}] }, "how", "codex", true), "string");
  assert.equal(typeof addToDraft({ ...draft, mentions:[{kind:"command",from:5,to:9}] }, "how", "codex", false), "string");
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
  const insert = (provider, id = "ketchup") => insertFromGuide(editor, "A", provider, id, false);
  assert.equal(insert("codex"), null);
  assert.equal(latest.text, "$pstack:ketchup " + contents);
  assert.equal(latest.attachments, draft.attachments);
  assert.equal(insert("codex"), null);
  assert(insert("codex", "other"));
  assert(insert("codex", "bro"));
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
