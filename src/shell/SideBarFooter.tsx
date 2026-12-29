/* ============================================================
   sparkBook · src/shell/SideBarFooter.tsx
   Settings, theme, and the restart that finishes an update.
   ============================================================ */
import { memo, useEffect, useState } from "react";
import { Icon } from "@ui/Icon";
import { Popover, PopoverContent, PopoverTrigger } from "@ui/Popover";
import { useTheme } from "@theme/ThemeProvider";
import { UPDATE_READY_EVENT, type UpdateReadyDetail } from "@bridge/updater";

const THEMES = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "navy", label: "Navy" },
  { id: "amber", label: "Amber" },
  { id: "red", label: "Red" },
  { id: "system", label: "System" },
] as const;

export const SideBarFooter = memo(function SideBarFooter() {
  const { theme, setTheme, resolved } = useTheme();
  const [update, setUpdate] = useState<string | null>(null);

  useEffect(() => {
    const onReady = (e: Event) => setUpdate((e as CustomEvent<UpdateReadyDetail>).detail.version);
    window.addEventListener(UPDATE_READY_EVENT, onReady);
    return () => window.removeEventListener(UPDATE_READY_EVENT, onReady);
  }, []);

  return (
    <footer className="sidebar__foot">
      <button
        type="button"
        className="sidebar__foot-btn"
        title="Settings (Ctrl+,)"
        onClick={() => window.dispatchEvent(new CustomEvent("spark:settings:open"))}
      >
        <Icon name="settings" size={16} />
        <span>Settings</span>
      </button>
      <span className="sidebar__foot-gap" />
      {update && (
        <button
          type="button"
          className="sidebar__update"
          title={`sparkBook ${update} is installed and starts with the next launch`}
          onClick={() => window.dispatchEvent(new CustomEvent("spark:update:restart"))}
        >
          Restart to update
        </button>
      )}
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="sidebar__foot-btn sidebar__foot-btn--icon" aria-label={`Theme: ${theme}`} title="Theme">
            <Icon name={resolved === "light" || resolved === "amber" ? "sun" : "moon"} size={16} />
          </button>
        </PopoverTrigger>
        <PopoverContent className="theme-menu" side="top" align="end" sideOffset={6}>
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              className="theme-menu__item"
              aria-pressed={theme === t.id}
              onClick={() => setTheme(t.id)}
            >
              <i className={`theme-menu__chip theme-menu__chip--${t.id}`} aria-hidden />
              <span>{t.label}</span>
              {theme === t.id && <Icon name="check" size={14} />}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </footer>
  );
});
