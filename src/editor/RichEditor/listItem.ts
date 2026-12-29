/* ============================================================
   sparkBook · src/editor/RichEditor/listItem.ts

   The list item of the rich editor, in place of the stock one. An item
   may be a task, and then has a box. That is an attribute and not a node
   of its own, since one list may hold both kinds, numbered or not.
   ============================================================ */
import { Node, type CommandProps } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import { play } from "@editor/CodeEditor/play";
import { undoWay } from "@editor/SvgEditor/undoKeys";

/** Null for an item that is no task. */
type Checked = boolean | null;

/** The box that `el` begins with, in a page of our own or of another's. */
function boxOf(el: globalThis.Node): HTMLInputElement | null {
  const first = [...el.childNodes].find((child) => child instanceof Element || child.textContent!.trim());
  if (first instanceof HTMLInputElement) return first.type === "checkbox" ? first : null;
  return first instanceof Element && /^(P|LABEL)$/.test(first.nodeName) ? boxOf(first) : null;
}

/** Enter. The stock command copies the tick to the new item. */
function split({ commands, state, tr, dispatch }: CommandProps): boolean {
  const { $from, empty } = state.selection;
  const atStart = empty && $from.parentOffset === 0 && $from.parent.content.size > 0 && $from.index(-1) === 0;
  const ticked: Checked = $from.depth > 1 ? $from.node(-1).attrs.checked ?? null : null;
  if (!commands.splitListItem("listItem")) return false;
  if (!dispatch) return true;
  const $now = tr.selection.$from;
  const above = $now.node(-2).maybeChild($now.index(-2) - 1);
  if (!above || above.attrs.checked === null) return true;
  const at = $now.before(-1);
  // At the start of the text the new item is the one above it.
  tr.setNodeAttribute(at, "checked", atStart ? ticked : false);
  if (atStart) tr.setNodeAttribute(at - above.nodeSize, "checked", false);
  return true;
}

/** Backspace at the start of a task makes a plain item of it. */
function untask({ state, tr }: CommandProps): boolean {
  const { $from, empty } = state.selection;
  if (!empty || $from.depth < 2 || $from.parentOffset > 0 || $from.index(-1) > 0) return false;
  const item = $from.node(-1);
  if (item.type.name !== "listItem" || item.attrs.checked === null) return false;
  tr.setNodeAttribute($from.before(-1), "checked", null);
  return true;
}

export const ListItem = Node.create({
  name: "listItem",
  content: "paragraph block*",
  defining: true,

  addAttributes() {
    return {
      checked: { default: null, rendered: false, parseHTML: (li): Checked => boxOf(li)?.hasAttribute("checked") ?? null },
    };
  },

  parseHTML() {
    return [{ tag: "li" }];
  },

  renderHTML({ node }) {
    if (node.attrs.checked === null) return ["li", 0];
    return ["li", ["input", { type: "checkbox", checked: node.attrs.checked ? "" : null }], ["div", 0]];
  },

  addNodeView() {
    return ({ node: shown, editor, getPos }): NodeView => {
      let node: PMNode = shown;
      const dom = document.createElement("li");
      if (node.attrs.checked === null) return { dom, contentDOM: dom, update: (next) => next.type === node.type && next.attrs.checked === null };

      dom.className = "task";
      const box = document.createElement("input");
      box.type = "checkbox";
      // Beside a bare box there is a place for the caret, reached with the
      // left arrow, where typed text is lost.
      const frame = document.createElement("span");
      frame.className = "task__box";
      frame.setAttribute("contenteditable", "false");
      frame.append(box);
      const contentDOM = document.createElement("div");
      dom.append(frame, contentDOM);
      const draw = () => {
        box.checked = node.attrs.checked;
        box.setAttribute("aria-label", node.firstChild?.textContent || "Task");
      };
      draw();
      // The focus is for the text, where the caret stays.
      box.addEventListener("mousedown", (e) => {
        e.preventDefault();
        editor.view.focus();
      });
      box.addEventListener("click", (e) => {
        const at = typeof getPos === "function" ? getPos() : undefined;
        if (!editor.isEditable || at === undefined) return e.preventDefault();
        editor.view.dispatch(closeHistory(editor.state.tr).setNodeAttribute(at, "checked", box.checked));
        play(box, "is-ticked");
      });
      // The editor hears nothing that is pressed on the box.
      box.addEventListener("keydown", (e) => {
        const way = undoWay(e);
        if (!way || !editor.isEditable) return;
        e.preventDefault();
        editor.commands[way]();
      });
      return {
        dom,
        contentDOM,
        update(next) {
          if (next.type !== node.type || next.attrs.checked === null) return false;
          node = next;
          draw();
          return true;
        },
        stopEvent: (e) => e.target === box,
        ignoreMutation: (m) => m.target === dom || frame.contains(m.target),
      };
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.command(split),
      Backspace: () => this.editor.commands.command(untask),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
    };
  },
});
