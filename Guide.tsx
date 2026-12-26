import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { experimental_copyToClipboard } from "@get-bb/plugin-sdk/app";
import { command, entries, search, type Entry } from "./catalog";

type GuideProps = {
  provider: "codex" | "claude-code" | null;
  favorites: ReadonlySet<string>;
  onStar: (id: string) => void;
  onInsert: (item: Entry, withExample: boolean) => void;
  onClose: () => void;
  notice: string;
};

const tabs = ["Команды", "Принципы", "Избранное"] as const;
type Tab = (typeof tabs)[number];

const paths = {
  close: "M6 6l12 12M6 18 18 6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6",
  star: "m12 2.7 3 6.05 6.7.97-4.85 4.72L18 21.1 12 18l-6 3.1 1.15-6.66L2.3 9.72 9 8.75Z",
  copy: "M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5q0-2-2-2H5q-2 0-2 2v8q0 2 2 2",
  expand: "m6 9 6 6 6-6",
};

function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="psg-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

type RowProps = Pick<GuideProps, "provider" | "onStar" | "onInsert"> & {
  item: Entry;
  starred: boolean;
  onCopy: (text: string) => void;
};

function Row({ item, provider, starred, onStar, onInsert, onCopy }: RowProps) {
  const [expanded, setExpanded] = useState(false);
  const exampleId = useId();
  const text = provider ? command(item, provider) : null;
  const starLabel = starred ? "Убрать из избранного" : "Добавить в избранное";
  return (
    <li className="psg-row">
      <div className="psg-lead">
        <button type="button" className="psg-code" disabled={!text}
          title="Вставить в черновик" aria-label={text ? "Вставить " + text : item.id}
          onClick={() => onInsert(item, false)}>{text ?? item.id}</button>
        <h3>{item.title}</h3>
      </div>
      <div className="psg-actions">
        <button type="button" className="psg-tool psg-star" title={starLabel}
          aria-label={starLabel + " «" + item.title + "»"} aria-pressed={starred}
          onClick={() => onStar(item.id)}><Icon name="star" /></button>
        <button type="button" className="psg-tool" title="Скопировать команду"
          aria-label={"Скопировать команду «" + item.title + "»"} disabled={!text}
          onClick={() => { if (text) onCopy(text); }}><Icon name="copy" /></button>
        <button type="button" className="psg-insert" disabled={!text}
          aria-label={"Вставить «" + item.title + "»"} onClick={() => onInsert(item, false)}>Вставить</button>
      </div>
      <p className="psg-description">
        {item.desc}
        {item.example && <> <button type="button" aria-expanded={expanded} aria-controls={exampleId}
          className="psg-toggle" onClick={() => setExpanded(!expanded)}>
          Пример<Icon name="expand" />
        </button></>}
      </p>
      {item.example && (
        <div className="psg-example" id={exampleId} hidden={!expanded}>
          <p>{text && <><code>{text}</code>{" "}</>}{item.example}</p>
          <button type="button" className="psg-insert" disabled={!text}
            onClick={() => onInsert(item, true)}>Вставить с примером</button>
        </div>
      )}
    </li>
  );
}

