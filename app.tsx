import { useState } from "react";
import { definePluginApp, useComposer } from "@get-bb/plugin-sdk/app";
import { supportedProvider, type Entry } from "./catalog";
import { insertFromGuide } from "./draft";
import { readFavorites, saveFavorites, toggleFavorite } from "./favorites";
import { Guide } from "./Guide";
import "./guide.css";

const popupId = "pstack-catalog";
const label = "Команды pstack";

function OpenGuide() {
  const composer = useComposer();
  return (
    <button
      type="button"
      className="inline-flex h-7 shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      data-pstack-guide=""
      onClick={() => composer.experimental_openPopup(popupId)}
    >
      pstack
    </button>
  );
}

function Popup() {
  const composer = useComposer();
  const [openingKey] = useState(composer.key);
  const provider = supportedProvider(composer.selection?.providerId);
  const [stars, setStars] = useState(() => readFavorites() ?? new Set<string>());
  const [notice, setNotice] = useState("");
  const [temporary, setTemporary] = useState(false);

  function star(id: string) {
    const next = toggleFavorite(temporary ? stars : readFavorites() ?? stars, id);
    const saved = saveFavorites(next);
    setStars(next);
    setTemporary(!saved);
    setNotice(saved ? "" : "Избранное доступно до закрытия справочника.");
  }

  function insert(item: Entry, withExample: boolean) {
    const problem = insertFromGuide(composer, openingKey, provider, item.id, withExample);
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
      onStar={star}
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
    actions: [{ id: "open", component: OpenGuide }],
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
