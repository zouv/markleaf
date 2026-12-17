import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import {
  copyLineDown,
  copyLineUp,
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  moveLineDown,
  moveLineUp,
  redo,
  selectAll,
  toggleComment,
  undo,
} from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search';
import type { Command } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { LineNumbersMode } from '../settings';
import { livePreview } from './livePreview';

export interface SourceEditorHandle {
  focus: () => void;
  jumpToLine: (line: number) => void;
  insertAroundSelection: (prefix: string, suffix?: string, placeholder?: string) => void;
  openSearch: () => void;
  runCommand: (name: string) => void;
}

interface SourceEditorProps {
  tabId: string;
  value: string;
  fontSize: number;
  lineHeight: number;
  lineNumbers: LineNumbersMode;
  wordWrap: boolean;
  tabSize: 2 | 4;
  autoPairBracket: boolean;
  autoPairQuote: boolean;
  autoPairMarkdown: boolean;
  typewriterMode: boolean;
  dark: boolean;
  onChange: (value: string) => void;
  onCursorLine: (line: number) => void;
  onFocus?: () => void;
  onGoToLine?: () => void;
}

const editorStateCache = new Map<string, EditorState>();
const editorCallbacks = new Map<string, EditorCallbacks>();

/** 清理已关闭页签缓存的编辑器状态（撤销历史只保留给仍打开的页签）。 */
export function pruneSourceEditorStates(keepTabIds: Set<string>): void {
  for (const id of editorStateCache.keys()) {
    if (!keepTabIds.has(id)) editorStateCache.delete(id);
  }
  for (const id of editorCallbacks.keys()) {
    if (!keepTabIds.has(id)) editorCallbacks.delete(id);
  }
}

const fontSizeCompartment = new Compartment();
const lineNumbersCompartment = new Compartment();
const wrappingCompartment = new Compartment();
const pairCompartment = new Compartment();
const indentCompartment = new Compartment();
const editableCompartment = new Compartment();

const MARKLEAF_HIGHLIGHT = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.55em', fontWeight: '700', lineHeight: '1.35' },
  { tag: tags.heading2, fontSize: '1.36em', fontWeight: '700', lineHeight: '1.4' },
  { tag: tags.heading3, fontSize: '1.2em', fontWeight: '700' },
  { tag: tags.heading4, fontSize: '1.08em', fontWeight: '700' },
  { tag: tags.heading5, fontSize: '1em', fontWeight: '700' },
  { tag: tags.heading6, fontSize: '1em', fontWeight: '700', color: 'var(--ml-text-muted)' },
  { tag: tags.heading, fontWeight: '700', color: 'var(--ml-text-main)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--ml-accent)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--ml-accent)' },
  { tag: tags.monospace, fontFamily: 'var(--ml-font-mono)' },
  { tag: tags.quote, color: 'var(--ml-text-muted)', fontStyle: 'italic' },
  { tag: [tags.meta, tags.processingInstruction, tags.contentSeparator, tags.punctuation], color: 'var(--ml-text-faint)' },
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: 'var(--ml-syn-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp, tags.escape], color: 'var(--ml-syn-string)' },
  { tag: [tags.number, tags.bool, tags.atom, tags.null], color: 'var(--ml-syn-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment], color: 'var(--ml-syn-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.typeName, tags.className, tags.tagName], color: 'var(--ml-syn-keyword)' },
  { tag: tags.invalid, color: 'var(--ml-syn-invalid)' },
]);

const SEARCH_PHRASES: Record<string, string> = {
  Find: '查找',
  Replace: '替换',
  next: '下一个',
  previous: '上一个',
  all: '全选',
  'match case': '区分大小写',
  regexp: '正则表达式',
  'by word': '全字匹配',
  replace: '替换',
  'replace all': '全部替换',
  close: '关闭查找',
  'current match': '当前匹配',
  'on line': '位于行',
  'Go to line': '跳转到行',
  Go: '跳转',
};

function isMarkdownPairToken(text: string): boolean {
  return text === '*' || text === '=' || text === '~' || text === '`';
}

/** Markdown 符号自动配对：选中文本用 * / = / ~ / ` 包裹，空选区输入 ` 补全一对。 */
const markdownPairInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (!isMarkdownPairToken(text)) return false;
  if (view.compositionStarted || view.state.readOnly) return false;
  const sel = view.state.selection.main;
  if (from !== sel.from || to !== sel.to) return false;
  if (text !== '`' && sel.from === sel.to) return false;
  const selected = view.state.sliceDoc(sel.from, sel.to);
  const insert = text + selected + text;
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    selection: { anchor: sel.from + 1, head: sel.from + 1 + selected.length },
    userEvent: 'input',
  });
  return true;
});

