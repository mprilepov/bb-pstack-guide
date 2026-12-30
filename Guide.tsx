import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { experimental_copyToClipboard } from "@get-bb/plugin-sdk/app";
import { blocks, command, commands, findEntry, rules, search, type BlockId, type Entry } from "./catalog";
import type { Suggestion } from "./suggest";

export type SuggestState = "idle" | "loading" | "ready" | "empty" | "failed";

type GuideProps = {
  provider: "codex" | "claude-code" | null;
  favorites: ReadonlySet<string>;
  chosenRules: ReadonlySet<string>;
  /** The draft held rules when the guide opened, so clearing them must stay possible. */
  hadRules: boolean;
  suggestions: readonly Suggestion[];
  suggestState: SuggestState;
  onSuggest: () => void;
  onStar: (id: string) => void;
  onRule: (id: string) => void;
  onClearRules: () => void;
  onInsert: (id: string | null, phrase?: string) => void;
  onClose: () => void;
  notice: string;
};

const paths = {
  close: "M6 6l12 12M6 18 18 6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6",
  star: "m12 2.7 3 6.05 6.7.97-4.85 4.72L18 21.1 12 18l-6 3.1 1.15-6.66L2.3 9.72 9 8.75Z",
  expand: "m6 9 6 6 6-6",
  check: "m5 12.5 4.5 4.5L19 7.5",
};

function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg className="psg-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

