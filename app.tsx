import { useEffect, useRef, useState } from "react";
import { definePluginApp, useComposer, useRpc } from "@get-bb/plugin-sdk/app";
import { supportedProvider } from "./catalog";
import { insertFromGuide, rulesInDraft } from "./draft";
import { readFavorites, saveFavorites, toggleFavorite } from "./favorites";
import { Guide, type SuggestState } from "./Guide";
import type { rpcContract } from "./server";
import type { Suggestion } from "./suggest";
import "./guide.css";

const popupId = "pstack-catalog";
const label = "Команды pstack";
// Phrases offered since the page loaded, so inserting another command can replace them.
const offered = new Set<string>();

/** A draft collapsed to one line clips the anchored popup, and bb doesn't always report that layout. */
function guideIsClipped(): boolean {
  const box = document.querySelector(".psg-guide")?.getBoundingClientRect();
  if (!box) return false;
  const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return !top?.closest(".psg-guide");
}

function OpenGuide() {
  const composer = useComposer();
  const latest = useRef(composer);
  latest.current = composer;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function open() {
    clearTimeout(timer.current);
    if (!composer.experimental_openPopup(popupId)) return;
    // A drawer slides in for a moment, but on phones it never needs this.
    if (window.matchMedia("(max-width: 767px)").matches) return;
    timer.current = setTimeout(() => {
      if (!guideIsClipped()) return;
      latest.current.experimental_closePopup();
      latest.current.focus();
      timer.current = setTimeout(() => latest.current.experimental_openPopup(popupId), 250);
    }, 80);
  }

  return (
    <div className="psg-open-row"><button
      type="button"
      className="psg-open"
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      data-pstack-guide=""
      onClick={open}
    >
      pstack
    </button></div>
  );
}

function Popup() {
  const composer = useComposer();
  const rpc = useRpc<typeof rpcContract>();
  const [openingKey] = useState(composer.key);
  const provider = supportedProvider(composer.selection?.providerId);
  const [stars, setStars] = useState(() => readFavorites() ?? new Set<string>());
  const [notice, setNotice] = useState("");
  const [temporary, setTemporary] = useState(false);
  const [draftRules] = useState(() => rulesInDraft(composer.text));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(draftRules));
  const [suggestions, setSuggestions] = useState<readonly Suggestion[]>([]);
  const [suggestState, setSuggestState] = useState<SuggestState>("idle");
  const open = useRef(true);
  const asked = useRef(false);
  const threadId = "threadId" in composer.scope ? composer.scope.threadId : null;
  const projectId = "projectId" in composer.scope ? composer.scope.projectId : null;

  function show(items: readonly Suggestion[]) {
    for (const item of items) offered.add(item.phrase);
    setSuggestions(items);
    setSuggestState("ready");
  }

  useEffect(() => {
    open.current = true;
    if (threadId) {
      // Reads phrases prepared earlier for the same messages; never starts a model.
      rpc.call("prepared", { threadId }).then(({ items }) => {
        if (open.current && !asked.current && items.length) show(items);
      }, () => undefined);
    }
    return () => { open.current = false; };
  }, []);

  async function suggest() {
    asked.current = true;
    setSuggestState("loading");
    try {
      const { items, failed } = await rpc.call("suggest", { threadId, projectId, draft: composer.text });
      if (!open.current) return;
      if (items.length) show(items);
      else setSuggestState(failed ? "failed" : "empty");
    } catch {
      if (open.current) setSuggestState("failed");
    }
  }

  function star(id: string) {
    const next = toggleFavorite(temporary ? stars : readFavorites() ?? stars, id);
    const saved = saveFavorites(next);
    setStars(next);
    setTemporary(!saved);
    setNotice(saved ? "" : "Отметки «Под рукой» сохранятся только до закрытия справочника.");
  }

  function toggleRule(id: string) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }

  function insert(id: string | null, phrase?: string) {
    const problem = insertFromGuide(composer, openingKey, provider, {
      id, phrase, rules: [...chosen], known: [...offered],
    });
    if (problem) {
      setNotice(problem);
      return;
    }
    composer.experimental_closePopup();
  }

  return (
    <Guide
      provider={provider}
      favorites={stars}
      chosenRules={chosen}
      hadRules={draftRules.length > 0}
      suggestions={suggestions}
      suggestState={suggestState}
      onSuggest={() => { void suggest(); }}
      onStar={star}
      onRule={toggleRule}
      onClearRules={() => setChosen(new Set())}
      onInsert={insert}
      onClose={() => composer.experimental_closePopup()}
      notice={notice}
    />
  );
}

export default definePluginApp(app => {
  app.composer.customize({
    id: "pstack-guide",
    scopes: ["thread", "new-thread"],
    // The action row keeps only the three most used plugins in view and hides
    // the rest behind "…"; a banner stays visible, even over a collapsed draft.
    banners: [{ id: "open", chrome: "bare", component: OpenGuide }],
    plusMenu: [{
      id: "guide",
      label,
      description: "Найти команду и вставить в черновик",
      icon: "Layers",
      run: ({ composer }) => { composer.experimental_openPopup(popupId); },
    }],
    experimental_popups: [{ id: popupId, label, component: Popup }],
  });
});