function pairExtensions(autoPairBracket: boolean, autoPairQuote: boolean, autoPairMarkdown: boolean): Extension {
  const brackets: string[] = [];
  if (autoPairBracket) brackets.push('(', '[', '{');
  if (autoPairQuote) brackets.push('"', "'");
  const extensions: Extension[] = [
    EditorState.languageData.of(() => [{ closeBrackets: { brackets } }]),
  ];
  if (autoPairMarkdown) extensions.push(markdownPairInput);
  return extensions;
}

function lineNumbersExtension(mode: LineNumbersMode): Extension {
  if (mode === 'off') return [];
  if (mode === 'sparse') {
    return [
      lineNumbers({
        formatNumber: (line) => (line === 1 || line % 10 === 0 ? String(line) : '·'),
      }),
      foldGutter(),
    ];
  }
  return [lineNumbers(), foldGutter()];
}

function themeExtension(fontSize: number, lineHeight: number, dark: boolean): Extension {
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        fontSize: `${fontSize}px`,
        color: 'var(--ml-text-main)',
        backgroundColor: 'var(--ml-bg-surface)',
      },
      '.cm-scroller': {
        fontFamily: 'var(--ml-font-mono)',
        lineHeight: String(lineHeight),
        overflow: 'auto',
      },
      '.cm-content': {
        padding: '20px 0',
        caretColor: 'var(--ml-text-main)',
      },
      '.cm-line': {
        padding: '0 24px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--ml-bg-panel)',
        color: 'var(--ml-text-faint)',
        border: 'none',
        borderRight: '1px solid var(--ml-border)',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        minWidth: '34px',
        padding: '0 8px 0 4px',
        textAlign: 'right',
      },
      '.cm-foldGutter .cm-gutterElement': {
        padding: '0 2px',
        color: 'var(--ml-text-faint)',
      },
      '.cm-activeLine': {
        backgroundColor: 'var(--ml-accent-soft)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: 'var(--ml-accent)',
        fontWeight: '700',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--ml-text-main)',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'var(--ml-accent-soft)',
      },
      '.cm-panels': {
        backgroundColor: 'var(--ml-bg-panel)',
        color: 'var(--ml-text-main)',
        borderColor: 'var(--ml-border)',
      },
      '.cm-panels.cm-panels-top': {
        borderBottom: '1px solid var(--ml-border)',
      },
      '.cm-searchMatch': {
        backgroundColor: 'var(--ml-highlight-bg)',
        color: 'var(--ml-highlight-text)',
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: 'var(--ml-accent-soft)',
      },
      '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
        backgroundColor: 'var(--ml-accent-soft)',
        outline: '1px solid var(--ml-accent)',
      },
      '.cm-foldPlaceholder': {
        backgroundColor: 'var(--ml-bg-panel)',
        border: '1px solid var(--ml-border)',
        color: 'var(--ml-text-muted)',
      },
      '.cm-tooltip': {
        backgroundColor: 'var(--ml-bg-elevated)',
        border: '1px solid var(--ml-border-strong)',
        color: 'var(--ml-text-main)',
      },
      '.cm-panels .cm-textfield': {
        backgroundColor: 'var(--ml-bg-surface)',
        color: 'var(--ml-text-main)',
        border: '1px solid var(--ml-border-strong)',
        borderRadius: '5px',
      },
      '.cm-panels .cm-button': {
        backgroundColor: 'var(--ml-bg-surface)',
        backgroundImage: 'none',
        color: 'var(--ml-text-main)',
        border: '1px solid var(--ml-border-strong)',
        borderRadius: '5px',
      },
      '.cm-panels .cm-button:hover': {
        borderColor: 'var(--ml-accent)',
      },
    },
    { dark },
  );
}

