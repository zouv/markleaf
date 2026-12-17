import {
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';

export interface LivePreviewOptions {
  inlineWidgets?: boolean;
  readOnly?: boolean;
}

interface RevealRange {
  from: number;
  to: number;
}

const revealBlockEffect = StateEffect.define<RevealRange | null>();
const revealBlock = StateField.define<RevealRange | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(revealBlockEffect)) value = effect.value;
    }
    if (!value) return value;
    if (transaction.docChanged) return null;
    if (
      transaction.selection &&
      !transaction.newSelection.ranges.some(
        (range) => range.from <= value!.to && range.to >= value!.from,
      )
    ) {
      return null;
    }
    return value;
  },
});

function revealSource(view: EditorView, from: number, to: number): void {
  view.dispatch({
    selection: { anchor: from },
    effects: revealBlockEffect.of({ from, to }),
    scrollIntoView: true,
  });
  view.focus();
}

abstract class RevealWidget extends WidgetType {
  constructor(
    readonly from: number,
    readonly to: number,
  ) {
    super();
  }
  protected bindReveal(view: EditorView, element: HTMLElement): void {
    element.addEventListener('mousedown', (event) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest('input,button,a,select,textarea')
      ) {
        return;
      }
      event.preventDefault();
      revealSource(view, this.from, this.to);
    });
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class ImageWidget extends RevealWidget {
  constructor(
    private source: string,
    private alt: string,
    from: number,
    to: number,
  ) {
    super(from, to);
  }
  eq(other: ImageWidget): boolean {
    return (
      other.source === this.source &&
      other.alt === this.alt &&
      other.from === this.from &&
      other.to === this.to
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('span');
    wrapper.className = 'cm-live-image';
    const fallback = () => {
      wrapper.replaceChildren();
      wrapper.classList.add('is-missing');
      wrapper.textContent = `[图片] ${this.alt || this.source}`;
    };
    if (!this.source) {
      fallback();
      this.bindReveal(view, wrapper);
      return wrapper;
    }
    const image = document.createElement('img');
    image.alt = this.alt || '图片';
    image.src = this.source;
    image.onerror = fallback;
    wrapper.append(image);
    this.bindReveal(view, wrapper);
    return wrapper;
  }
}

class ListMarkerWidget extends WidgetType {
  constructor(private marker: string) {
    super();
  }
  eq(other: ListMarkerWidget): boolean {
    return other.marker === this.marker;
  }
  toDOM(): HTMLElement {
    const element = document.createElement('span');
    element.className = 'cm-live-list-marker';
    element.textContent = this.marker;
    return element;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class TaskWidget extends WidgetType {
  constructor(
    private checked: boolean,
    private from: number,
    private to: number,
    private readOnly: boolean,
  ) {
    super();
  }
  eq(other: TaskWidget): boolean {
    return (
      other.checked === this.checked &&
      other.from === this.from &&
      other.to === this.to &&
      other.readOnly === this.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const label = document.createElement('label');
    label.className = 'cm-live-task';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.disabled = this.readOnly;
    input.setAttribute('aria-label', '待办事项');
    input.addEventListener('change', () => {
      if (this.readOnly) return;
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: input.checked ? '[x]' : '[ ]' },
        userEvent: 'input',
      });
    });
    label.append(input);
    return label;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class RuleWidget extends RevealWidget {
  constructor(from: number, to: number) {
    super(from, to);
  }
  eq(other: RuleWidget): boolean {
    return other.from === this.from && other.to === this.to;
  }
  toDOM(view: EditorView): HTMLElement {
    const element = document.createElement('hr');
    element.className = 'cm-live-rule';
    this.bindReveal(view, element);
    return element;
  }
}

class FrontMatterWidget extends RevealWidget {
  constructor(
    private yaml: string,
    from: number,
    to: number,
  ) {
    super(from, to);
  }
  eq(other: FrontMatterWidget): boolean {
    return other.yaml === this.yaml && other.from === this.from && other.to === this.to;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'cm-live-frontmatter';
    const title = document.createElement('div');
    title.className = 'cm-live-frontmatter-title';
    title.textContent = '文档属性';
    const pre = document.createElement('pre');
    pre.textContent = this.yaml;
    wrapper.append(title, pre);
    this.bindReveal(view, wrapper);
    return wrapper;
  }
}

function appendInlineText(parent: HTMLElement, text: string): void {
  const pattern =
    /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\([^)]*\))/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) parent.append(document.createTextNode(text.slice(last, index)));
    const token = match[0];
    let element: HTMLElement;
    if (token.startsWith('**') || token.startsWith('__')) {
      element = document.createElement('strong');
      element.textContent = token.slice(2, -2);
    } else if (token.startsWith('~~')) {
      element = document.createElement('del');
      element.textContent = token.slice(2, -2);
    } else if (token.startsWith('`')) {
      element = document.createElement('code');
      element.textContent = token.slice(1, -1);
    } else if (token.startsWith('[')) {
      element = document.createElement('span');
      element.textContent = token.slice(1, token.indexOf(']'));
    } else {
      element = document.createElement('em');
      element.textContent = token.slice(1, -1);
    }
    parent.append(element);
    last = index + token.length;
  }
  if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
}