export function Guide({ provider, favorites, onStar, onInsert, onClose, notice }: GuideProps) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("Команды");
  const [copyStatus, setCopyStatus] = useState<{ ok: boolean } | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const base = useId();

  useLayoutEffect(() => {
    const root = panel.current;
    const menu = root?.closest<HTMLElement>("[data-promptbox-typeahead-menu]");
    // BB uses an anchored popup on desktop and a native drawer on mobile.
    // Only the anchored variant competes with the draft for vertical space.
    if (!root || !menu || getComputedStyle(menu).position !== "absolute") return;
    const anchor = menu.offsetParent;
    if (!anchor) return;
    const viewport = window.visualViewport;
    const clips: Element[] = [];
    for (let node = anchor.parentElement; node; node = node.parentElement) {
      if (getComputedStyle(node).overflowY !== "visible") clips.push(node);
    }
    const adjust = () => {
      const box = menu.getBoundingClientRect();
      const above = box.top < anchor.getBoundingClientRect().top;
      const top = viewport?.offsetTop ?? 0;
      let start = Math.max(48, top);
      let end = top + (viewport?.height ?? window.innerHeight);
      for (const clip of clips) {
        const bounds = clip.getBoundingClientRect();
        start = Math.max(start, bounds.top);
        end = Math.min(end, bounds.bottom);
      }
      const space = Math.floor((above ? box.bottom - start : end - box.top) - 12);
      root.style.setProperty("--psg-available", Math.max(96, space) + "px");
      root.toggleAttribute("data-short", space < 290);
    };
    adjust();
    const observer = new ResizeObserver(adjust);
    for (const element of [anchor, ...clips]) observer.observe(element);
    window.addEventListener("resize", adjust);
    viewport?.addEventListener("resize", adjust);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", adjust);
      viewport?.removeEventListener("resize", adjust);
    };
  }, []);

  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    // BB focuses the first button on the next frame. Leave deliberate focus
    // changes alone, and don't bring up a touch keyboard on open.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (document.activeElement === closeButton.current || document.activeElement === document.body) {
          searchInput.current?.focus({ preventScroll: true });
        }
      });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [tab, query]);
  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(null), 2400);
    return () => clearTimeout(timer);
  }, [copyStatus]);

  async function copy(text: string) {
    try {
      setCopyStatus({ ok: await experimental_copyToClipboard({ text }) });
    } catch {
      setCopyStatus({ ok: false });
    }
  }

  function clearSearch() {
    setQuery("");
    searchInput.current?.focus({ preventScroll: true });
  }

  const filtering = query.trim().length > 0;
  const matches = filtering ? search(query) : entries;
  const sections: Record<Tab, Entry[]> = { Команды: [], Принципы: [], Избранное: [] };
  for (const item of matches) {
    sections[item.id.startsWith("principle-") ? "Принципы" : "Команды"].push(item);
    if (favorites.has(item.id)) sections.Избранное.push(item);
  }
  const groups = new Map<string, Entry[]>();
  for (const item of sections[tab]) {
    const group = groups.get(item.group);
    if (group) group.push(item);
    else groups.set(item.group, [item]);
  }
  const alternative = tabs.find(key => key !== tab && sections[key].length > 0);
  const providerName = provider === "codex" ? "Codex" : provider === "claude-code" ? "Claude" : null;

  return (
    <section ref={panel} className="psg-guide" aria-label="Справочник pstack">
      <div className="psg-header">
        <h2>pstack · BB</h2>
        <span className="psg-provider">{providerName ?? "Выбери Claude или Codex"}</span>
        <button ref={closeButton} type="button" className="psg-tool" aria-label="Закрыть" title="Закрыть" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="psg-tabs" role="tablist" aria-label="Разделы справочника">
        {tabs.map((key, index) => (
          <button key={key} type="button" id={base + index} role="tab" aria-selected={tab === key}
            aria-controls={base + "results"} tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={event => {
              let next: number;
              switch (event.key) {
                case "ArrowRight": next = (index + 1) % tabs.length; break;
                case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
                case "Home": next = 0; break;
                case "End": next = tabs.length - 1; break;
                default: return;
              }
              event.preventDefault();
              event.stopPropagation();
              const destination = tabs[next];
              if (destination === undefined) return;
              setTab(destination);
              event.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            }}>
            {key}{filtering && <span className="psg-count"> ({sections[key].length})</span>}
          </button>
        ))}
      </div>
      <div className="psg-search">
        <Icon name="search" />
        <input ref={searchInput} type="text" maxLength={240} inputMode="search" value={query} autoComplete="off"
          placeholder="Поиск по задаче или команде" aria-label="Поиск по задаче или команде"
          spellCheck={false} autoCapitalize="none" onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.stopPropagation();
              if (!event.nativeEvent.isComposing) event.preventDefault();
            }
          }} />
        {query && <button type="button" className="psg-tool" aria-label="Очистить поиск" onClick={clearSearch}>
          <Icon name="close" />
        </button>}
      </div>
      <div className="psg-status" role="status">
        {notice && <p>{notice}</p>}
        {copyStatus && <p>{copyStatus.ok ? "Команда скопирована" : "Не удалось скопировать команду"}</p>}
      </div>
      <div className="psg-results" id={base + "results"} ref={results} role="tabpanel"
        aria-labelledby={base + tabs.indexOf(tab)}>
        {groups.size === 0 && (
          <div className="psg-empty">
            <p>{tab === "Избранное" && !favorites.size
              ? "Нажми звёздочку рядом с командой или принципом, чтобы сохранить их здесь."
              : "В этом разделе совпадений нет."}</p>
            {alternative ? (
              <button type="button" className="psg-insert" onClick={() => setTab(alternative)}>
                Открыть «{alternative}» ({sections[alternative].length})
              </button>
            ) : filtering && <button type="button" className="psg-insert" onClick={clearSearch}>Очистить поиск</button>}
          </div>
        )}
        {Array.from(groups, ([name, items]) => (
          <section className="psg-group" key={name}>
            <h2>{name}</h2>
            <ul>
              {items.map(item => (
                <Row key={item.id} item={item} provider={provider} starred={favorites.has(item.id)}
                  onStar={onStar} onInsert={onInsert} onCopy={copy} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
