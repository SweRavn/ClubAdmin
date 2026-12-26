// SPDX-License-Identifier: AGPL-3.0-only
// The text editor beside its textarea (P3.28, ADR 0088). The textarea stays
// the form's field: the editor writes the Markdown to it at every change and
// tells the form as if it had been typed, and reads it again when something
// else has written in it (a draft). No React here (document.ts says why).

import { baseKeymap, chainCommands, setBlockType, toggleMark } from "prosemirror-commands";
import { history, redo, redoDepth, undo, undoDepth } from "prosemirror-history";
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import { Fragment, type MarkType, type Node, type Schema, Slice } from "prosemirror-model";
import { liftListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
  type Command,
  EditorState,
  NodeSelection,
  Plugin,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { EditorView, type NodeView } from "prosemirror-view";

import {
  documentOf,
  nodesOf,
  readableHtml,
  readsTheSame,
  schemaFor,
  type TextOptions,
} from "./document.ts";

export const TOOLS = [
  "heading",
  "subheading",
  "strong",
  "em",
  "bullets",
  "numbers",
  "undo",
  "redo",
] as const;
export type Tool = (typeof TOOLS)[number];

export interface EditorStatus {
  /** What the cursor stands in or what is chosen has this already. */
  pressed: Partial<Record<Tool | "link" | "picture", boolean>>;
  /** What cannot be done just here. */
  disabled: Partial<Record<Tool | "link", boolean>>;
}
export interface TextPicture {
  id: string;
  alt: string;
}
export interface EditorHandle {
  run(tool: Tool): void;
  /** Types the text at the cursor. */
  type(text: string): void;
  /** The link at the cursor, or the chosen words; null where there can be none. */
  link(): { href: string; text: string } | null;
  setLink(href: string | null, text: string): void;
  /** The picture that is chosen. */
  picture(): TextPicture | null;
  /** Puts a picture in, or changes the description of the chosen one; null takes it out. */
  setPicture(picture: TextPicture | null): void;
  focus(): void;
  destroy(): void;
}

export interface EditorSetup {
  textarea: HTMLTextAreaElement;
  /** Where the editor goes: an empty element. */
  place: HTMLElement;
  options: TextOptions;
  labelId: string;
  /** Beside the pictures without a description. */
  noAlt: string;
  /** The image of a picture that the text may have; undefined: not one of its own. */
  imageOf(id: string): { src: string | null } | undefined;
  onStatus(status: EditorStatus): void;
  /** The text was changed, and the textarea with it. */
  onWritten(): void;
  /** An image was pasted or dropped; the cursor is where it goes. */
  onImage(file: File): void;
  /** "k" was pressed for a link. */
  onLink(): void;
  /** The text would be longer than the field takes: nothing was changed. */
  onTooLong(): void;
  /** Something of the editor's own is open: leaving the text means nothing. */
  isBusy(): boolean;
}

const PLACE = "\uE000";
/** Attributes that others set on the textarea (field-errors.ts) and that the editor shows. */
const MIRRORED = ["aria-invalid", "aria-describedby"] as const;

const listAt = (state: EditorState): Node | null => {
  const { $from, $to } = state.selection;
  const shared = $from.sharedDepth($to.pos);
  for (let depth = shared; depth > 0; depth--) {
    if ($from.node(depth).type.name.endsWith("_list")) return $from.node(depth);
  }
  return null;
};

function toggleList(schema: Schema, name: "bullet_list" | "ordered_list"): Command {
  const type = schema.nodes[name]!;
  return (state, dispatch, view) => {
    const list = listAt(state);
    if (list?.type === type) return liftListItem(schema.nodes.list_item!)(state, dispatch, view);
    if (list) {
      const { $from } = state.selection;
      let depth = $from.depth;
      while ($from.node(depth) !== list) depth -= 1;
      dispatch?.(state.tr.setNodeMarkup($from.before(depth), type));
      return true;
    }
    if (wrapInList(type)(state, dispatch)) return true;
    // A heading becomes text first: a list has no headings.
    let plain: Transaction | null = null;
    setBlockType(schema.nodes.paragraph!)(state, (tr) => (plain = tr));
    if (!plain) return false;
    const tr = plain as Transaction;
    return wrapInList(type)(state.apply(tr), (more) => {
      for (const step of more.steps) tr.step(step);
      dispatch?.(tr);
    });
  };
}

const toggleHeading =
  (schema: Schema, level: number): Command =>
  (state, dispatch) => {
    const { heading, paragraph } = schema.nodes;
    const here = state.selection.$from.parent;
    const is = here.type === heading && here.attrs.level === level;
    return setBlockType(is ? paragraph! : heading!, is ? null : { level })(state, dispatch);
  };

/** "**words**" typed: the words are marked and the signs are gone. */
const markRule = (type: MarkType, pattern: RegExp) =>
  new InputRule(pattern, (state, match, start, end) => {
    const words = match[1]!;
    const from = start + match[0].indexOf(words);
    const tr = state.tr
      .delete(from + words.length, end)
      .delete(start, from)
      .addMark(start, start + words.length, type.create());
    return tr.removeStoredMark(type);
  });

function typingRules(schema: Schema, headings: boolean): Plugin {
  const { bullet_list, ordered_list, heading } = schema.nodes;
  const { strong, em } = schema.marks;
  return inputRules({
    rules: [
      wrappingInputRule(/^\s*[-*]\s$/, bullet_list!),
      wrappingInputRule(/^\s*1[.)]\s$/, ordered_list!),
      ...(headings
        ? [textblockTypeInputRule(/^(#{1,3})\s$/, heading!, (m) => ({ level: m[1]!.length }))]
        : []),
      markRule(strong!, /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/),
      markRule(em!, /(?<!\*)\*([^*\s](?:[^*]*[^*\s])?)\*$/),
      markRule(em!, /(?<![\p{L}\p{N}_])_([^_\s](?:[^_]*[^_\s])?)_$/u),
    ],
  });
}

/** Without what this text cannot have: headings, other texts' pictures. */
function allowed(slice: Slice, setup: EditorSetup, schema: Schema): Slice {
  const keep = (nodes: Fragment): Fragment => {
    const out: Node[] = [];
    nodes.forEach((node) => {
      if (node.type.name === "picture" && !setup.imageOf(String(node.attrs.id))) return;
      if (node.type.name === "heading" && !setup.options.headings)
        out.push(schema.nodes.paragraph!.create(null, node.content));
      else out.push(node.isText || node.isLeaf ? node : node.copy(keep(node.content)));
    });
    return Fragment.from(out);
  };
  const content = keep(slice.content);
  return content.size === slice.content.size
    ? new Slice(content, slice.openStart, slice.openEnd)
    : Slice.maxOpen(content);
}

const imageIn = (data: DataTransfer | null): File | undefined =>
  Array.from(data?.files ?? []).find((file) => file.type.startsWith("image/"));

function pictureView(node: Node, setup: EditorSetup): NodeView {
  const dom = document.createElement("figure");
  dom.className = "w-fit max-w-full rounded-lg";
  dom.dataset.testid = "editor-picture";
  const src = setup.imageOf(String(node.attrs.id))?.src;
  const alt = String(node.attrs.alt);
  if (src) {
    const img = document.createElement("img");
    img.src = src;
    img.alt = alt || setup.noAlt;
    img.className =
      "h-auto max-h-64 w-auto max-w-full rounded-lg border border-border object-contain";
    img.draggable = false;
    dom.append(img);
  }
  const caption = document.createElement("figcaption");
  caption.className = "text-sm text-muted";
  caption.textContent = alt || setup.noAlt;
  dom.append(caption);
  return { dom };
}

/** Around the cursor, as far as the link goes. */
function linkRange(state: EditorState): { from: number; to: number; href: string } | null {
  const { $from, from, to } = state.selection;
  const { link } = state.schema.marks;
  const parent = $from.parent;
  if (!parent.isTextblock) return null;
  const start = $from.start();
  let found: { from: number; to: number; href: string } | null = null;
  parent.forEach((child, offset) => {
    const mark = link!.isInSet(child.marks);
    const [a, b] = [start + offset, start + offset + child.nodeSize];
    if (!mark) return;
    const href = String(mark.attrs.href);
    if (found && found.to === a && found.href === href) found.to = b;
    else if (!found || found.to < from) found = { from: a, to: b, href };
  });
  const range = found as { from: number; to: number; href: string } | null;
  return range && range.from <= from && range.to >= to ? range : null;
}

export function createEditor(setup: EditorSetup): EditorHandle {
  const { textarea, options } = setup;
  const schema = schemaFor(options);
  const nodes = schema.nodes;
  let stored = documentOf(schema, textarea.value);
  /** What the text would be, once per document. */
  const texts = new WeakMap<Node, string>();
  const textOf = (doc: Node): string => {
    let text = texts.get(doc);
    if (text === undefined) texts.set(doc, (text = stored.write(doc)));
    return text;
  };

  const commands: Record<Tool, Command> = {
    heading: toggleHeading(schema, 2),
    subheading: toggleHeading(schema, 3),
    strong: toggleMark(schema.marks.strong!),
    em: toggleMark(schema.marks.em!),
    bullets: toggleList(schema, "bullet_list"),
    numbers: toggleList(schema, "ordered_list"),
    undo,
    redo,
  };
  const lineBreak: Command = (state, dispatch) => {
    // A heading is one line.
    if (state.selection.$from.parent.type !== nodes.heading)
      dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break!.create()).scrollIntoView());
    return true;
  };
  const leaveList: Command = (state, dispatch, view) => {
    const { $from, empty } = state.selection;
    if (!empty || $from.parentOffset > 0 || !listAt(state)) return false;
    return liftListItem(nodes.list_item!)(state, dispatch, view);
  };

  const plugins = [
    typingRules(schema, options.headings),
    keymap({
      "Mod-b": commands.strong,
      "Mod-i": commands.em,
      "Mod-z": undo,
      "Mod-y": redo,
      "Shift-Mod-z": redo,
      "Mod-k": () => (setup.onLink(), true),
      "Shift-Enter": lineBreak,
      Enter: splitListItem(nodes.list_item!),
      Backspace: leaveList,
    }),
    keymap({
      ...baseKeymap,
      // An empty point at the end of a list ends it.
      Enter: chainCommands(leaveList, baseKeymap.Enter!),
    }),
    history(),
    new Plugin({
      filterTransaction(tr, state) {
        if (!tr.docChanged || textarea.maxLength < 0) return true;
        const length = textOf(tr.doc).length;
        if (length <= textarea.maxLength || length <= textOf(state.doc).length) return true;
        setup.onTooLong();
        return false;
      },
    }),
  ];

  const stateOf = (doc: Node, at?: number) =>
    EditorState.create({
      doc,
      plugins,
      ...(at === undefined
        ? {}
        : { selection: TextSelection.near(doc.resolve(Math.min(at, doc.content.size))) }),
    });

  /** The place in the document of the cursor in the textarea. */
  const cursor = (): number => {
    const at = textarea.selectionStart;
    const { value } = textarea;
    let found = stored.doc.content.size;
    documentOf(schema, `${value.slice(0, at)}${PLACE}${value.slice(at)}`).doc.descendants(
      (node, pos) => {
        const offset = node.isText ? node.text!.indexOf(PLACE) : -1;
        if (offset >= 0) found = pos + offset;
      },
    );
    return found;
  };

  let writing = false;
  const status = (state: EditorState): EditorStatus => {
    const { from, to, empty, $from } = state.selection;
    const has = (type: MarkType) =>
      empty
        ? Boolean(type.isInSet(state.storedMarks ?? $from.marks()))
        : state.doc.rangeHasMark(from, to, type);
    const list = listAt(state);
    const heading = $from.parent.type === nodes.heading ? Number($from.parent.attrs.level) : 0;
    const chosen = state.selection instanceof NodeSelection ? state.selection.node : null;
    return {
      pressed: {
        // A text can have a larger heading, from before.
        heading: heading === 1 || heading === 2,
        subheading: heading === 3,
        strong: has(schema.marks.strong!),
        em: has(schema.marks.em!),
        bullets: list?.type === nodes.bullet_list,
        numbers: list?.type === nodes.ordered_list,
        link: linkRange(state) !== null,
        picture: chosen !== null && chosen.type === nodes.picture,
      },
      disabled: {
        heading: list !== null || chosen !== null,
        subheading: list !== null || chosen !== null,
        link: !$from.parent.isTextblock,
        undo: undoDepth(state) === 0,
        redo: redoDepth(state) === 0,
      },
    };
  };

  const view: EditorView = new EditorView(setup.place, {
    state: stateOf(stored.doc, document.activeElement === textarea ? cursor() : undefined),
    attributes: () => ({
      class:
        "ca-text space-y-3 whitespace-break-spaces break-words px-3 py-2 outline-none min-h-[inherit]",
      role: "textbox",
      "aria-multiline": "true",
      "aria-labelledby": setup.labelId,
      ...(textarea.required ? { "aria-required": "true" } : {}),
      ...Object.fromEntries(
        MIRRORED.flatMap((name) => {
          const value = textarea.getAttribute(name);
          return value ? [[name, value]] : [];
        }),
      ),
    }),
    ...(nodes.picture ? { nodeViews: { picture: (node) => pictureView(node, setup) } } : {}),
    // Rich text is read into a document that runs and fetches nothing, and
    // only what the schema has is taken from it.
    transformPastedHTML: readableHtml,
    transformPasted: (slice) => allowed(slice, setup, schema),
    clipboardTextParser: (text) => Slice.maxOpen(nodesOf(schema, text)),
    clipboardTextSerializer: (slice) => {
      const doc = nodes.doc!.createAndFill(null, slice.content);
      return doc ? textOf(doc) : slice.content.textBetween(0, slice.content.size, "\n\n", "\n");
    },
    handlePaste(_view, event) {
      const file = imageIn(event.clipboardData);
      // Word also sends its text as an image.
      if (!file || !nodes.picture || event.clipboardData?.getData("text/plain")) return false;
      setup.onImage(file);
      return true;
    },
    handleDrop(self, event) {
      const file = imageIn(event.dataTransfer);
      if (!file) return false;
      event.preventDefault();
      if (!nodes.picture) return true;
      const at = self.posAtCoords({ left: event.clientX, top: event.clientY });
      if (at)
        self.dispatch(
          self.state.tr.setSelection(TextSelection.near(self.state.doc.resolve(at.pos))),
        );
      setup.onImage(file);
      return true;
    },
    handleDOMEvents: {
      blur(self) {
        if (!setup.isBusy()) showAsStored(self);
        return false;
      },
    },
    dispatchTransaction(tr) {
      const { state, transactions } = view.state.applyTransaction(tr);
      view.updateState(state);
      if (transactions.some((t) => t.docChanged)) {
        writing = true;
        textarea.value = textOf(state.doc);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        writing = false;
        setup.onWritten();
      }
      setup.onStatus(status(state));
    },
  });

  /**
   * Signs typed as signs may mean something once they are stored (an address
   * is a link). Then the writer sees it when they leave the text, not later.
   */
  function showAsStored(self: EditorView) {
    const { doc } = documentOf(schema, textOf(self.state.doc));
    if (readsTheSame(doc, self.state.doc)) return;
    self.dispatch(self.state.tr.replaceWith(0, self.state.doc.content.size, doc.content));
  }

  /** Somebody else wrote in the textarea. */
  const readAgain = () => {
    if (writing || textarea.value === textOf(view.state.doc)) return;
    stored = documentOf(schema, textarea.value);
    view.updateState(stateOf(stored.doc));
    setup.onStatus(status(view.state));
  };
  const onReset = () => setTimeout(readAgain);
  // The label, the browser's own check and the field errors lead to the textarea.
  const onFocus = () => view.focus();
  const observer = new MutationObserver(() => view.setProps({}));
  observer.observe(textarea, { attributes: true, attributeFilter: [...MIRRORED] });
  textarea.addEventListener("input", readAgain);
  textarea.addEventListener("focus", onFocus);
  const { form } = textarea;
  form?.addEventListener("reset", onReset);
  if (document.activeElement === textarea) view.focus();
  setup.onStatus(status(view.state));

  return {
    run(tool) {
      commands[tool](view.state, (tr) => view.dispatch(tr.scrollIntoView()), view);
      view.focus();
    },
    type(text) {
      view.dispatch(view.state.tr.insertText(text).scrollIntoView());
      view.focus();
    },
    link() {
      const { state } = view;
      const { from, to, $from } = state.selection;
      if (!$from.parent.isTextblock) return null;
      const range = linkRange(state) ?? { from, to, href: "" };
      return { href: range.href, text: state.doc.textBetween(range.from, range.to, " ", " ") };
    },
    setLink(href, text) {
      const { state } = view;
      const { from, to } = linkRange(state) ?? state.selection;
      const { link } = schema.marks;
      const tr = state.tr;
      if (href === null) tr.removeMark(from, to, link);
      else {
        const same = from < to && state.doc.textBetween(from, to, " ", " ") === text;
        // The words' own marks stay.
        if (!same) tr.insertText(text, from, to);
        const end = same ? to : from + text.length;
        tr.removeMark(from, end, link).addMark(from, end, link!.create({ href }));
        tr.setSelection(TextSelection.create(tr.doc, end)).removeStoredMark(link!);
      }
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    picture() {
      const { selection } = view.state;
      if (!(selection instanceof NodeSelection) || selection.node.type !== nodes.picture)
        return null;
      return { id: String(selection.node.attrs.id), alt: String(selection.node.attrs.alt) };
    },
    setPicture(picture) {
      const { selection } = view.state;
      const tr = view.state.tr;
      if (picture === null) tr.deleteSelection();
      else if (selection instanceof NodeSelection && selection.node.type === nodes.picture) {
        tr.setNodeMarkup(selection.from, null, picture);
        tr.setSelection(NodeSelection.create(tr.doc, selection.from));
      } else {
        // On its own line at the cursor, which goes on after it.
        tr.deleteSelection();
        const { $from } = tr.selection;
        const { parent, parentOffset } = $from;
        const line = $from.depth === 1;
        const node = nodes.picture!.create(picture);
        const place = nodes.paragraph!.create();
        let at = $from.after(1);
        if (line && parent.content.size === 0) {
          at = $from.before(1);
          tr.replaceWith(at, $from.after(1), [node, place]);
        } else if (line && parentOffset < parent.content.size) {
          // Between the words before the cursor and those after it.
          at = parentOffset === 0 ? $from.before(1) : $from.pos + 1;
          if (parentOffset > 0) tr.split($from.pos);
          tr.insert(at, node);
        } else tr.insert(at, [node, place]);
        tr.setSelection(TextSelection.near(tr.doc.resolve(at + node.nodeSize)));
      }
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    focus: () => view.focus(),
    destroy() {
      observer.disconnect();
      textarea.removeEventListener("input", readAgain);
      textarea.removeEventListener("focus", onFocus);
      form?.removeEventListener("reset", onReset);
      // The field has the focus again, as before there was an editor.
      if (view.hasFocus()) textarea.focus();
      view.destroy();
    },
  };
}