function splitTableRow(line: string): string[] {
  let raw = line.trim();
  if (raw.startsWith('|')) raw = raw.slice(1);
  if (raw.endsWith('|')) raw = raw.slice(0, -1);
  return raw.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function parseAlignment(cell: string): 'left' | 'center' | 'right' {
  const trimmed = cell.trim();
  const left = trimmed.startsWith(':');
  const right = trimmed.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  return 'left';
}

class TableWidget extends RevealWidget {
  constructor(
    private source: string,
    from: number,
    to: number,
  ) {
    super(from, to);
  }
  eq(other: TableWidget): boolean {
    return other.source === this.source && other.from === this.from && other.to === this.to;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'cm-live-table';
    const lines = this.source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.includes('|'));
    const table = document.createElement('table');
    if (lines.length >= 2) {
      const header = splitTableRow(lines[0]);
      const aligns = splitTableRow(lines[1]).map(parseAlignment);
      const thead = document.createElement('thead');
      const headerRow = document.createElement('tr');
      header.forEach((cell, index) => {
        const th = document.createElement('th');
        th.style.textAlign = aligns[index] ?? 'left';
        appendInlineText(th, cell);
        headerRow.append(th);
      });
      thead.append(headerRow);
      table.append(thead);
      const tbody = document.createElement('tbody');
      for (const line of lines.slice(2)) {
        const cells = splitTableRow(line);
        const row = document.createElement('tr');
        header.forEach((_, index) => {
          const td = document.createElement('td');
          td.style.textAlign = aligns[index] ?? 'left';
          appendInlineText(td, cells[index] ?? '');
          row.append(td);
        });
        tbody.append(row);
      }
      table.append(tbody);
    } else if (lines.length === 1) {
      const row = document.createElement('tr');
      for (const cell of splitTableRow(lines[0])) {
        const td = document.createElement('td');
        appendInlineText(td, cell);
        row.append(td);
      }
      table.append(row);
    }
    wrapper.append(table);
    this.bindReveal(view, wrapper);
    return wrapper;
  }
}

interface Built {
  decorations: DecorationSet;
  atomic: DecorationSet;
}

interface FrontMatterRange {
  yaml: string;
  from: number;
  to: number;
}