function toggleInline(marker: string, placeholder: string): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const doc = view.state.doc;
    const before = doc.sliceString(Math.max(0, from - marker.length), from);
    const after = doc.sliceString(to, Math.min(doc.length, to + marker.length));
    const left = doc.sliceString(Math.max(0, from - 6), from);
    const right = doc.sliceString(to, Math.min(doc.length, to + 6));
    const leftRun = /(\*+)$/.exec(left)?.[1].length ?? 0;
    const rightRun = /^(\*+)/.exec(right)?.[1].length ?? 0;
    const wrapped =
      marker === '**'
        ? leftRun >= 2 && rightRun >= 2
        : marker === '*'
          ? leftRun % 2 === 1 && rightRun % 2 === 1
          : before === marker && after === marker;
    if (wrapped) {
      view.dispatch({
        changes: [
          { from: from - marker.length, to: from, insert: '' },
          { from: to, to: to + marker.length, insert: '' },
        ],
        selection: { anchor: from - marker.length, head: to - marker.length },
        userEvent: 'input',
      });
      return true;
    }
    if (from === to) {
      const insert = marker + placeholder + marker;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + marker.length, head: from + marker.length + placeholder.length },
        userEvent: 'input',
      });
      return true;
    }
    view.dispatch({
      changes: [
        { from, to: from, insert: marker },
        { from: to, to, insert: marker },
      ],
      selection: { anchor: from + marker.length, head: to + marker.length },
      userEvent: 'input',
    });
    return true;
  };
}

function linePrefixCommand(prefix: string, pattern: RegExp, alternates: RegExp[] = []): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const start = view.state.doc.lineAt(from).number;
    const end = view.state.doc.lineAt(to).number;
    const changes: { from: number; to?: number; insert: string }[] = [];
    for (let number = start; number <= end; number++) {
      const line = view.state.doc.line(number);
      const indent = /^[ \t]*/.exec(line.text)?.[0] ?? '';
      const rest = line.text.slice(indent.length);
      const match = pattern.exec(rest);
      if (match) {
        changes.push({
          from: line.from + indent.length,
          to: line.from + indent.length + match[0].length,
          insert: '',
        });
      } else {
        const alternate = alternates.map((item) => item.exec(rest)).find(Boolean);
        changes.push(
          alternate
            ? {
                from: line.from + indent.length,
                to: line.from + indent.length + alternate[0].length,
                insert: prefix,
              }
            : { from: line.from + indent.length, insert: prefix },
        );
      }
    }
    const changeSet = view.state.changes(changes);
    view.dispatch({ changes, selection: view.state.selection.map(changeSet, 1), userEvent: 'input' });
    return true;
  };
}

function headingCommand(level: number): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const start = view.state.doc.lineAt(from).number;
    const end = view.state.doc.lineAt(to).number;
    const prefix = `${'#'.repeat(level)} `;
    const changes: { from: number; to?: number; insert: string }[] = [];
    for (let number = start; number <= end; number++) {
      const line = view.state.doc.line(number);
      const indent = /^[ \t]*/.exec(line.text)?.[0] ?? '';
      const match = /^(#{1,6})\s+/.exec(line.text.slice(indent.length));
      if (match) {
        changes.push({
          from: line.from + indent.length,
          to: line.from + indent.length + match[0].length,
          insert: match[1].length === level ? '' : prefix,
        });
      } else {
        changes.push({ from: line.from + indent.length, insert: prefix });
      }
    }
    const changeSet = view.state.changes(changes);
    view.dispatch({ changes, selection: view.state.selection.map(changeSet, 1), userEvent: 'input' });
    return true;
  };
}

function insertLinkCommand(): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    const label = selected || '链接文字';
    const insert = `[${label}](https://)`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + 1, head: from + 1 + label.length },
      userEvent: 'input',
    });
    return true;
  };
}

function codeBlockCommand(): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    const body = view.state.sliceDoc(from, to) || '// 代码块';
    const insert = `\n\`\`\`\n${body}\n\`\`\`\n`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + 5, head: from + 5 + body.length },
      userEvent: 'input',
    });
    return true;
  };
}

function insertTextCommand(text: string): Command {
  return (view) => {
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      userEvent: 'input',
    });
    return true;
  };
}

function formatCommands(): Record<string, Command> {
  return {
    bold: toggleInline('**', '加粗文本'),
    italic: toggleInline('*', '斜体文本'),
    strikethrough: toggleInline('~~', '删除线文本'),
    mark: toggleInline('==', '重点高亮'),
    code: toggleInline('`', 'code'),
    link: insertLinkCommand(),
    heading2: headingCommand(2),
    heading3: headingCommand(3),
    quote: linePrefixCommand('> ', /^>\s?/),
    bullet: linePrefixCommand('- ', /^[-+*]\s+/, [/^\d+[.)]\s+/, /^[-+*]\s+\[[ xX]\]\s+/]),
    task: linePrefixCommand('- [ ] ', /^[-+*]\s+\[[ xX]\]\s+/, [/^\d+[.)]\s+/, /^[-+*]\s+/]),
    codeBlock: codeBlockCommand(),
    rule: insertTextCommand('\n---\n'),
    table: insertTextCommand('\n| A | B |\n| --- | --- |\n|  |  |\n'),
  };
}

