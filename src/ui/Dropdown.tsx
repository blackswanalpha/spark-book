/* ============================================================
   sparkBook · src/ui/Dropdown.tsx
   Menu primitive built on Radix DropdownMenu (a11y + keyboard).
   ============================================================ */
import * as RD from "@radix-ui/react-dropdown-menu";
import { motion } from "@motion/index";
import { popoverVariants } from "@motion/index";
import { Icon } from "./Icon";
import "./Dropdown.css";

export const DropdownRoot = RD.Root;
export const DropdownTrigger = RD.Trigger;

export interface DropdownItemSpec {
  id: string;
  label: string;
  icon?: string;
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** What choosing it means, on a line of its own. */
  hint?: string;
  /** The one that is in force. */
  checked?: boolean;
  separator?: false;
}
export interface DropdownSeparator { separator: true; id: string; }

export type DropdownEntry = DropdownItemSpec | DropdownSeparator;

export function DropdownContent({
  entries, onSelect, align = "start", sideOffset = 4, onCloseAutoFocus,
}: {
  entries: DropdownEntry[];
  onSelect: (id: string) => void;
  align?: "start" | "center" | "end";
  sideOffset?: number;
  /** The menu has gone and is about to give the keyboard to its trigger,
      unless this prevents it. A choice that takes the keyboard waits for
      it: until then the menu takes it back. */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  return (
    <RD.Portal>
      <RD.Content asChild align={align} sideOffset={sideOffset} onCloseAutoFocus={onCloseAutoFocus}>
        <motion.div
          className="dd-menu"
          variants={popoverVariants}
          initial="initial"
          animate="animate"
          exit="exit"
        >
          {entries.map((e) =>
            e.separator ? (
              <RD.Separator key={e.id} className="dd-sep" />
            ) : (
              <RD.Item
                key={e.id}
                className={`dd-item ${e.destructive ? "is-danger" : ""} ${e.hint ? "has-hint" : ""}`}
                aria-current={e.checked || undefined}
                disabled={e.disabled}
                onSelect={() => onSelect(e.id)}
              >
                {e.icon && <Icon name={e.icon} size={14} className="dd-item__icon" />}
                <span className="dd-item__label">
                  {e.label}
                  {e.hint && <small>{e.hint}</small>}
                </span>
                {e.checked && <Icon name="check" size={14} className="dd-item__icon" />}
                {e.shortcut && <span className="dd-item__kbd">{e.shortcut}</span>}
              </RD.Item>
            ),
          )}
        </motion.div>
      </RD.Content>
    </RD.Portal>
  );
}