function splitFrontMatter(text: string): FrontMatterRange | null {
  if (!text.startsWith('---')) return null;
  const match = /^(---[ \t]*\r?\n)([\s\S]*?)(\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/.exec(text);
  if (!match) return null;
  // 只有像 YAML 映射的内容才算文档属性，避免把 `---\n标题\n---` 这类分隔线误吞
  const meaningful = match[2]
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  if (!meaningful.some((line) => /^(?:[\w.-]+|"[^"]+"|'[^']+')\s*:/.test(line))) {
    return null;
  }
  return {
    yaml: match[2],
    from: 0,
    to: match[0].length,
  };
}

function hideMarker(
  ranges: Range<Decoration>[],
  atomic: Range<Decoration>[],
  from: number,
  to: number,
  visible: boolean,
): void {
  if (from >= to) return;
  if (visible) {
    ranges.push(Decoration.mark({ class: 'cm-live-marker' }).range(from, to));
  } else {
    ranges.push(Decoration.replace({}).range(from, to));
    atomic.push(Decoration.replace({}).range(from, to));
  }
}

function tableRange(state: EditorState, from: number, to: number): RevealRange {
  const doc = state.doc;
  let end = doc.lineAt(Math.min(from, doc.length)).to;
  const startLine = doc.lineAt(Math.min(from, doc.length)).number;
  const endLine = doc.lineAt(Math.min(Math.max(from, to - 1), doc.length)).number;
  for (let number = startLine + 1; number <= endLine; number++) {
    const line = doc.line(number);
    if (line.from >= to) break;
    const text = line.text.trim();
    if (!text || !text.includes('|')) break;
    end = line.to;
  }
  return { from: doc.lineAt(Math.min(from, doc.length)).from, to: end };
}

function buildDecorations(
  state: EditorState,
  options: LivePreviewOptions,
  front: FrontMatterRange | null,
): Built {
  const doc = state.doc;
  const ranges: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const activeLines = new Set<number>();
  for (const range of state.selection.ranges) {
    const first = doc.lineAt(range.from).number;
    const last = doc.lineAt(range.to).number;
    for (let line = first; line <= last; line++) activeLines.add(line);
  }
  const selectedLines = new Set<number>();
  for (const range of state.selection.ranges) {
    if (range.empty) continue;
    const first = doc.lineAt(range.from).number;
    const last = doc.lineAt(range.to).number;
    for (let line = first; line <= last; line++) selectedLines.add(line);
  }
  const revealed = state.field(revealBlock, false);
  const isRevealed = (from: number, to: number) =>
    !!revealed && from >= revealed.from && to <= revealed.to;
  const intersects = (from: number, to: number) =>
    state.selection.ranges.some((range) => range.from <= to && range.to >= from);
  const styleLines = (from: number, to: number, className: string) => {
    const start = doc.lineAt(Math.max(0, Math.min(from, doc.length))).number;
    const end = doc.lineAt(
      Math.max(0, Math.min(Math.max(from, to - 1), doc.length)),
    ).number;
    for (let line = start; line <= end; line++) {
      ranges.push(Decoration.line({ class: className }).range(doc.line(line).from));
    }
  };
  for (const line of selectedLines) {
    ranges.push(Decoration.line({ class: 'cm-live-selected' }).range(doc.line(line).from));
  }

  if (front) {
    if (intersects(front.from, front.to) || isRevealed(front.from, front.to)) {
      styleLines(front.from, front.to, 'cm-live-frontmatter-source');
    } else {
      ranges.push(
        Decoration.replace({
          widget: new FrontMatterWidget(front.yaml, front.from, front.to),
          block: true,
        }).range(front.from, front.to),
      );
      atomic.push(Decoration.replace({}).range(front.from, front.to));
    }
  }

  const excludedCode: RevealRange[] = [];
  const revealedBlocks: RevealRange[] = [];
  const tableRanges: RevealRange[] = [];
  const tree = syntaxTree(state);

  tree.iterate({
    enter(node) {
      if (node.from > doc.length || node.to > doc.length) return undefined;
      if (front && node.from >= front.from && node.to <= front.to) return undefined;
      if (tableRanges.some((range) => node.from >= range.from && node.to <= range.to)) {
        return undefined;
      }
      if (node.name === 'InlineCode' || node.name === 'FencedCode' || node.name === 'CodeBlock') {
        excludedCode.push({ from: node.from, to: node.to });
      }
      const line = doc.lineAt(node.from).number;
      const active = activeLines.has(line);
      const blockReveal = intersects(node.from, node.to) || isRevealed(node.from, node.to);
      const reveal =
        active ||
        isRevealed(node.from, node.to) ||
        revealedBlocks.some((range) => node.from >= range.from && node.to <= range.to);
      switch (node.name) {
        case 'ATXHeading1':
        case 'SetextHeading1':
          ranges.push(Decoration.line({ class: 'cm-live-h1' }).range(doc.line(line).from));
          break;
        case 'ATXHeading2':
        case 'SetextHeading2':
          ranges.push(Decoration.line({ class: 'cm-live-h2' }).range(doc.line(line).from));
          break;
        case 'ATXHeading3':
          ranges.push(Decoration.line({ class: 'cm-live-h3' }).range(doc.line(line).from));
          break;
        case 'ATXHeading4':
          ranges.push(Decoration.line({ class: 'cm-live-h4' }).range(doc.line(line).from));
          break;
        case 'ATXHeading5':
          ranges.push(Decoration.line({ class: 'cm-live-h5' }).range(doc.line(line).from));
          break;
        case 'ATXHeading6':
          ranges.push(Decoration.line({ class: 'cm-live-h6' }).range(doc.line(line).from));
          break;
        case 'StrongEmphasis':
          ranges.push(Decoration.mark({ class: 'cm-live-strong' }).range(node.from, node.to));
          break;
        case 'Emphasis':
          ranges.push(Decoration.mark({ class: 'cm-live-em' }).range(node.from, node.to));
          break;
        case 'Strikethrough':
          ranges.push(Decoration.mark({ class: 'cm-live-strike' }).range(node.from, node.to));
          break;
        case 'InlineCode':
          ranges.push(Decoration.mark({ class: 'cm-live-code' }).range(node.from, node.to));
          break;
        case 'Link':
          ranges.push(Decoration.mark({ class: 'cm-live-link' }).range(node.from, node.to));
          break;
        case 'Autolink':
          ranges.push(Decoration.mark({ class: 'cm-live-link' }).range(node.from, node.to));
          break;
        case 'Blockquote':
          styleLines(node.from, node.to, 'cm-live-quote');
          break;
        case 'ListItem':
          styleLines(node.from, node.to, 'cm-live-li');
          break;
        case 'HeaderMark': {
          hideMarker(ranges, atomic, node.from, node.to, reveal);
          if (!reveal) {
            let end = node.to;
            while (end < doc.length && /[ \t]/.test(doc.sliceString(end, end + 1))) end++;
            if (end > node.to) hideMarker(ranges, atomic, node.to, end, false);
          }
          break;
        }
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'CodeMark':
        case 'CodeInfo':
        case 'SetextHeadingMark':
        case 'Escape':
        case 'LinkTitle':
        case 'Comment':
        case 'LinkMark':
          hideMarker(ranges, atomic, node.from, node.to, reveal);
          break;
        case 'URL':
          if (node.node.parent?.name === 'Link') {
            hideMarker(ranges, atomic, node.from, node.to, reveal);
          } else {
            ranges.push(Decoration.mark({ class: 'cm-live-link' }).range(node.from, node.to));
          }
          break;
        case 'QuoteMark':
          hideMarker(ranges, atomic, node.from, node.to, reveal);
          break;
        case 'ListMark': {
          const marker = doc.sliceString(node.from, node.to);
          const rest = doc.sliceString(node.to, doc.lineAt(node.to).to);
          const task = /^\s+\[[ xX]\]/.test(rest);
          if (task) {
            hideMarker(ranges, atomic, node.from, node.to, reveal);
            break;
          }
          if (reveal) {
            ranges.push(Decoration.mark({ class: 'cm-live-marker' }).range(node.from, node.to));
          } else {
            ranges.push(
              Decoration.replace({
                widget: new ListMarkerWidget(/^\d/.test(marker) ? marker : '•'),
              }).range(node.from, node.to),
            );
            atomic.push(Decoration.replace({}).range(node.from, node.to));
          }
          break;
        }
        case 'TaskMarker':
          ranges.push(
            Decoration.replace({
              widget: new TaskWidget(
                /\[[xX]\]/.test(doc.sliceString(node.from, node.to)),
                node.from,
                node.to,
                Boolean(options.readOnly),
              ),
            }).range(node.from, node.to),
          );
          atomic.push(Decoration.replace({}).range(node.from, node.to));
          break;
        case 'Image': {
          if (!options.inlineWidgets || blockReveal) {
            ranges.push(Decoration.mark({ class: 'cm-live-image-source' }).range(node.from, node.to));
            break;
          }
          const source = doc.sliceString(node.from, node.to);
          const match =
            /^!\[([^\]]*)\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)$/.exec(
              source,
            );
          ranges.push(
            Decoration.replace({
              widget: new ImageWidget(
                match?.[2] ?? match?.[3] ?? '',
                match?.[1] ?? '',
                node.from,
                node.to,
              ),
            }).range(node.from, node.to),
          );
          atomic.push(Decoration.replace({}).range(node.from, node.to));
          return false;
        }
        case 'HorizontalRule': {
          if (blockReveal) {
            ranges.push(Decoration.mark({ class: 'cm-live-marker' }).range(node.from, node.to));
          } else {
            const first = doc.lineAt(node.from);
            const last = doc.lineAt(Math.max(node.from, node.to - 1));
            ranges.push(
              Decoration.replace({
                widget: new RuleWidget(first.from, last.to),
                block: true,
              }).range(first.from, last.to),
            );
            atomic.push(Decoration.replace({}).range(first.from, last.to));
          }
          break;
        }
        case 'FencedCode':
        case 'CodeBlock': {
          if (blockReveal) {
            styleLines(node.from, node.to, 'cm-live-codeblock-source');
            revealedBlocks.push({ from: node.from, to: node.to });
            break;
          }
          const firstLine = doc.lineAt(node.from).number;
          const lastLine = doc.lineAt(Math.max(node.from, node.to - 1)).number;
          for (let number = firstLine; number <= lastLine; number++) {
            const classes = ['cm-live-codeblock-line'];
            if (number === firstLine) classes.push('cm-live-codeblock-first');
            if (number === lastLine) classes.push('cm-live-codeblock-last');
            ranges.push(
              Decoration.line({ class: classes.join(' ') }).range(doc.line(number).from),
            );
          }
          break;
        }
        case 'Table': {
          const range = tableRange(state, node.from, node.to);
          if (intersects(range.from, range.to) || isRevealed(range.from, range.to)) {
            styleLines(range.from, range.to, 'cm-live-table-source');
            revealedBlocks.push(range);
            break;
          }
          ranges.push(
            Decoration.replace({
              widget: new TableWidget(doc.sliceString(range.from, range.to), range.from, range.to),
              block: true,
            }).range(range.from, range.to),
          );
          atomic.push(Decoration.replace({}).range(range.from, range.to));
          tableRanges.push(range);
          break;
        }
        default:
          break;
      }
      return undefined;
    },
  });

  // Markleaf 扩展语法 ==高亮==：源码树不识别，按行扫描补充（非活动行隐藏 == 并加高亮样式）
  const lineText = doc.toString();
  const highlightPattern = /==([^=\n]+)==/g;
  let match: RegExpExecArray | null;
  while ((match = highlightPattern.exec(lineText)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const lineNumber = doc.lineAt(start).number;
    if (activeLines.has(lineNumber)) continue;
    if (excludedCode.some((range) => start >= range.from && end <= range.to)) continue;
    if (front && start >= front.from && end <= front.to) continue;
    const innerFrom = start + 2;
    const innerTo = end - 2;
    ranges.push(Decoration.mark({ class: 'cm-live-highlight' }).range(innerFrom, innerTo));
    hideMarker(ranges, atomic, start, innerFrom, false);
    hideMarker(ranges, atomic, innerTo, end, false);
  }

  return {
    decorations: Decoration.set(ranges, true),
    atomic: Decoration.set(atomic, true),
  };
}

type LiveFieldValue = Built & {
  front: FrontMatterRange | null;
  selection: string;
};

function selectionKey(state: EditorState): string {
  return state.selection.ranges
    .map(
      (range) =>
        `${state.doc.lineAt(range.from).number}-${state.doc.lineAt(range.to).number}${
          range.empty ? '' : '+'
        }`,
    )
    .join(',');
}

export function livePreview(options: LivePreviewOptions = {}): Extension {
  const field: StateField<LiveFieldValue> = StateField.define<LiveFieldValue>({
    create(state) {
      const front = splitFrontMatter(state.doc.toString());
      return {
        ...buildDecorations(state, options, front),
        front,
        selection: selectionKey(state),
      };
    },
    update(value, transaction) {
      const previousReveal = transaction.startState.field(revealBlock, false);
      const nextReveal = transaction.state.field(revealBlock, false);
      const revealChanged =
        previousReveal?.from !== nextReveal?.from || previousReveal?.to !== nextReveal?.to;
      if (transaction.docChanged) {
        const front = splitFrontMatter(transaction.state.doc.toString());
        return {
          ...buildDecorations(transaction.state, options, front),
          front,
          selection: selectionKey(transaction.state),
        };
      }
      const selection = selectionKey(transaction.state);
      if (selection === value.selection && !revealChanged) return value;
      return {
        ...value,
        ...buildDecorations(transaction.state, options, value.front),
        selection,
      };
    },
    provide(value): Extension[] {
      return [
        EditorView.decorations.from(value, (state) => state.decorations),
        EditorView.atomicRanges.of(
          (view) => view.state.field(field, false)?.atomic ?? Decoration.none,
        ),
      ];
    },
  });
  return [revealBlock, field];
}