interface EditorCallbacks {
  onChange: (value: string) => void;
  onCursorLine: (line: number) => void;
  onFocus?: () => void;
  onGoToLine?: () => void;
  typewriterMode: boolean;
}

function createEditorState(doc: string, props: SourceEditorProps): EditorState {
  const tabId = props.tabId;
  return EditorState.create({
    doc,
    extensions: [
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      highlightSelectionMatches(),
      rectangularSelection(),
      crosshairCursor(),
      search({ top: true }),
      syntaxHighlighting(MARKLEAF_HIGHLIGHT),
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      livePreview(),
      EditorState.phrases.of(SEARCH_PHRASES),
      keymap.of([
        { key: 'Tab', run: indentMore },
        { key: 'Shift-Tab', run: indentLess },
        { key: 'Mod-b', run: toggleInline('**', '加粗文本') },
        { key: 'Mod-i', run: toggleInline('*', '斜体文本') },
        { key: 'Mod-/', run: toggleComment },
        {
          key: 'Mod-g',
          run: () => {
            editorCallbacks.get(tabId)?.onGoToLine?.();
            return true;
          },
        },
        { key: 'Alt-ArrowUp', run: moveLineUp },
        { key: 'Alt-ArrowDown', run: moveLineDown },
        { key: 'Shift-Alt-ArrowUp', run: copyLineUp },
        { key: 'Shift-Alt-ArrowDown', run: copyLineDown },
        { key: 'Mod-Shift-k', run: deleteLine },
        { key: 'Mod-]', run: indentMore },
        { key: 'Mod-[', run: indentLess },
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...completionKeymap,
        ...foldKeymap,
      ]),
      fontSizeCompartment.of(themeExtension(props.fontSize, props.lineHeight, props.dark)),
      lineNumbersCompartment.of(lineNumbersExtension(props.lineNumbers)),
      wrappingCompartment.of(props.wordWrap ? EditorView.lineWrapping : []),
      pairCompartment.of(
        pairExtensions(props.autoPairBracket, props.autoPairQuote, props.autoPairMarkdown),
      ),
      indentCompartment.of(indentUnit.of(' '.repeat(props.tabSize))),
      editableCompartment.of(EditorView.editable.of(true)),
      EditorView.contentAttributes.of({ spellcheck: 'false' }),
      EditorView.updateListener.of((update) => {
        const current = editorCallbacks.get(tabId);
        if (!current) return;
        if (update.docChanged) {
          current.onChange(update.state.doc.toString());
        }
        if (update.docChanged || update.selectionSet) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head).number;
          current.onCursorLine(line);
          if (current.typewriterMode) {
            scheduleTypewriter(update.view, head);
          }
        }
      }),
      EditorView.domEventHandlers({
        focus: () => {
          editorCallbacks.get(tabId)?.onFocus?.();
          return false;
        },
      }),
    ],
  });
}

let typewriterFrame: number | null = null;
function scheduleTypewriter(view: EditorView, head: number): void {
  if (typewriterFrame !== null) window.cancelAnimationFrame(typewriterFrame);
  typewriterFrame = window.requestAnimationFrame(() => {
    typewriterFrame = null;
    if (!view.dom.isConnected) return;
    const scroller = view.scrollDOM;
    const coords = view.coordsAtPos(Math.min(head, view.state.doc.length));
    if (!coords) return;
    const rect = scroller.getBoundingClientRect();
    const target = scroller.scrollTop + (coords.top - rect.top) - rect.height * 0.42;
    if (Math.abs(target - scroller.scrollTop) > 4) {
      scroller.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    }
  });
}