function Check({ on, onClick, className, children }: {
  on: boolean; onClick: () => void; className: string; children: ReactNode;
}) {
  return (
    <button type="button" role="checkbox" aria-checked={on} className={className} onClick={onClick}>
      <span className="psg-box"><Icon name="check" /></span>
      <span>{children}</span>
    </button>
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
  const starLabel = starred ? "Убрать из «Под рукой»" : "Держать под рукой";
  return (
    <li className="psg-row">
      <div>
        <h3>{item.title}</h3>
        <p className="psg-muted">{item.desc}</p>
        <div className="psg-meta">
          {item.example && <button type="button" className="psg-toggle" aria-expanded={expanded}
            aria-controls={exampleId} onClick={() => setExpanded(!expanded)}>Пример<Icon name="expand" /></button>}
          <button type="button" className="psg-tool psg-star" title={starLabel} aria-pressed={starred}
            aria-label={starLabel + ": " + item.title} onClick={() => onStar(item.id)}><Icon name="star" /></button>
          <button type="button" className="psg-code" title="Скопировать команду" disabled={!text}
            aria-label={"Скопировать команду «" + item.title + "»"}
            onClick={() => { if (text) onCopy(text); }}>{text ?? item.id}</button>
        </div>
      </div>
      <button type="button" className="psg-insert" disabled={!text}
        aria-label={"Вставить «" + item.title + "»"} onClick={() => onInsert(item.id)}>Вставить</button>
      {item.example && (
        <div className="psg-example" id={exampleId} hidden={!expanded}>
          <p className="psg-muted"><b>Когда:</b> {item.when}</p>
          <p>{item.example}</p>
          <button type="button" className="psg-toggle" disabled={!text}
            onClick={() => onInsert(item.id, item.example)}>Вставить с этой фразой</button>
        </div>
      )}
    </li>
  );
}

const suggestLabels: Record<SuggestState, string> = {
  idle: "Подобрать под этот чат",
  loading: "Читаю последние сообщения…",
  ready: "Подобрать заново",
  empty: "Подобрать под этот чат",
  failed: "Попробовать ещё раз",
};

export function Guide(props: GuideProps) {
  const { provider, favorites, chosenRules, hadRules, suggestions, suggestState, onInsert, onClose, notice } = props;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<BlockId | null>(null);
  const [kind, setKind] = useState<"commands" | "rules">("commands");
  const [copyStatus, setCopyStatus] = useState<{ ok: boolean } | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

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
  }, [kind, query, active]);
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

  function showAll() {
    setActive(null);
    setQuery("");
  }

  const searching = query.trim().length > 0;
  const matches = new Set(search(query).filter(e => !active || active === e.block));
  const foundCommands = commands.filter(e => matches.has(e));
  const foundRules = rules.filter(e => matches.has(e));
  const home = !searching && !active;
  const pinned = home ? [...favorites].flatMap(id => findEntry(id) ?? []) : [];
  const other = kind === "commands" ? foundRules.length : foundCommands.length;
  const nothing = !(kind === "commands" ? foundCommands : foundRules).length;
  const row = (item: Entry) => (
    <Row key={item.id} item={item} provider={provider} starred={favorites.has(item.id)}
      onStar={props.onStar} onInsert={onInsert} onCopy={copy} />
  );

  return (
    <section ref={panel} className="psg-guide" aria-label="Справочник pstack">
      <div className="psg-top">
        {/* First in the tab order: bb focuses the first control, and a text field would raise the touch keyboard. */}
        <button ref={closeButton} type="button" className="psg-tool psg-close" aria-label="Закрыть" title="Закрыть" onClick={onClose}>
          <Icon name="close" />
        </button>
        <div className="psg-search">
          <Icon name="search" />
          <input ref={searchInput} type="text" maxLength={240} inputMode="search" value={query} autoComplete="off"
            placeholder="Что нужно сделать?" aria-label="Что нужно сделать?"
            spellCheck={false} autoCapitalize="none" onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key !== "Enter") return;
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              event.preventDefault();
              const first = foundCommands[0];
              if (searching && kind === "commands" && first) onInsert(first.id);
            }} />
          {query && <button type="button" className="psg-tool" aria-label="Очистить поиск" onClick={clearSearch}>
            <Icon name="close" />
          </button>}
        </div>
      </div>
      <div className="psg-status" role="status">
        {!provider && <p>Вставка работает в чатах Claude и Codex. Здесь справочник можно только читать.</p>}
        {notice && <p>{notice}</p>}
        {copyStatus && <p>{copyStatus.ok ? "Команда скопирована" : "Не удалось скопировать команду"}</p>}
      </div>
      <div className="psg-main">
        <div className="psg-blocks" role="group" aria-label="Смысловые блоки">
          {[{ id: null, name: "Всё" }, ...blocks].map(b => (
            <button key={b.id ?? "all"} type="button" className="psg-block" aria-pressed={active === b.id}
              onClick={() => setActive(b.id)}>{b.name}</button>
          ))}
        </div>
        <div className="psg-side">
          <div className="psg-tabs" role="group" aria-label="Что показать">
            <button type="button" aria-pressed={kind === "commands"} onClick={() => setKind("commands")}>
              Команды {foundCommands.length}
            </button>
            <button type="button" aria-pressed={kind === "rules"} onClick={() => setKind("rules")}>
              Правила {foundRules.length}
            </button>
          </div>
          <div className="psg-results" ref={results}>
            {kind === "commands" && home && provider && (
              <section className="psg-group">
                {suggestions.length > 0 && <>
                  <h2>Для этого чата</h2>
                  <ul>
                    {suggestions.map(({ id, phrase }) => {
                      const item = findEntry(id);
                      return item && (
                        <li className="psg-row" key={id}>
                          <div>
                            <h3>{item.title}</h3>
                            <p>{phrase}</p>
                            <span className="psg-code">{command(item, provider)}</span>
                          </div>
                          <button type="button" className="psg-insert" aria-label={"Вставить для этого чата «" + item.title + "»"}
                            onClick={() => onInsert(id, phrase)}>Вставить</button>
                        </li>
                      );
                    })}
                  </ul>
                </>}
                <button type="button" className={suggestions.length ? "psg-toggle" : "psg-suggest"}
                  aria-busy={suggestState === "loading"} disabled={suggestState === "loading"} onClick={props.onSuggest}>
                  {suggestLabels[suggestState]}
                </button>
                <p className="psg-hint" role="status">
                  {suggestState === "failed" && "Подобрать не получилось. Общие фразы ниже работают как обычно."}
                  {suggestState === "empty" && "Чат пока пустой. Напиши задачу в черновике и нажми ещё раз."}
                </p>
              </section>
            )}
            {kind === "commands" && pinned.length > 0 && (
              <section className="psg-group"><h2>Под рукой</h2><ul>{pinned.map(row)}</ul></section>
            )}
            {kind === "rules" && !nothing && (
              <p className="psg-hint">Отметь, как работать агенту. Правила вставятся вместе с любой командой.</p>
            )}
            {blocks.map(b => {
              if (kind === "rules") {
                const items = foundRules.filter(e => e.block === b.id);
                return items.length > 0 && (
                  <section className="psg-group" key={b.id}>
                    {!active && <h2>{b.name}</h2>}
                    <ul>{items.map(e => (
                      <li className="psg-row" key={e.id}>
                        <Check className="psg-rule" on={chosenRules.has(e.id)} onClick={() => props.onRule(e.id)}>
                          <b>{e.rule.label}</b>{e.rule.say}
                        </Check>
                        <button type="button" className="psg-toggle" disabled={!provider}
                          title="Вставить принцип целиком, как отдельную команду pstack"
                          aria-label={"Вставить командой «" + e.rule.label + "»"} onClick={() => onInsert(e.id)}>Командой</button>
                      </li>
                    ))}</ul>
                  </section>
                );
              }
              const items = foundCommands.filter(e => e.block === b.id && !pinned.includes(e));
              return items.length > 0 && (
                <section className="psg-group" key={b.id}>{!active && <h2>{b.name}</h2>}<ul>{items.map(row)}</ul></section>
              );
            })}
            {nothing && (
              <div className="psg-empty">
                <p>Здесь ничего не нашлось.</p>
                {other > 0
                  ? <button type="button" className="psg-insert" onClick={() => setKind(kind === "commands" ? "rules" : "commands")}>
                      {kind === "commands" ? "Посмотреть правила" : "Посмотреть команды"} ({other})
                    </button>
                  : <button type="button" className="psg-insert" onClick={showAll}>Показать всё</button>}
              </div>
            )}
          </div>
        </div>
      </div>
      {(chosenRules.size > 0 || hadRules) && (
        <div className="psg-tray">
          <span role="status">Правил: {chosenRules.size}</span>
          {chosenRules.size > 0 && <button type="button" className="psg-toggle" onClick={props.onClearRules}>Сбросить</button>}
          <button type="button" className="psg-insert" disabled={!provider} onClick={() => onInsert(null)}>
            {chosenRules.size ? "Вставить правила" : "Убрать из черновика"}
          </button>
        </div>
      )}
    </section>
  );
}
