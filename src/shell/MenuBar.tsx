/* ============================================================
   sparkBook · src/shell/MenuBar.tsx
   The application menu. At rest it is one button in the top bar;
   opened, by a click or Alt+<letter>, it unfolds into the row of
   menus (File, Edit, …) and folds up again when they close. Where that
   row does not fit it hangs under the button instead, see the styles.

     • Hovering another menu while one is open switches to it, after
       100 ms so a diagonal move does not flicker.
     • Esc, arrows, Enter, Space, type-ahead and Alt+<letter>.
     • Every item runs through the "spark:command" event App listens to.
   ============================================================ */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@ui/Icon";
import { KbdChord } from "@ui/Kbd";
import { useFocusReturn } from "@ui/useFocusReturn";
import type { CommandSpec } from "@commands/registry";
import { useSettings } from "@store/settings";
import "./MenuBar.css";

export interface MenuBarProps {
  commands: CommandSpec[];
}

interface TopLevel {
  id: string;
  label: string;
  mnemonic: string;            // single letter (uppercased) bound to Alt
  items: CommandSpec[];
}

const TOP_LEVEL_ORDER: { id: string; label: string; mnemonic: string }[] = [
  { id: "File",      label: "File",      mnemonic: "F" },
  { id: "Edit",      label: "Edit",      mnemonic: "E" },
  { id: "Selection", label: "Selection", mnemonic: "S" },
  { id: "View",      label: "View",      mnemonic: "V" },
  { id: "Terminal",  label: "Terminal",  mnemonic: "T" },
  { id: "Format",    label: "Format",    mnemonic: "O" }, // "O" used for F**o**rmat (F taken by File)
  { id: "Window",    label: "Window",    mnemonic: "W" },
  { id: "Help",      label: "Help",      mnemonic: "H" },
];

const isDisabled = (cmd: CommandSpec) => cmd.enabled?.() === false;

