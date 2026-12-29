/* ============================================================
   sparkBook · src/ui/Tabs.tsx
   Document tab strip. Click selects, middle-click closes, dragging
   or Alt+Shift+arrows reorders, arrows move between tabs.
   ============================================================ */
import { memo, useEffect, useRef } from "react";
import { FileIcon } from "./FileIcon";
import { Icon } from "./Icon";
import { startReorder } from "./reorder";
import { arrive } from "@motion/index";
import "./Tabs.css";

export interface Tab {
  id: string;
  label: string;
  /** Shown on hover; the full path of a file. */
  title?: string;
  /** Tells apart two tabs with the same label. */
  hint?: string;
  dirty?: boolean;
  closable?: boolean;
}

export const Tabs = memo(function Tabs({
  tabs, activeId, onSelect, onClose, onMove, onDoubleClick, before, children,
}: {
  tabs: Tab[];
  activeId: string;
  onSelect: (id: string) => void;
  onClose?: (id: string) => void;
  onMove?: (id: string, to: number) => void;
  onDoubleClick?: (id: string) => void;
  /** Placed ahead of the first tab. */
  before?: React.ReactNode;
  /** Placed after the last tab. */
  children?: React.ReactNode;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const tabEls = () => [...(stripRef.current?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])];

  useEffect(() => {
    tabEls().find((el) => el.dataset.id === activeId)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, tabs.length]);

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const id = tabs[index].id;
    if (step && e.altKey && e.shiftKey) {
      e.preventDefault();
      onMove?.(id, Math.min(tabs.length - 1, Math.max(0, index + step)));
      return;
    }
    const to = step
      ? (index + step + tabs.length) % tabs.length
      : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (to >= 0) {
      e.preventDefault();
      onSelect(tabs[to].id);
      tabEls()[to]?.focus();
    } else if (e.key === "Delete" && onClose) {
      e.preventDefault();
      onClose(id);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(id);
    }
  };

  return (
    <div className="tabs">
      {before}
      <div
        className="tabs__list"
        role="tablist"
        aria-label="Open files"
        ref={stripRef}
        onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}
      >
        {tabs.map((t, i) => {
          const active = t.id === activeId;
          return (
            // Not a button: it holds one, and a button inside a button is invalid.
            <div
              key={t.id}
              ref={arrive}
              data-id={t.id}
              data-opens-file
              role="tab"
              tabIndex={active ? 0 : -1}
              aria-selected={active}
              className={`tab ${active ? "is-active" : ""} ${t.dirty ? "is-dirty" : ""}`}
              title={t.title}
              onPointerDown={(e) => { if (onMove) startReorder(e, { axis: "x", id: t.id, items: tabEls, onMove }); }}
              onClick={() => onSelect(t.id)}
              onDoubleClick={() => onDoubleClick?.(t.id)}
              // The middle button would start the webview's autoscroll.
              onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
              onAuxClick={(e) => { if (e.button === 1 && t.closable) onClose?.(t.id); }}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              <span className="tab__icon" aria-hidden><FileIcon name={t.label} /></span>
              <span className="tab__label">{t.label}</span>
              {t.hint && <span className="tab__hint">{t.hint}</span>}
              {t.closable && onClose && (
                <button
                  type="button"
                  tabIndex={-1}
                  className="tab__close"
                  aria-label={t.dirty ? `Close ${t.label}, unsaved` : `Close ${t.label}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onClose(t.id); }}
                >
                  <span className="tab__dot" aria-hidden />
                  <Icon name="close" size={11} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
});