const SourceEditor = forwardRef<SourceEditorHandle, SourceEditorProps>(function SourceEditor(
  props,
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; hasSelection: boolean } | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  editorCallbacks.set(props.tabId, {
    onChange: props.onChange,
    onCursorLine: props.onCursorLine,
    onFocus: props.onFocus,
    onGoToLine: props.onGoToLine,
    typewriterMode: props.typewriterMode,
  });

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;
    const currentProps = propsRef.current;
    const cached = editorStateCache.get(props.tabId);
    const state =
      cached && cached.doc.toString() === currentProps.value
        ? cached
        : createEditorState(currentProps.value, currentProps);
    const view = new EditorView({ state, parent });
    viewRef.current = view;
    view.dispatch({
      effects: [
        fontSizeCompartment.reconfigure(
          themeExtension(currentProps.fontSize, currentProps.lineHeight, currentProps.dark),
        ),
        lineNumbersCompartment.reconfigure(lineNumbersExtension(currentProps.lineNumbers)),
        wrappingCompartment.reconfigure(currentProps.wordWrap ? EditorView.lineWrapping : []),
        pairCompartment.reconfigure(
          pairExtensions(
            currentProps.autoPairBracket,
            currentProps.autoPairQuote,
            currentProps.autoPairMarkdown,
          ),
        ),
        indentCompartment.reconfigure(indentUnit.of(' '.repeat(currentProps.tabSize))),
      ],
    });

    return () => {
      editorStateCache.set(props.tabId, view.state);
      if (typewriterFrame !== null) {
        window.cancelAnimationFrame(typewriterFrame);
        typewriterFrame = null;
      }
      viewRef.current = null;
      view.destroy();
    };
  }, [props.tabId]);

  // 设置变化时热重配主题 / 字号 / 行号 / 折行 / 自动配对 / 缩进，不重建文档与撤销历史
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        fontSizeCompartment.reconfigure(
          themeExtension(props.fontSize, props.lineHeight, props.dark),
        ),
        lineNumbersCompartment.reconfigure(lineNumbersExtension(props.lineNumbers)),
        wrappingCompartment.reconfigure(props.wordWrap ? EditorView.lineWrapping : []),
        pairCompartment.reconfigure(
          pairExtensions(props.autoPairBracket, props.autoPairQuote, props.autoPairMarkdown),
        ),
        indentCompartment.reconfigure(indentUnit.of(' '.repeat(props.tabSize))),
      ],
    });
  }, [
    props.fontSize,
    props.lineHeight,
    props.dark,
    props.lineNumbers,
    props.wordWrap,
    props.tabSize,
    props.autoPairBracket,
    props.autoPairQuote,
    props.autoPairMarkdown,
  ]);

  // 外部（如阅读区任务框切换、保存回写）更新文档内容时同步到编辑器
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (view.state.doc.toString() === props.value) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: props.value },
    });
  }, [props.value]);

  useEffect(() => {
    if (!menu) return;
    const closeOnPointer = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.ml-editor-context-menu')) setMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMenu(null);
    };
    window.addEventListener('pointerdown', closeOnPointer, true);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.removeEventListener('pointerdown', closeOnPointer, true);
      window.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [menu]);

  const runCommandByName = (name: string) => {
    const view = viewRef.current;
    if (!view) return;
    const base: Record<string, Command> = {
      undo,
      redo,
      moveLineUp,
      moveLineDown,
      copyLineUp,
      copyLineDown,
      deleteLine,
      selectAll,
      indentMore,
      indentLess,
      toggleComment,
    };
    if (name.startsWith('format:')) {
      formatCommands()[name.slice('format:'.length)]?.(view);
    } else {
      base[name]?.(view);
    }
    view.focus();
  };

  const copyOrCut = (cut: boolean) => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    if (sel.empty) return;
    const text = view.state.sliceDoc(sel.from, sel.to);
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        if (!cut) return;
        const current = viewRef.current;
        if (!current) return;
        const range = current.state.selection.main;
        current.dispatch({
          changes: { from: range.from, to: range.to, insert: '' },
          selection: { anchor: range.from },
          userEvent: 'delete',
        });
        current.focus();
      })
      .catch(() => {});
  };

  const pasteFromClipboard = () => {
    const view = viewRef.current;
    if (!view) return;
    void navigator.clipboard
      .readText()
      .then((text) => {
        const current = viewRef.current;
        if (!current) return;
        current.dispatch({
          ...current.state.replaceSelection(text),
          userEvent: 'input',
        });
        current.focus();
      })
      .catch(() => {});
  };

  const openContextMenu = (e: ReactMouseEvent) => {
    const view = viewRef.current;
    if (!view) return;
    e.preventDefault();
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (
      pos !== null &&
      !view.state.selection.ranges.some((range) => pos >= range.from && pos <= range.to)
    ) {
      view.dispatch({ selection: { anchor: pos } });
    }
    view.focus();
    setMenu({
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 260)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 460)),
      hasSelection: !view.state.selection.main.empty,
    });
  };

  const menuAction = (action: () => void) => {
    setMenu(null);
    action();
  };

  useImperativeHandle(
    ref,
    () => ({
      focus: () => viewRef.current?.focus(),
      jumpToLine: (line: number) => {
        const view = viewRef.current;
        if (!view) return;
        const clamped = Math.max(1, Math.min(line, view.state.doc.lines));
        const pos = view.state.doc.line(clamped).from;
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
        view.focus();
      },
      insertAroundSelection: (prefix: string, suffix = '', placeholder = '文本') => {
        const view = viewRef.current;
        if (!view) return;
        const sel = view.state.selection.main;
        const selected = view.state.sliceDoc(sel.from, sel.to) || placeholder;
        const insert = prefix + selected + suffix;
        view.dispatch({
          changes: { from: sel.from, to: sel.to, insert },
          selection: {
            anchor: sel.from + prefix.length,
            head: sel.from + prefix.length + selected.length,
          },
          userEvent: 'input',
          scrollIntoView: true,
        });
        view.focus();
      },
      openSearch: () => {
        const view = viewRef.current;
        if (!view) return;
        openSearchPanel(view);
      },
      runCommand: (name: string) => runCommandByName(name),
    }),
    [],
  );

  return (
    <div
      ref={containerRef}
      className="ml-source-editor"
      onContextMenu={openContextMenu}
    >
      {menu && (
        <div
          className="ml-context-menu ml-editor-context-menu"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
        >
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('undo'))}
          >
            <span>撤销</span>
            <kbd>Ctrl+Z</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('redo'))}
          >
            <span>重做</span>
            <kbd>Ctrl+Shift+Z</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            disabled={!menu.hasSelection}
            onClick={() => menuAction(() => copyOrCut(true))}
          >
            <span>剪切</span>
            <kbd>Ctrl+X</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            disabled={!menu.hasSelection}
            onClick={() => menuAction(() => copyOrCut(false))}
          >
            <span>复制</span>
            <kbd>Ctrl+C</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(pasteFromClipboard)}
          >
            <span>粘贴</span>
            <kbd>Ctrl+V</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('selectAll'))}
          >
            <span>全选</span>
            <kbd>Ctrl+A</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() =>
              menuAction(() => {
                const view = viewRef.current;
                if (view) openSearchPanel(view);
              })
            }
          >
            <span>查找 / 替换</span>
            <kbd>Ctrl+F</kbd>
          </button>
          <div className="ml-menu-sep" />
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('moveLineUp'))}
          >
            <span>上移当前行</span>
            <kbd>Alt+↑</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('moveLineDown'))}
          >
            <span>下移当前行</span>
            <kbd>Alt+↓</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('copyLineUp'))}
          >
            <span>向上复制行</span>
            <kbd>Shift+Alt+↑</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('copyLineDown'))}
          >
            <span>向下复制行</span>
            <kbd>Shift+Alt+↓</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('deleteLine'))}
          >
            <span>删除当前行</span>
            <kbd>Ctrl+Shift+K</kbd>
          </button>
          <button
            type="button"
            className="ml-context-item"
            onClick={() => menuAction(() => runCommandByName('toggleComment'))}
          >
            <span>切换注释</span>
            <kbd>Ctrl+/</kbd>
          </button>
          <div className="ml-menu-sep" />
          {[
            ['format:bold', '加粗', 'Ctrl+B'],
            ['format:italic', '斜体', 'Ctrl+I'],
            ['format:strikethrough', '删除线', ''],
            ['format:mark', '高亮', ''],
            ['format:code', '行内代码', ''],
            ['format:link', '链接', ''],
            ['format:heading2', '二级标题', ''],
            ['format:heading3', '三级标题', ''],
            ['format:quote', '引用', ''],
            ['format:bullet', '无序列表', ''],
            ['format:task', '待办事项', ''],
            ['format:codeBlock', '代码块', ''],
            ['format:rule', '分割线', ''],
            ['format:table', '插入表格', ''],
          ].map(([id, label, shortcut]) => (
            <button
              key={id}
              type="button"
              className="ml-context-item"
              onClick={() => menuAction(() => runCommandByName(id))}
            >
              <span>{label}</span>
              {shortcut && <kbd>{shortcut}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

export default SourceEditor;