export const MenuBar = memo(function MenuBar({ commands }: MenuBarProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const topRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const itemRefs = useRef<Array<Array<HTMLButtonElement | null>>>([]);
  const hoverTimer = useRef<number | null>(null);

  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<number>(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  const mode = useSettings((s) => s.settings.workspace.mode);
  /* Group commands by category in the fixed top-level order. */
  const topLevels = useMemo<TopLevel[]>(() => {
    const byCat = new Map<string, CommandSpec[]>();
    for (const c of commands) {
      if (c.listed?.() === false) continue;
      if (!c.category) continue;
      const list = byCat.get(c.category) ?? [];
      list.push(c);
      byCat.set(c.category, list);
    }
    return TOP_LEVEL_ORDER
      .map((tl) => ({ ...tl, items: byCat.get(tl.id) ?? [] }))
      .filter((tl) => tl.items.length > 0);
    // What is listed goes by the mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commands, mode]);

  /* ---- open / close helpers ---- */
  const open = openIndex !== null;
  const returnFocus = useFocusReturn(open);

  /** Show a menu and give it the keyboard, however it was asked for. */
  const openMenu = useCallback((index: number) => {
    flushSync(() => {
      setOpenIndex(index);
      setHighlight(0);
    });
    topRefs.current[index]?.focus({ preventScroll: true });
  }, []);

  /** Close, with the keyboard back in the text, its caret and selection as
      they were. */
  const closeMenu = useCallback(() => {
    flushSync(() => setOpenIndex(null));
    returnFocus();
  }, [returnFocus]);

  const dismiss = useCallback(() => {
    closeMenu();
    if (document.activeElement === document.body) buttonRef.current?.focus();
  }, [closeMenu]);

  /* Closed first: the command acts on the text, and one that moves the
     keyboard has the last word. */
  const invoke = useCallback((cmd: CommandSpec) => {
    if (isDisabled(cmd)) return;
    closeMenu();
    // A file that the command opens takes the keyboard only if nothing has it.
    if (document.activeElement === buttonRef.current) buttonRef.current?.blur();
    window.dispatchEvent(new CustomEvent("spark:command", { detail: { id: cmd.id } }));
  }, [closeMenu]);

  /* ---- hover-to-switch with grace period ---- */
  const scheduleHoverSwitch = useCallback((index: number) => {
    if (hoverTimer.current != null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
    if (openIndex == null || openIndex === index) return;
    // While the button shows, the menu hangs below the names, and the way
    // to its items leads over them.
    if (buttonRef.current?.offsetParent) return;
    hoverTimer.current = window.setTimeout(() => {
      openMenu(index);
    }, 100);
  }, [openIndex, openMenu]);

  const cancelHoverSwitch = useCallback(() => {
    if (hoverTimer.current != null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  }, []);

  /* ---- while open: a click outside, Escape ---- */
  useEffect(() => {
    if (!open) return;
    const onDocPointer = (e: MouseEvent) => {
      const inside = [rootRef, buttonRef].some((r) => r.current?.contains(e.target as Node));
      if (!inside) setOpenIndex(null);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      dismiss();
    };
    window.addEventListener("mousedown", onDocPointer);
    window.addEventListener("keydown", onEscape);
    return () => {
      cancelHoverSwitch();
      window.removeEventListener("mousedown", onDocPointer);
      window.removeEventListener("keydown", onEscape);
    };
  }, [open, dismiss, cancelHoverSwitch]);

  /* ---- Alt+<letter> global handler (only when no menu is open) ---- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (openIndex != null) return; // handled by menu-level keydown
      const key = e.key.toUpperCase();
      const idx = topLevels.findIndex((tl) => tl.mnemonic === key);
      if (idx >= 0) {
        e.preventDefault();
        openMenu(idx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openMenu, topLevels, openIndex]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="topbar__btn menubar__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Menu"
        title="Menu (Alt+F)"
        // The text keeps the keyboard, so there is a place to return it to.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { if (open) dismiss(); else openMenu(0); }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown") return;
          e.preventDefault();
          openMenu(0);
          focusItem(0, 0, 1);
        }}
      >
        <Icon name="menu" size={16} />
      </button>
      {open && (
        <div
          ref={rootRef}
          className="menubar"
          role="menubar"
          aria-label="Application menu"
          data-tauri-drag-region={false}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
        >
          <ul className="menubar__list">
            {topLevels.map((tl, ti) => {
              const isOpen = openIndex === ti;
              return (
                <li key={tl.id} className="menubar__cell" role="none">
                  <button
                    ref={(el) => { topRefs.current[ti] = el; }}
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    className={`menubar__top${isOpen ? " menubar__top--active" : ""}`}
                    onClick={() => { if (isOpen) dismiss(); else openMenu(ti); }}
                    onMouseEnter={() => scheduleHoverSwitch(ti)}
                    onMouseLeave={cancelHoverSwitch}
                    onKeyDown={(e) => onTopKeyDown(e, ti)}
                  >
                    {mnemonic(tl)}
                  </button>

                  {isOpen && (
                    <Dropdown
                      items={tl.items}
                      highlight={highlight}
                      setHighlight={setHighlight}
                      topIndex={ti}
                      onInvoke={invoke}
                      registerItem={(i, el) => {
                        if (!itemRefs.current[ti]) itemRefs.current[ti] = [];
                        itemRefs.current[ti][i] = el;
                      }}
                      onItemKeyDown={onItemKeyDown}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );

  /* ---- keyboard handlers (defined inline as closures; declared as
     functions outside JSX so we can keep them readable). ---- */
  /** Focus the item at `from`, or the next one along `step` that can be used. */
  function focusItem(top: number, from: number, step: 1 | -1) {
    const items = topLevels[top].items;
    for (let n = 0, i = from; n < items.length; n++, i += step) {
      const at = (i + items.length * 2) % items.length;
      if (isDisabled(items[at])) continue;
      setHighlight(at);
      itemRefs.current[top]?.[at]?.focus();
      return;
    }
  }

  function onTopKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const items = topLevels[index].items;
    switch (e.key) {
      case "ArrowDown":
      case "Enter":
      case " ":
        e.preventDefault();
        openMenu(index);
        focusItem(index, 0, 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        openMenu(index);
        focusItem(index, items.length - 1, -1);
        break;
      case "ArrowRight": {
        e.preventDefault();
        openMenu((index + 1) % topLevels.length);
        break;
      }
      case "ArrowLeft": {
        e.preventDefault();
        openMenu((index - 1 + topLevels.length) % topLevels.length);
        break;
      }
      default:
        if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.length === 1) {
          const letter = e.key.toLowerCase();
          const i = items.findIndex((it) => !isDisabled(it) && it.title.toLowerCase().startsWith(letter));
          if (i >= 0) {
            e.preventDefault();
            setHighlight(i);
            requestAnimationFrame(() => {
              itemRefs.current[index]?.[i]?.focus();
            });
          }
        }
        break;
    }
  }

  function onItemKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, topIndex: number, itemIndex: number) {
    const items = topLevels[topIndex].items;
    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        focusItem(topIndex, itemIndex + 1, 1);
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        focusItem(topIndex, itemIndex - 1, -1);
        break;
      }
      case "ArrowRight": {
        e.preventDefault();
        openMenu((topIndex + 1) % topLevels.length);
        break;
      }
      case "ArrowLeft": {
        e.preventDefault();
        openMenu((topIndex - 1 + topLevels.length) % topLevels.length);
        break;
      }
      case "Enter":
      case " ": {
        e.preventDefault();
        invoke(items[itemIndex]);
        break;
      }
      case "Tab":
        // Let Tab move focus naturally and close the menu.
        setOpenIndex(null);
        break;
      default:
        if (e.key.length === 1) {
          const letter = e.key.toLowerCase();
          const i = items.findIndex((it) => !isDisabled(it) && it.title.toLowerCase().startsWith(letter));
          if (i >= 0) {
            e.preventDefault();
            setHighlight(i);
            itemRefs.current[topIndex]?.[i]?.focus();
          }
        }
        break;
    }
  }
});

/** The label with its Alt letter underlined. */
function mnemonic({ label, mnemonic: letter }: Pick<TopLevel, "label" | "mnemonic">) {
  const at = label.toUpperCase().indexOf(letter);
  return <>{label.slice(0, at)}<u>{label.charAt(at)}</u>{label.slice(at + 1)}</>;
}

interface DropdownProps {
  items: CommandSpec[];
  highlight: number;
  setHighlight: (i: number) => void;
  topIndex: number;
  onInvoke: (c: CommandSpec) => void;
  registerItem: (i: number, el: HTMLButtonElement | null) => void;
  onItemKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, topIndex: number, itemIndex: number) => void;
}

function Dropdown({
  items, highlight, setHighlight,
  topIndex, onInvoke, registerItem, onItemKeyDown,
}: DropdownProps) {
  return (
    <ul className="menubar__dropdown" role="menu">
        {items.map((cmd, i) => {
          const disabled = isDisabled(cmd);
          return (
            <li key={cmd.id} role="none" onMouseEnter={() => setHighlight(i)}>
              <button
                ref={(el) => registerItem(i, el)}
                type="button"
                role="menuitem"
                aria-disabled={disabled || undefined}
                className={`menubar__item${highlight === i ? " menubar__item--highlight" : ""}`}
                onClick={() => onInvoke(cmd)}
                onKeyDown={(e) => onItemKeyDown(e, topIndex, i)}
                disabled={disabled}
              >
                {cmd.icon ? (
                  <span className="menubar__item-icon">
                    <Icon name={cmd.icon} size={14} />
                  </span>
                ) : (
                  <span className="menubar__item-icon" aria-hidden />
                )}
                <span className="menubar__item-label">{cmd.title}</span>
                {cmd.shortcut ? (
                  <span className="menubar__item-shortcut">
                    <KbdChord chord={cmd.shortcut} />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
    </ul>
  );
}
