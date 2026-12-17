import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  getAppInfo,
  getStartupDocument,
  isTauriRuntime,
  onOpenDocumentsRequested,
  openExternalUrl,
  openMarkdownFile,
  openFileDirectory,
  pickMarkdownFile,
  renderMarkdown,
  revealMainWindow,
  saveMarkdownDialog,
  saveMarkdownFile,
  setSingleWindowMode,
  takePendingOpenDocuments,
  toggleMarkdownTask,
  type DocStats,
  type DocumentSession,
  type SiblingFile,
  type TocItem,
} from './api';
import SettingsDialog from './components/SettingsDialog';
import SidebarDirectoryTree from './components/SidebarDirectoryTree';
import SourceEditor, {
  pruneSourceEditorStates,
  type SourceEditorHandle,
} from './components/SourceEditor';
import TitleBar, { type DocTabSummary } from './components/TitleBar';
import {
  buildFileTreeCards,
  buildTabColorMap,
  directoryOfFile,
  type FileTreeCard,
} from './sidebarTree';
import { DEMO_MARKDOWN } from './demoDoc';
import {
  buildSnippet,
  escapeRegExp,
  extractSearchTerms,
  searchDocuments,
  type SearchDocumentHit,
  type SearchSourceDocument,
} from './globalSearch';
import {
  FONT_PRESET_MAP,
  loadSettings,
  normalizeContentForSave,
  PAGE_WIDTH_MAP,
  saveSettings,
  THEME_OPTIONS,
  type AppSettings,
  type PageWidthMode,
  type StatsUnit,
  type ThemeId,
  type ViewMode,
} from './settings';
import Icon from './ui/Icon';

interface DocTabState {
  id: string;
  filePath: string | null;
  fileName: string;
  dirPath: string;
  encoding: string;
  content: string;
  savedContent: string;
  html: string;
  toc: TocItem[];
  stats: DocStats;
  siblings: SiblingFile[];
  activeLine: number;
  viewMode: ViewMode;
  /** 当前文档临时调整的编辑区字号（null 表示跟随设置默认值） */
  editorFontSizeOverride: number | null;
  /** 当前文档临时调整的阅读区正文字号（null 表示跟随设置默认值） */
  proseFontSizeOverride: number | null;
}

const MIN_EDITOR_FONT_SIZE = 10;
const MAX_EDITOR_FONT_SIZE = 36;
const MIN_PROSE_FONT_SIZE = 6;
const MAX_PROSE_FONT_SIZE = 48;

type FontTarget = 'editor' | 'prose';

const OPEN_PATHS_STORAGE_KEY = 'markleaf.openPaths.v1';
const RECENT_FILES_STORAGE_KEY = 'markleaf.recentFiles.v1';
const MAX_RECENT_FILES = 15;

function loadRecentFiles(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string').slice(0, MAX_RECENT_FILES);
  } catch {
    return [];
  }
}

function isEmptyTabContent(tab: DocTabState): boolean {
  return tab.id === 'tab-welcome' && tab.content === tab.savedContent;
}

function isExternalLink(href: string): boolean {
  return /^(?:https?:\/\/|mailto:)/i.test(href);
}

/** 把文档内的相对链接解析为当前文档同目录下的绝对路径（去除 #锚点与 ?查询串）。 */
function resolveLocalDocumentPath(baseDir: string, href: string): string | null {
  let raw = href.split('#')[0].split('?')[0].trim();
  if (!raw) return null;
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // 非法百分号编码时保留原文
  }
  raw = raw.replace(/^file:\/\/\//i, '');
  if (!raw) return null;

  const sep = baseDir.includes('\\') ? '\\' : '/';
  const isAbsolute = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('/') || raw.startsWith('\\');
  const absolute = isAbsolute ? raw : `${baseDir}${sep}${raw}`;
  const normalized = absolute.replace(/[\\/]+/g, sep);

  const drive = normalized.match(/^([a-zA-Z]:)(.*)$/);
  const prefix = drive ? `${drive[1]}${sep}` : normalized.startsWith(sep) ? sep : '';
  const rest = drive ? drive[2] : normalized;

  const parts: string[] = [];
  for (const part of rest.split(sep)) {
    if (!part || part === '.') continue;
    if (part === '..') {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  if (parts.length === 0) return null;
  return `${prefix}${parts.join(sep)}`;
}

const EMPTY_STATS: DocStats = {
  chars: 0,
  charsWithSpaces: 0,
  words: 0,
  paragraphs: 1,
  lines: 1,
  readingMinutes: 1,
  tasksTotal: 0,
  tasksDone: 0,
};

let tabCounter = 1;
function createTabId(): string {
  tabCounter += 1;
  return `tab-${Date.now()}-${tabCounter}`;
}

interface MermaidBlockState {
  source: string;
  theme: 'dark' | 'default';
  status: 'loading' | 'done' | 'error';
}

let mermaidRenderSeq = 0;
const mermaidBlockStates = new WeakMap<HTMLElement, MermaidBlockState>();

function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0 || !text) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark key={index} className="ml-search-mark">
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );
  const [appVersion, setAppVersion] = useState<string>('0.4.0');

  // 视图与面板状态（视图模式按文档页签各自保存）
  const [leftOpen, setLeftOpen] = useState<boolean>(() => loadSettings().defaultLeftSidebar);
  const [rightOpen, setRightOpen] = useState<boolean>(() => loadSettings().defaultRightSidebar);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSettings().leftSidebarWidth);
  useEffect(() => {
    setSidebarWidth(settings.leftSidebarWidth);
  }, [settings.leftSidebarWidth]);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  // 多页签状态
  const [tabs, setTabs] = useState<DocTabState[]>(() => [
    {
      id: 'tab-welcome',
      filePath: null,
      fileName: '欢迎使用 MarkLeaf.md',
      dirPath: '',
      encoding: 'UTF-8',
      content: DEMO_MARKDOWN,
      savedContent: DEMO_MARKDOWN,
      html: '',
      toc: [],
      stats: EMPTY_STATS,
      siblings: [],
      activeLine: 1,
      viewMode: settings.defaultViewMode,
      editorFontSizeOverride: null,
      proseFontSizeOverride: null,
    },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('tab-welcome');
  const [recentFiles, setRecentFiles] = useState<string[]>(() => loadRecentFiles());

  // 搜索、过滤器与弹出菜单状态
  const [fileFilter, setFileFilter] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [toast, setToast] = useState<string | null>(null);
  const [copyMenuOpen, setCopyMenuOpen] = useState<boolean>(false);
  const [tablePickerOpen, setTablePickerOpen] = useState<boolean>(false);
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number }>({ rows: 3, cols: 4 });
  const [alertMenuOpen, setAlertMenuOpen] = useState<boolean>(false);
  const [statsTipOpen, setStatsTipOpen] = useState<boolean>(false);
  const [gotoLineOpen, setGotoLineOpen] = useState<boolean>(false);
  const [gotoLineValue, setGotoLineValue] = useState<string>('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState<boolean>(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [siblingSearchDocs, setSiblingSearchDocs] = useState<
    { path: string; fileName: string; content: string }[]
  >([]);
  const [siblingSearchLoading, setSiblingSearchLoading] = useState<boolean>(false);
  const [fontSizeTip, setFontSizeTip] = useState<{
    target: FontTarget;
    size: number;
    defaultSize: number;
  } | null>(null);
  // 首屏（含打开文档或欢迎页）渲染提交后置为 true，用于显示隐藏启动的主窗口
  const [bootstrapSettled, setBootstrapSettled] = useState<boolean>(false);

  // 内置图片灯箱状态
  const [lightbox, setLightbox] = useState<{ src: string; alt: string; scale: number } | null>(null);

  const editorRef = useRef<SourceEditorHandle | null>(null);
  const lastFocusPaneRef = useRef<FontTarget>('editor');
  const readerRef = useRef<HTMLElement | null>(null);
  const tocRef = useRef<HTMLElement | null>(null);
  const readerScrollFrameRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const sidebarResizeRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
    width: number;
  } | null>(null);
  const gotoLineInputRef = useRef<HTMLInputElement | null>(null);
  const globalSearchInputRef = useRef<HTMLInputElement | null>(null);
  const siblingContentCacheRef = useRef<
    Map<string, { path: string; fileName: string; content: string }>
  >(new Map());
  const pendingRevealRef = useRef<{ tabId: string; line: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const fontSizeTipTimerRef = useRef<number | null>(null);
  const lastPageWidthRef = useRef<PageWidthMode>('comfortable');
  const openPathInTabRef = useRef<(path: string) => Promise<string | null>>(async () => null);
  const drainPendingRef = useRef<() => Promise<void>>(async () => {});
  const bootstrapDoneRef = useRef(false);
  const windowRevealedRef = useRef(false);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );
  const viewMode: ViewMode = activeTab?.viewMode ?? settings.defaultViewMode;
  const effectiveEditorFontSize = activeTab?.editorFontSizeOverride ?? settings.editorFontSize;
  const effectiveProseFontSize = activeTab?.proseFontSizeOverride ?? settings.proseFontSize;

  const isDirty = activeTab ? activeTab.content !== activeTab.savedContent : false;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2400);
  }, []);

  // 监听操作系统亮暗模式变化
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const effectiveTheme: ThemeId = useMemo(() => {
    if (settings.followSystemTheme) {
      return systemDark ? settings.darkTheme : settings.lightTheme;
    }
    return settings.theme;
  }, [settings.followSystemTheme, settings.darkTheme, settings.lightTheme, settings.theme, systemDark]);

  const isDarkTheme = useMemo(
    () => (THEME_OPTIONS.find((t) => t.id === effectiveTheme)?.group ?? 'light') === 'dark',
    [effectiveTheme],
  );

  // 同步主题与全局样式属性到 document.documentElement
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme);
    document.documentElement.setAttribute(
      'data-hide-scrollbar',
      settings.hideScrollbar ? 'true' : 'false',
    );
  }, [effectiveTheme, settings.hideScrollbar]);

  useEffect(() => {
    if (settings.pageWidthMode !== 'full') {
      lastPageWidthRef.current = settings.pageWidthMode;
    }
  }, [settings.pageWidthMode]);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  // 记住最后一次切换的视图模式，作为之后新建 / 打开文档的默认视图
  const rememberDefaultViewMode = useCallback((mode: ViewMode) => {
    setSettings((prev) => {
      if (prev.defaultViewMode === mode) return prev;
      const next = { ...prev, defaultViewMode: mode };
      saveSettings(next);
      return next;
    });
  }, []);

  // 单窗口模式需要 Rust 在第二实例启动时读取，故每次变化都镜像到应用配置目录
  useEffect(() => {
    void setSingleWindowMode(settings.singleWindowMode).catch(() => {
      showToast('单窗口模式设置未能写入本地配置');
    });
  }, [settings.singleWindowMode, showToast]);

  const updateTabById = useCallback((tabId: string, updater: (prev: DocTabState) => DocTabState) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
  }, []);

  const handleEditorChange = useCallback(
    (value: string) => {
      if (!activeTabId) return;
      updateTabById(activeTabId, (prev) =>
        prev.content === value ? prev : { ...prev, content: value },
      );
    },
    [activeTabId, updateTabById],
  );

  const handleEditorCursorLine = useCallback(
    (line: number) => {
      if (!activeTabId) return;
      updateTabById(activeTabId, (prev) =>
        prev.activeLine === line ? prev : { ...prev, activeLine: line },
      );
    },
    [activeTabId, updateTabById],
  );

  const tabIdsKey = tabs.map((t) => t.id).join('|');
  useEffect(() => {
    pruneSourceEditorStates(new Set(tabIdsKey.split('|').filter(Boolean)));
  }, [tabIdsKey]);

  const rememberRecentFile = useCallback((path: string | null | undefined) => {
    if (!path) return;
    setRecentFiles((prev) => {
      const next = [path, ...prev.filter((item) => item.toLowerCase() !== path.toLowerCase())];
      return next.slice(0, MAX_RECENT_FILES);
    });
  }, []);

  const sessionToTabState = useCallback(
    (session: DocumentSession, existingId?: string): DocTabState => {
      rememberRecentFile(session.path);
      return {
        id: existingId ?? createTabId(),
        filePath: session.path,
        fileName: session.fileName,
        dirPath: session.dirPath,
        encoding: session.encoding,
        content: session.content,
        savedContent: session.content,
        html: session.html,
        toc: session.toc,
        stats: session.stats,
        siblings: session.siblings,
        activeLine: 1,
        viewMode: loadSettings().defaultViewMode,
        editorFontSizeOverride: null,
        proseFontSizeOverride: null,
      };
    },
    [rememberRecentFile],
  );

  const setActiveViewMode = useCallback(
    (next: ViewMode) => {
      if (!activeTab) return;
      updateTabById(activeTab.id, (prev) =>
        prev.viewMode === next ? prev : { ...prev, viewMode: next },
      );
      rememberDefaultViewMode(next);
    },
    [activeTab, updateTabById, rememberDefaultViewMode],
  );

  // Ctrl +/- 临时调整当前文档字号（不改设置），Ctrl+0 还原默认字号
  // 阅读模式调整渲染正文，编辑模式调整源码编辑区，分屏按最近聚焦的窗格决定
  const adjustFontSize = useCallback(
    (delta: number | 'reset') => {
      if (!activeTab) return;
      const target: FontTarget =
        viewMode === 'read'
          ? 'prose'
          : viewMode === 'edit'
            ? 'editor'
            : lastFocusPaneRef.current;
      const defaultSize =
        target === 'prose' ? settings.proseFontSize : settings.editorFontSize;
      const currentSize =
        target === 'prose'
          ? (activeTab.proseFontSizeOverride ?? defaultSize)
          : (activeTab.editorFontSizeOverride ?? defaultSize);
      const min = target === 'prose' ? MIN_PROSE_FONT_SIZE : MIN_EDITOR_FONT_SIZE;
      const max = target === 'prose' ? MAX_PROSE_FONT_SIZE : MAX_EDITOR_FONT_SIZE;
      const nextSize =
        delta === 'reset'
          ? defaultSize
          : Math.min(max, Math.max(min, currentSize + delta));
      const override = nextSize === defaultSize ? null : nextSize;
      updateTabById(activeTab.id, (prev) => {
        if (target === 'prose') {
          return prev.proseFontSizeOverride === override
            ? prev
            : { ...prev, proseFontSizeOverride: override };
        }
        return prev.editorFontSizeOverride === override
          ? prev
          : { ...prev, editorFontSizeOverride: override };
      });
      setFontSizeTip({ target, size: nextSize, defaultSize });
      if (fontSizeTipTimerRef.current !== null) {
        window.clearTimeout(fontSizeTipTimerRef.current);
      }
      fontSizeTipTimerRef.current = window.setTimeout(() => {
        fontSizeTipTimerRef.current = null;
        setFontSizeTip(null);
      }, 1600);
    },
    [activeTab, viewMode, settings.proseFontSize, settings.editorFontSize, updateTabById],
  );

  useEffect(() => {
    return () => {
      if (fontSizeTipTimerRef.current !== null) {
        window.clearTimeout(fontSizeTipTimerRef.current);
      }
    };
  }, []);

  // 初始化：读取应用版本、CLI 双击打开的文档或上次打开的文档列表，并渲染初始欢迎页
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      try {
        const info = await getAppInfo();
        if (!cancelled && info?.version) {
          setAppVersion(info.version);
        }
      } catch {
        // ignore
      }

      try {
        const startup = await getStartupDocument();
        if (!cancelled && startup) {
          const newTab = sessionToTabState(startup, 'tab-startup');
          setTabs([newTab]);
          setActiveTabId(newTab.id);
          return;
        }
      } catch {
        // fallback to welcome tab
      }

      const rendered = await renderMarkdown(DEMO_MARKDOWN);
      if (!cancelled) {
        updateTabById('tab-welcome', (prev) => ({
          ...prev,
          html: rendered.html,
          toc: rendered.toc,
          stats: rendered.stats,
        }));
      }
    }
    void bootstrap()
      .catch(() => {
        // 首屏渲染失败时保持欢迎页
      })
      .finally(() => {
        if (cancelled) return;
        bootstrapDoneRef.current = true;
        setBootstrapSettled(true);
        void drainPendingRef.current();
      });
    return () => {
      cancelled = true;
    };
  }, [sessionToTabState, updateTabById]);

  // 首屏内容已提交到 DOM 后再显示主窗口（tauri.conf.json 中配置为隐藏启动）
  useEffect(() => {
    if (!bootstrapSettled || windowRevealedRef.current) return;
    windowRevealedRef.current = true;
    void revealMainWindow().catch(() => {
      // 浏览器预览环境或窗口已显示时忽略
    });
  }, [bootstrapSettled]);

  // 持久化已打开的磁盘文件路径列表
  useEffect(() => {
    try {
      const paths = tabs.map((t) => t.filePath).filter((p): p is string => Boolean(p));
      localStorage.setItem(OPEN_PATHS_STORAGE_KEY, JSON.stringify(paths));
    } catch {
      // ignore
    }
  }, [tabs]);

  // 持久化最近打开列表（关闭页签后仍保留，供应用菜单快速再次打开）
  useEffect(() => {
    try {
      localStorage.setItem(RECENT_FILES_STORAGE_KEY, JSON.stringify(recentFiles));
    } catch {
      // ignore
    }
  }, [recentFiles]);

  // 当当前活跃页签的 content 变化时，防抖调用 Rust 引擎重绘 HTML、TOC 与字数统计
  useEffect(() => {
    if (!activeTab) return;
    let cancelled = false;
    const currentId = activeTab.id;
    const currentContent = activeTab.content;

    const timer = window.setTimeout(async () => {
      try {
        const res = await renderMarkdown(currentContent);
        if (!cancelled) {
          updateTabById(currentId, (prev) => ({
            ...prev,
            html: res.html,
            toc: res.toc,
            stats: res.stats,
          }));
        }
      } catch (err) {
        console.error('renderMarkdown failed:', err);
      }
    }, 35);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab?.id, activeTab?.content, updateTabById]);

  // 自动保存（移植自 MarkText：仅对已有落盘路径且有未保存修改的页签触发）
  useEffect(() => {
    if (!settings.autoSave || !activeTab || !activeTab.filePath) return;
    if (activeTab.content === activeTab.savedContent) return;

    const targetId = activeTab.id;
    const targetPath = activeTab.filePath;
    const targetEncoding = activeTab.encoding;
    const rawContent = activeTab.content;

    const timer = window.setTimeout(async () => {
      try {
        const normalized = normalizeContentForSave(
          rawContent,
          settings.trailingNewline,
          settings.endOfLine,
        );
        const session = await saveMarkdownFile(targetPath, normalized, targetEncoding);
        updateTabById(targetId, (prev) => ({
          ...prev,
          content: session.content,
          savedContent: session.content,
          encoding: session.encoding,
          html: session.html,
          toc: session.toc,
          stats: session.stats,
          siblings: session.siblings,
        }));
        showToast(`已自动保存 ${session.fileName}`);
      } catch {
        // ignore auto-save error
      }
    }, settings.autoSaveDelay);

    return () => window.clearTimeout(timer);
  }, [
    settings.autoSave,
    settings.autoSaveDelay,
    settings.trailingNewline,
    settings.endOfLine,
    activeTab,
    updateTabById,
    showToast,
  ]);

  // 为渲染区代码块挂载头部工具栏（语言角标 + 一键复制按钮）、按设置包裹代码行号，
  // 并将 ```mermaid 代码块异步渲染为图表
  useEffect(() => {
    const container = readerRef.current;
    if (!container) return;
    const mermaidJobs: {
      pre: HTMLPreElement;
      block: HTMLDivElement;
      source: string;
      theme: 'dark' | 'default';
    }[] = [];

    const preNodes = container.querySelectorAll<HTMLPreElement>('pre');
    preNodes.forEach((pre) => {
      const codeEl = pre.querySelector('code');
      const langClass = codeEl?.className ?? '';
      if (codeEl && /(?:^|\s)language-mermaid(?:\s|$)/i.test(langClass)) {
        const source = (codeEl.textContent ?? '').trim();
        if (!source) return;
        const nextSibling = pre.nextElementSibling;
        let block: HTMLDivElement;
        if (
          nextSibling instanceof HTMLDivElement &&
          nextSibling.classList.contains('ml-mermaid-block')
        ) {
          block = nextSibling;
        } else {
          block = document.createElement('div');
          block.className = 'ml-mermaid-block';
          pre.insertAdjacentElement('afterend', block);
        }
        const theme: 'dark' | 'default' = isDarkTheme ? 'dark' : 'default';
        const state = mermaidBlockStates.get(block);
        if (state && state.source === source && state.theme === theme) {
          if (state.status === 'done') pre.hidden = true;
          else if (state.status === 'error') pre.hidden = false;
          return;
        }
        mermaidBlockStates.set(block, { source, theme, status: 'loading' });
        block.classList.remove('is-error');
        block.innerHTML = '<div class="ml-mermaid-loading">Mermaid 渲染中…</div>';
        pre.hidden = true;
        mermaidJobs.push({ pre, block, source, theme });
        return;
      }
      if (!pre.querySelector('.ml-code-header')) {
        const match = langClass.match(/language-([\w+-]+)/);
        const lang = match ? match[1].toUpperCase() : 'TEXT';

        // 为代码块构建逐行容器，以便支持行号显示与折行控制
        if (codeEl && !codeEl.hasAttribute('data-lines-enhanced')) {
          const rawText = codeEl.textContent ?? '';
          const trimmed = rawText.replace(/\n$/, '');
          const lines = trimmed.split('\n');
          codeEl.setAttribute('data-raw-code', trimmed);
          codeEl.setAttribute('data-lines-enhanced', 'true');
          codeEl.innerHTML = lines
            .map((lineText, idx) => {
              const escaped = lineText
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');
              return `<span class="ml-code-line" data-ln="${idx + 1}">${escaped || ' '}</span>`;
            })
            .join('\n');
        }

        const header = document.createElement('div');
        header.className = 'ml-code-header';

        const langBadge = document.createElement('span');
        langBadge.className = 'ml-code-lang';
        langBadge.textContent = lang;

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'ml-code-copy';
        copyBtn.textContent = '复制代码';
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const text = codeEl?.getAttribute('data-raw-code') ?? codeEl?.textContent ?? '';
          void navigator.clipboard.writeText(text).then(() => {
            copyBtn.textContent = '✓ 已复制';
            window.setTimeout(() => {
              copyBtn.textContent = '复制代码';
            }, 1500);
          });
        });

        header.appendChild(langBadge);
        header.appendChild(copyBtn);
        pre.insertBefore(header, pre.firstChild);
      }
    });

    // 为所有带 data-sourcepos 的元素标注起始行号（供 CSS 悬停提示与专注模式高亮）
    const posElements = container.querySelectorAll<HTMLElement>('[data-sourcepos]');
    posElements.forEach((el) => {
      const raw = el.getAttribute('data-sourcepos') ?? '';
      const startLine = parseInt(raw.split(':')[0] ?? '0', 10);
      if (startLine > 0) {
        el.setAttribute('data-line-number', String(startLine));
      }
      if (settings.focusMode && activeTab) {
        const parts = raw.split('-');
        const endLine = parseInt((parts[1] ?? parts[0] ?? '0').split(':')[0] ?? '0', 10);
        const isFocused = activeTab.activeLine >= startLine && activeTab.activeLine <= Math.max(startLine, endLine);
        el.classList.toggle('is-focus-block', isFocused);
      } else {
        el.classList.remove('is-focus-block');
      }
    });

    if (mermaidJobs.length > 0) {
      void (async () => {
        try {
          const mermaid = (await import('mermaid')).default;
          for (const job of mermaidJobs) {
            if (!job.block.isConnected) continue;
            const current = mermaidBlockStates.get(job.block);
            if (!current || current.source !== job.source || current.theme !== job.theme) continue;
            let id = '';
            try {
              mermaid.initialize({
                startOnLoad: false,
                securityLevel: 'strict',
                htmlLabels: false,
                theme: job.theme === 'dark' ? 'dark' : 'default',
              });
              id = `ml-mermaid-${++mermaidRenderSeq}`;
              const { svg } = await mermaid.render(id, job.source);
              if (!job.block.isConnected) continue;
              const latest = mermaidBlockStates.get(job.block);
              if (!latest || latest.source !== job.source || latest.theme !== job.theme) continue;
              job.block.innerHTML = DOMPurify.sanitize(svg, {
                USE_PROFILES: { svg: true, svgFilters: true },
              });
              mermaidBlockStates.set(job.block, { ...latest, status: 'done' });
              const lineNumber = job.pre.getAttribute('data-line-number');
              if (lineNumber) job.block.setAttribute('data-line-number', lineNumber);
              job.pre.hidden = true;
            } catch (err) {
              document.getElementById(id)?.remove();
              if (!job.block.isConnected) continue;
              const latest = mermaidBlockStates.get(job.block);
              if (!latest || latest.source !== job.source || latest.theme !== job.theme) continue;
              mermaidBlockStates.set(job.block, { ...latest, status: 'error' });
              job.block.classList.add('is-error');
              job.block.textContent = `Mermaid 图表渲染失败：${err instanceof Error ? err.message : String(err)}`;
              job.pre.hidden = false;
            }
          }
        } catch (err) {
          for (const job of mermaidJobs) {
            if (!job.block.isConnected) continue;
            const latest = mermaidBlockStates.get(job.block);
            if (!latest || latest.source !== job.source) continue;
            mermaidBlockStates.set(job.block, { ...latest, status: 'error' });
            job.block.classList.add('is-error');
            job.block.textContent = `Mermaid 加载失败：${err instanceof Error ? err.message : String(err)}`;
            job.pre.hidden = false;
          }
        }
      })();
    }
  }, [activeTab?.html, activeTab?.activeLine, settings.focusMode, viewMode, isDarkTheme]);

  // 页内搜索高亮
  useEffect(() => {
    const container = readerRef.current;
    if (!container) return;
    const blocks = container.querySelectorAll<HTMLElement>('p, li, h1, h2, h3, h4, h5, h6, td, th, blockquote');
    const q = searchQuery.trim().toLowerCase();
    let firstMatch: HTMLElement | null = null;
    blocks.forEach((el) => {
      if (q && (el.textContent ?? '').toLowerCase().includes(q)) {
        el.classList.add('ml-search-hit');
        if (!firstMatch) firstMatch = el;
      } else {
        el.classList.remove('ml-search-hit');
      }
    });
    if (firstMatch) {
      (firstMatch as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [searchQuery, activeTab?.html]);

  // 大纲选中项始终滚入右侧大纲可视区，阅读区滚动时大纲自动跟随
  useEffect(() => {
    const nav = tocRef.current;
    if (!nav) return;
    const activeItem = nav.querySelector<HTMLElement>('.ml-toc-item.is-active');
    if (!activeItem) return;
    const navRect = nav.getBoundingClientRect();
    const itemRect = activeItem.getBoundingClientRect();
    if (itemRect.top < navRect.top) {
      nav.scrollTop -= navRect.top - itemRect.top + 8;
    } else if (itemRect.bottom > navRect.bottom) {
      nav.scrollTop += itemRect.bottom - navRect.bottom + 8;
    }
  }, [activeTab?.activeLine, activeTab?.id, rightOpen]);

  // 关闭外部下拉菜单
  useEffect(() => {
    if (!copyMenuOpen && !tablePickerOpen && !alertMenuOpen) return;
    const closeAll = () => {
      setCopyMenuOpen(false);
      setTablePickerOpen(false);
      setAlertMenuOpen(false);
    };
    window.addEventListener('mousedown', closeAll);
    return () => window.removeEventListener('mousedown', closeAll);
  }, [copyMenuOpen, tablePickerOpen, alertMenuOpen]);

  // ============================================================================
  // 多页签与文件操作
  // ============================================================================
  const handleNewTab = useCallback(
    async (afterTabId?: string) => {
      const untitledNum = tabs.filter((t) => !t.filePath).length + 1;
      const initialMd = `# 未命名文档 ${untitledNum}\n\n在此开始编写 Markdown…\n`;
      const rendered = await renderMarkdown(initialMd);
      const newTab: DocTabState = {
        id: createTabId(),
        filePath: null,
        fileName: `未命名-${untitledNum}.md`,
        dirPath: activeTab?.dirPath ?? '',
        encoding: 'UTF-8',
        content: initialMd,
        savedContent: initialMd,
        html: rendered.html,
        toc: rendered.toc,
        stats: rendered.stats,
        siblings: activeTab?.siblings ?? [],
        activeLine: 3,
        viewMode: settings.defaultViewMode,
        editorFontSizeOverride: null,
        proseFontSizeOverride: null,
      };
      setTabs((prev) => {
        if (!afterTabId) return [...prev, newTab];
        const idx = prev.findIndex((t) => t.id === afterTabId);
        if (idx === -1) return [...prev, newTab];
        const next = [...prev];
        next.splice(idx + 1, 0, newTab);
        return next;
      });
      setActiveTabId(newTab.id);
    },
    [tabs, activeTab, settings.defaultViewMode],
  );

  const openPathInTab = useCallback(
    async (path: string): Promise<string | null> => {
      const existing = tabs.find((t) => t.filePath && t.filePath.toLowerCase() === path.toLowerCase());
      if (existing) {
        setActiveTabId(existing.id);
        return existing.id;
      }
      try {
        const session = await openMarkdownFile(path);
        const newTab = sessionToTabState(session);
        setTabs((prev) => {
          if (prev.length === 1 && isEmptyTabContent(prev[0])) {
            return [newTab];
          }
          return [...prev, newTab];
        });
        setActiveTabId(newTab.id);
        showToast(`已打开 ${session.fileName} (${session.encoding})`);
        return newTab.id;
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [tabs, sessionToTabState, showToast],
  );

  useEffect(() => {
    openPathInTabRef.current = openPathInTab;
  }, [openPathInTab]);

  // 排空第二个实例转发的文档路径；首屏启动完成前先留在 Rust 队列里，避免被欢迎页覆盖
  const drainPendingOpenDocuments = useCallback(async () => {
    if (!bootstrapDoneRef.current) return;
    let paths: string[] = [];
    try {
      paths = await takePendingOpenDocuments();
    } catch {
      return;
    }
    for (const path of paths) {
      await openPathInTabRef.current(path);
    }
  }, []);

  useEffect(() => {
    drainPendingRef.current = drainPendingOpenDocuments;
  }, [drainPendingOpenDocuments]);

  // 订阅第二实例转发事件：事件只负责唤醒，实际路径从 Rust 队列取出
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onOpenDocumentsRequested(() => {
      void drainPendingRef.current();
    })
      .then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
        // 补齐「事件已发出但监听尚未注册」的窗口期
        void drainPendingRef.current();
      })
      .catch(() => {
        // 订阅失败不影响手动打开文档
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handlePickFile = useCallback(async () => {
    try {
      const session = await pickMarkdownFile();
      if (!session) return;
      const existing = tabs.find(
        (t) => t.filePath && t.filePath.toLowerCase() === session.path.toLowerCase(),
      );
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }
      const newTab = sessionToTabState(session);
      setTabs((prev) => {
        if (prev.length === 1 && isEmptyTabContent(prev[0])) {
          return [newTab];
        }
        return [...prev, newTab];
      });
      setActiveTabId(newTab.id);
      showToast(`已打开 ${session.fileName} (${session.encoding})`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [tabs, sessionToTabState, showToast]);

  const handleSave = useCallback(async () => {
    if (!activeTab) return;
    try {
      const normalized = normalizeContentForSave(
        activeTab.content,
        settings.trailingNewline,
        settings.endOfLine,
      );
      if (activeTab.filePath) {
        const session = await saveMarkdownFile(activeTab.filePath, normalized, activeTab.encoding);
        updateTabById(activeTab.id, (prev) => ({
          ...prev,
          content: session.content,
          savedContent: session.content,
          encoding: session.encoding,
          html: session.html,
          toc: session.toc,
          stats: session.stats,
          siblings: session.siblings,
        }));
        showToast(`已保存 ${session.fileName} (${session.encoding})`);
      } else {
        const session = await saveMarkdownDialog(activeTab.fileName, normalized);
        if (session) {
          updateTabById(activeTab.id, (prev) => ({
            ...sessionToTabState(session, activeTab.id),
            viewMode: prev.viewMode,
            editorFontSizeOverride: prev.editorFontSizeOverride,
            proseFontSizeOverride: prev.proseFontSizeOverride,
          }));
          showToast(`已另存为 ${session.fileName}`);
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [activeTab, settings.trailingNewline, settings.endOfLine, updateTabById, sessionToTabState, showToast]);

  const handleSaveAs = useCallback(async () => {
    if (!activeTab) return;
    try {
      const normalized = normalizeContentForSave(
        activeTab.content,
        settings.trailingNewline,
        settings.endOfLine,
      );
      const session = await saveMarkdownDialog(activeTab.fileName, normalized);
      if (session) {
        updateTabById(activeTab.id, (prev) => ({
          ...sessionToTabState(session, activeTab.id),
          viewMode: prev.viewMode,
          editorFontSizeOverride: prev.editorFontSizeOverride,
          proseFontSizeOverride: prev.proseFontSizeOverride,
        }));
        showToast(`已另存为 ${session.fileName}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  }, [activeTab, settings.trailingNewline, settings.endOfLine, updateTabById, sessionToTabState, showToast]);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const target = tabs.find((t) => t.id === tabId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        const ok = window.confirm(`文档「${target.fileName}」有未保存的修改，确定关闭该页签吗？`);
        if (!ok) return;
      }
      const idx = tabs.findIndex((t) => t.id === tabId);
      const nextTabs = tabs.filter((t) => t.id !== tabId);
      setTabs(nextTabs);
      if (activeTabId === tabId) {
        const nextActive = nextTabs[Math.min(idx, nextTabs.length - 1)];
        setActiveTabId(nextActive?.id ?? '');
      }
    },
    [tabs, activeTabId],
  );

  const handleCloseOtherTabs = useCallback(
    (keepId: string) => {
      const keep = tabs.find((t) => t.id === keepId);
      if (!keep) return;
      setTabs([keep]);
      setActiveTabId(keep.id);
    },
    [tabs],
  );

  const handleCloseTabsToRight = useCallback(
    (tabId: string) => {
      const idx = tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      const nextTabs = tabs.slice(0, idx + 1);
      setTabs(nextTabs);
      if (!nextTabs.some((t) => t.id === activeTabId)) {
        setActiveTabId(tabId);
      }
    },
    [tabs, activeTabId],
  );

  const handleReorderTabs = useCallback((fromIndex: number, toIndex: number) => {
    setTabs((prev) => {
      if (fromIndex < 0 || fromIndex >= prev.length || toIndex < 0 || toIndex >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  // ============================================================================
  // 多格式剪贴板复制（移植自 MarkText：富文本 / HTML / Markdown）
  // ============================================================================
  const handleCopyRichText = useCallback(async () => {
    if (!activeTab) return;
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const htmlBlob = new Blob([activeTab.html], { type: 'text/html' });
        const textBlob = new Blob([activeTab.content], { type: 'text/plain' });
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': htmlBlob,
            'text/plain': textBlob,
          }),
        ]);
        showToast('已复制为富文本（可直接粘贴至 Word / 飞书 / Notion）');
      } else {
        await navigator.clipboard.writeText(activeTab.html);
        showToast('已复制渲染 HTML');
      }
    } catch {
      await navigator.clipboard.writeText(activeTab.content);
      showToast('已复制文档内容');
    }
  }, [activeTab, showToast]);

  const handleCopyHtml = useCallback(async () => {
    if (!activeTab) return;
    await navigator.clipboard.writeText(activeTab.html);
    showToast('已复制 HTML 源码到剪贴板');
  }, [activeTab, showToast]);

  const handleCopyMarkdown = useCallback(async () => {
    if (!activeTab) return;
    await navigator.clipboard.writeText(activeTab.content);
    showToast('已复制 Markdown 源码到剪贴板');
  }, [activeTab, showToast]);

  // ============================================================================
  // 编辑器定位、打字机滚动、行号水槽与自动配对
  // ============================================================================
  const jumpEditorToLine = useCallback(
    (lineNumber: number) => {
      if (!activeTab) return;
      const targetMode: ViewMode = viewMode === 'read' ? 'split' : viewMode;
      setActiveViewMode(targetMode);
      updateTabById(activeTab.id, (prev) => ({ ...prev, activeLine: lineNumber }));

      const tryJump = (attempt: number) => {
        const editor = editorRef.current;
        if (editor) {
          editor.jumpToLine(lineNumber);
          return;
        }
        if (attempt < 10) {
          window.setTimeout(() => tryJump(attempt + 1), 30);
        }
      };
      window.requestAnimationFrame(() => tryJump(0));
    },
    [activeTab, viewMode, setActiveViewMode, updateTabById],
  );
  // 阅读模式下定位行：滚动到对应源码行所在的内容块，不切换视图模式
  const scrollReadingToLine = useCallback(
    (line: number) => {
      if (!activeTab) return;
      updateTabById(activeTab.id, (prev) =>
        prev.activeLine === line ? prev : { ...prev, activeLine: line },
      );
      const container = readerRef.current;
      if (!container) return;
      const blocks = Array.from(
        container.querySelectorAll<HTMLElement>('.ml-prose > [data-line-number]'),
      );
      if (blocks.length === 0) {
        container.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      let target = blocks[0];
      for (const block of blocks) {
        const blockLine = parseInt(block.getAttribute('data-line-number') ?? '0', 10);
        if (!Number.isFinite(blockLine)) continue;
        if (blockLine <= line) target = block;
        else break;
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [activeTab, updateTabById],
  );

  // 根据当前视图定位行：阅读态保持阅读并滚动，编辑 / 分屏态定位编辑器光标
  const revealLineInActiveView = useCallback(
    (line: number) => {
      if (viewMode === 'read') {
        scrollReadingToLine(line);
        return;
      }
      jumpEditorToLine(line);
    },
    [viewMode, scrollReadingToLine, jumpEditorToLine],
  );
  const revealLineInActiveViewRef = useRef(revealLineInActiveView);
  revealLineInActiveViewRef.current = revealLineInActiveView;

  // Ctrl+G 定位行输入框
  const openGotoLine = useCallback(() => {
    setGotoLineValue(String(activeTab?.activeLine ?? 1));
    setGotoLineOpen(true);
  }, [activeTab?.activeLine]);

  const submitGotoLine = useCallback(() => {
    if (!activeTab) return;
    const totalLines = Math.max(1, activeTab.content.split('\n').length);
    const raw = gotoLineValue.trim();
    if (!/^\d+$/.test(raw)) {
      showToast('请输入有效的行号');
      return;
    }
    const line = parseInt(raw, 10);
    if (line < 1 || line > totalLines) {
      showToast(`行号需在 1 - ${totalLines} 之间`);
      return;
    }
    setGotoLineOpen(false);
    revealLineInActiveView(line);
  }, [activeTab, gotoLineValue, revealLineInActiveView, showToast]);

  const openGlobalSearch = useCallback(() => {
    setGlobalSearchQuery('');
    setGlobalSearchOpen(true);
  }, []);

  // 打开定位行 / 全局搜索弹窗时自动聚焦输入框
  useEffect(() => {
    if (gotoLineOpen) {
      const input = gotoLineInputRef.current;
      if (input) {
        input.focus();
        input.select();
      }
    }
  }, [gotoLineOpen]);

  useEffect(() => {
    if (globalSearchOpen) {
      const input = globalSearchInputRef.current;
      if (input) input.focus();
    }
  }, [globalSearchOpen]);

  // Ctrl+P 打开时读取当前文档同级目录的 .md 内容（带缓存），避免每次输入都读盘
  useEffect(() => {
    if (!globalSearchOpen) return;
    const currentTab = activeTab;
    if (!currentTab) {
      setSiblingSearchDocs([]);
      setSiblingSearchLoading(false);
      return;
    }
    const siblings = currentTab.siblings ?? [];
    const openPaths = new Set(
      tabs
        .map((tab) => tab.filePath?.toLowerCase())
        .filter((value): value is string => Boolean(value)),
    );
    const cache = siblingContentCacheRef.current;
    const collectCached = () =>
      siblings
        .map((item) => cache.get(item.path.toLowerCase()))
        .filter((item): item is { path: string; fileName: string; content: string } => Boolean(item));

    const missing = siblings.filter(
      (item) => !openPaths.has(item.path.toLowerCase()) && !cache.has(item.path.toLowerCase()),
    );
    setSiblingSearchDocs(collectCached());
    if (missing.length === 0) {
      setSiblingSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSiblingSearchLoading(true);
    void (async () => {
      await Promise.all(
        missing.map(async (item) => {
          try {
            const session = await openMarkdownFile(item.path);
            cache.set(item.path.toLowerCase(), {
              path: item.path,
              fileName: item.name,
              content: session.content,
            });
          } catch {
            // 无法读取的同级文件忽略
          }
        }),
      );
      if (cancelled) return;
      setSiblingSearchDocs(collectCached());
      setSiblingSearchLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [globalSearchOpen, activeTab?.id, activeTab?.siblings, tabs]);

  const searchSourceDocs = useMemo<SearchSourceDocument[]>(() => {
    if (!globalSearchOpen) return [];
    const docs: SearchSourceDocument[] = [];
    const seen = new Set<string>();
    for (const tab of tabs) {
      const key = (tab.filePath ?? `tab:${tab.id}`).toLowerCase();
      seen.add(key);
      docs.push({
        id: `tab:${tab.id}`,
        tabId: tab.id,
        filePath: tab.filePath,
        fileName: tab.fileName,
        content: tab.content,
        source: 'open',
      });
    }
    const siblingPaths = new Set(
      (activeTab?.siblings ?? []).map((item) => item.path.toLowerCase()),
    );
    for (const item of siblingSearchDocs) {
      const key = item.path.toLowerCase();
      if (seen.has(key) || !siblingPaths.has(key)) continue;
      seen.add(key);
      docs.push({
        id: `sibling:${item.path}`,
        filePath: item.path,
        fileName: item.fileName,
        content: item.content,
        source: 'sibling',
      });
    }
    return docs;
  }, [globalSearchOpen, tabs, activeTab?.siblings, siblingSearchDocs]);

  const globalSearchTerms = useMemo(
    () => extractSearchTerms(globalSearchQuery),
    [globalSearchQuery],
  );

  const globalSearchResults = useMemo<SearchDocumentHit[]>(
    () => searchDocuments(globalSearchQuery, searchSourceDocs),
    [globalSearchQuery, searchSourceDocs],
  );

  const revealSearchHit = useCallback(
    async (hit: SearchDocumentHit, line: number) => {
      setGlobalSearchOpen(false);
      const doc = hit.document;
      const targetTabId = doc.tabId ?? null;
      if (targetTabId) {
        if (activeTabId === targetTabId) {
          revealLineInActiveViewRef.current(line);
        } else {
          pendingRevealRef.current = { tabId: targetTabId, line };
          setActiveTabId(targetTabId);
        }
        return;
      }
      if (!doc.filePath) return;
      const existing = tabs.find(
        (tab) => tab.filePath && tab.filePath.toLowerCase() === doc.filePath!.toLowerCase(),
      );
      if (existing) {
        if (activeTabId === existing.id) {
          revealLineInActiveViewRef.current(line);
        } else {
          pendingRevealRef.current = { tabId: existing.id, line };
          setActiveTabId(existing.id);
        }
        return;
      }
      const openedTabId = await openPathInTab(doc.filePath);
      if (!openedTabId) return;
      pendingRevealRef.current = { tabId: openedTabId, line };
      window.setTimeout(() => {
        const pending = pendingRevealRef.current;
        if (pending && pending.tabId === openedTabId) {
          pendingRevealRef.current = null;
          revealLineInActiveViewRef.current(pending.line);
        }
      }, 160);
    },
    [activeTabId, openPathInTab, tabs],
  );

  // 切换 / 新打开页签后执行待定位行跳转
  useEffect(() => {
    const pending = pendingRevealRef.current;
    if (!pending || !activeTab || activeTab.id !== pending.tabId) return;
    pendingRevealRef.current = null;
    const timer = window.setTimeout(() => {
      revealLineInActiveViewRef.current(pending.line);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeTab?.id]);

  // 阅读区滚动：按视口顶部命中的最近标题同步大纲选中；滚动帧节流避免高频 setState
  const handleReaderScroll = useCallback(() => {
    if (readerScrollFrameRef.current !== null) return;
    readerScrollFrameRef.current = window.requestAnimationFrame(() => {
      readerScrollFrameRef.current = null;
      const container = readerRef.current;
      if (!container || !activeTab || activeTab.toc.length === 0) return;
      const threshold = container.getBoundingClientRect().top + 32;
      let currentLine = container.scrollTop <= 2 ? activeTab.toc[0].line : 0;
      for (const item of activeTab.toc) {
        const heading = document.getElementById(item.id);
        if (!heading || !container.contains(heading)) continue;
        if (heading.getBoundingClientRect().top > threshold) break;
        currentLine = item.line;
      }
      if (currentLine > 0 && currentLine !== activeTab.activeLine) {
        updateTabById(activeTab.id, (prev) => ({ ...prev, activeLine: currentLine }));
      }
    });
  }, [activeTab, updateTabById]);

  useEffect(() => {
    return () => {
      if (readerScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(readerScrollFrameRef.current);
      }
    };
  }, []);

  // 阅读区点击与双击事件代理：复选框原位切换 + 标题锚点复制 + 图片灯箱 + 双击段落跳源码行
  const handleReaderClick = useCallback(
    async (e: React.MouseEvent<HTMLElement>) => {
      if (!activeTab) return;
      const target = e.target as HTMLElement;

      // 1. 标题右侧 # 锚点复制按钮
      const anchorBtn = target.closest<HTMLElement>('.ml-heading-anchor');
      if (anchorBtn) {
        e.preventDefault();
        e.stopPropagation();
        const slug = anchorBtn.getAttribute('data-anchor') ?? '';
        if (slug) {
          await navigator.clipboard.writeText(slug);
          showToast(`已复制标题锚点 ${slug}`);
        }
        return;
      }

      // 2. 点击图片打开内置缩放灯箱（移植自 MarkText SimpleImageViewer）
      if (target instanceof HTMLImageElement) {
        e.preventDefault();
        setLightbox({
          src: target.src,
          alt: target.alt || '图片预览',
          scale: 1,
        });
        return;
      }

      // 3. 文档内链接：页内锚点保持默认滚动，外部链接交给系统浏览器，本地文档在新页签打开
      const link = target.closest<HTMLAnchorElement>('a[href]');
      if (link) {
        const href = link.getAttribute('href') ?? '';
        if (!href || href.startsWith('#')) return;
        e.preventDefault();
        if (isExternalLink(href)) {
          try {
            await openExternalUrl(href);
            showToast('已在系统浏览器中打开链接');
          } catch (err) {
            showToast(err instanceof Error ? err.message : String(err));
          }
          return;
        }
        const localPath = resolveLocalDocumentPath(activeTab.dirPath, href);
        if (!localPath) {
          showToast('无法解析该文档链接');
          return;
        }
        await openPathInTab(localPath);
        return;
      }

      // 4. 阅读态直接点击任务列表复选框
      if (target instanceof HTMLInputElement && target.classList.contains('ml-task-checkbox')) {
        const li = target.closest('[data-sourcepos]');
        if (!li) return;
        const sourcepos = li.getAttribute('data-sourcepos') ?? '';
        const lineStr = sourcepos.split(':')[0];
        const lineNumber = parseInt(lineStr, 10);
        if (!Number.isFinite(lineNumber) || lineNumber <= 0) return;

        try {
          const canAutoWrite = activeTab.filePath && activeTab.content === activeTab.savedContent;
          const res = await toggleMarkdownTask(
            activeTab.content,
            lineNumber,
            canAutoWrite ? activeTab.filePath : null,
            canAutoWrite ? activeTab.encoding : null,
          );
          updateTabById(activeTab.id, (prev) => ({
            ...prev,
            content: res.content,
            savedContent: res.saved ? res.content : prev.savedContent,
            html: res.rendered.html,
            toc: res.rendered.toc,
            stats: res.rendered.stats,
          }));
          showToast(
            res.saved ? `已更新第 ${lineNumber} 行任务并写回磁盘` : `已切换第 ${lineNumber} 行任务状态`,
          );
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [activeTab, updateTabById, showToast, openPathInTab],
  );

  const handleReaderDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLButtonElement ||
        target instanceof HTMLImageElement ||
        target.closest('.ml-code-header')
      ) {
        return;
      }
      const block = target.closest('[data-sourcepos]');
      if (!block) return;
      const sourcepos = block.getAttribute('data-sourcepos') ?? '';
      const lineNumber = parseInt(sourcepos.split(':')[0] ?? '1', 10);
      if (Number.isFinite(lineNumber) && lineNumber > 0) {
        jumpEditorToLine(lineNumber);
        showToast(`已定位到第 ${lineNumber} 行源码`);
      }
    },
    [jumpEditorToLine, showToast],
  );

  // 编辑器快捷插入与包裹（由 SourceEditor 在选区上执行）
  const insertAroundSelection = useCallback(
    (prefix: string, suffix = '', placeholder = '文本') => {
      editorRef.current?.insertAroundSelection(prefix, suffix, placeholder);
    },
    [],
  );

  const insertGridTable = useCallback(
    (rows: number, cols: number) => {
      const headerCells = Array.from({ length: cols }, (_, i) => `列 ${i + 1}`).join(' | ');
      const sepCells = Array.from({ length: cols }, () => ':---').join(' | ');
      const bodyRows = Array.from({ length: Math.max(1, rows - 1) }, () =>
        `| ${Array.from({ length: cols }, () => '内容').join(' | ')} |`,
      ).join('\n');
      const tableMd = `\n| ${headerCells} |\n| ${sepCells} |\n${bodyRows}\n`;
      insertAroundSelection(tableMd, '', '');
      setTablePickerOpen(false);
    },
    [insertAroundSelection],
  );

  // 全局快捷键监听
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 让 CodeMirror 等聚焦控件先处理自己的快捷键（如编辑器内查找 / 撤销 / 加粗）
      if (e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 's') {
        e.preventDefault();
        if (e.shiftKey) {
          void handleSaveAs();
        } else {
          void handleSave();
        }
      } else if (mod && key === 'o') {
        e.preventDefault();
        void handlePickFile();
      } else if (mod && (key === 'n' || key === 't')) {
        e.preventDefault();
        void handleNewTab();
      } else if (mod && key === 'w') {
        e.preventDefault();
        if (activeTab) handleCloseTab(activeTab.id);
      } else if (mod && (key === '=' || key === '+' || e.code === 'NumpadAdd')) {
        e.preventDefault();
        adjustFontSize(1);
      } else if (mod && (key === '-' || key === '_' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        adjustFontSize(-1);
      } else if (mod && (key === '0' || e.code === 'Numpad0')) {
        e.preventDefault();
        adjustFontSize('reset');
      } else if (mod && key === 'g') {
        e.preventDefault();
        openGotoLine();
      } else if (mod && key === 'p') {
        e.preventDefault();
        openGlobalSearch();
      } else if (mod && key === 'e') {
        e.preventDefault();
        const nextMode: ViewMode =
          viewMode === 'read' ? 'split' : viewMode === 'split' ? 'edit' : 'read';
        setActiveViewMode(nextMode);
      } else if (mod && key === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        window.requestAnimationFrame(() => searchInputRef.current?.focus());
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (mod && e.key === 'Tab') {
        e.preventDefault();
        if (tabs.length > 1) {
          const idx = tabs.findIndex((t) => t.id === activeTabId);
          const nextIdx = e.shiftKey
            ? (idx - 1 + tabs.length) % tabs.length
            : (idx + 1) % tabs.length;
          setActiveTabId(tabs[nextIdx].id);
        }
      } else if (e.key === 'Escape') {
        if (lightbox) {
          setLightbox(null);
        } else if (searchOpen) {
          setSearchOpen(false);
          setSearchQuery('');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleSave,
    handleSaveAs,
    handlePickFile,
    handleNewTab,
    handleCloseTab,
    activeTab,
    tabs,
    activeTabId,
    lightbox,
    searchOpen,
    viewMode,
    setActiveViewMode,
    adjustFontSize,
    openGotoLine,
    openGlobalSearch,
  ]);

  const filteredSiblings = useMemo(() => {
    const list = activeTab?.siblings ?? [];
    const q = fileFilter.trim().toLowerCase();
    if (!q) return list;
    return list.filter((f) => f.name.toLowerCase().includes(q));
  }, [activeTab?.siblings, fileFilter]);

  const fileTreeCards = useMemo(
    () =>
      settings.multiFileTreeCards
        ? buildFileTreeCards(tabs, settings.showDirectoryTree)
        : [],
    [settings.multiFileTreeCards, settings.showDirectoryTree, tabs],
  );
  const tabColorByTabId = useMemo(() => buildTabColorMap(fileTreeCards), [fileTreeCards]);
  const activeDocDir = activeTab
    ? activeTab.filePath
      ? directoryOfFile(activeTab.filePath)
      : activeTab.dirPath
    : '';

  const renderFlatFiles = (items: SiblingFile[], emptyHint: string) => {
    if (items.length === 0) {
      return <div className="ml-empty-hint">{emptyHint}</div>;
    }
    return items.map((item) => {
      const isCurrent =
        Boolean(activeTab?.filePath) &&
        item.path.toLowerCase() === (activeTab?.filePath ?? '').toLowerCase();
      return (
        <button
          key={item.path}
          type="button"
          className={`ml-file-item ${isCurrent ? 'is-active' : ''}`}
          onClick={() => void openPathInTab(item.path)}
          title={item.path}
        >
          <Icon name="file" size={13} />
          <span className="ml-file-name">{item.name}</span>
        </button>
      );
    });
  };

  const cardSiblings = (card: FileTreeCard): SiblingFile[] => {
    const merged = new Map<string, SiblingFile>();
    for (const tabId of card.tabIds) {
      const tab = tabs.find((item) => item.id === tabId);
      for (const sibling of tab?.siblings ?? []) {
        const key = sibling.path.toLowerCase();
        if (!merged.has(key)) merged.set(key, sibling);
      }
    }
    const q = fileFilter.trim().toLowerCase();
    return [...merged.values()]
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
      .filter((item) => !q || item.name.toLowerCase().includes(q));
  };

  const tabSummaries: DocTabSummary[] = useMemo(
    () =>
      tabs.map((t) => {
        const color = settings.multiFileTreeCards ? tabColorByTabId.get(t.id) : undefined;
        return {
          id: t.id,
          fileName: t.fileName,
          filePath: t.filePath,
          dirty: t.content !== t.savedContent,
          encoding: t.encoding,
          ...(color ? { color } : {}),
        };
      }),
    [tabs, settings.multiFileTreeCards, tabColorByTabId],
  );

  const handleSidebarResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    sidebarResizeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: sidebarWidth,
      width: sidebarWidth,
    };
  };

  const handleSidebarResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = sidebarResizeRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const zoom = settings.uiZoom / 100;
    const next = Math.min(
      560,
      Math.max(160, Math.round(state.startWidth + (e.clientX - state.startX) / zoom)),
    );
    state.width = next;
    setSidebarWidth(next);
  };

  const finishSidebarResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = sidebarResizeRef.current;
    if (!state) return;
    sidebarResizeRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(state.pointerId);
    } catch {
      // ignore release errors
    }
    updateSettings({ ...settings, leftSidebarWidth: state.width });
  };

  // 平铺卡片模式下实时聚焦当前文档（目录树模式由 SidebarDirectoryTree 自行展开并滚动）
  useEffect(() => {
    if (!leftOpen || !settings.focusActiveInTree) return;
    if (!settings.multiFileTreeCards || settings.showDirectoryTree) return;
    const container = sidebarRef.current;
    if (!container) return;
    const timer = window.setTimeout(() => {
      const row = container.querySelector<HTMLElement>('.ml-file-item.is-active');
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [
    leftOpen,
    settings.focusActiveInTree,
    settings.multiFileTreeCards,
    settings.showDirectoryTree,
    activeTab?.id,
    activeTab?.filePath,
  ]);

  const resetSidebarWidth = () => {
    setSidebarWidth(240);
    updateSettings({ ...settings, leftSidebarWidth: 240 });
  };

  const cycleStatsUnit = () => {
    const order: StatsUnit[] = ['words', 'chars', 'charsWithSpaces', 'paragraphs'];
    const idx = order.indexOf(settings.statsUnit);
    const nextUnit = order[(idx + 1) % order.length];
    updateSettings({ ...settings, statsUnit: nextUnit });
  };

  const cyclePageWidth = () => {
    const modes: PageWidthMode[] = ['compact', 'comfortable', 'wide', 'xwide', 'full'];
    const idx = modes.indexOf(settings.pageWidthMode);
    const nextMode = modes[(idx + 1) % modes.length];
    updateSettings({ ...settings, pageWidthMode: nextMode });
    showToast(`版心宽度：${PAGE_WIDTH_MAP[nextMode].label}`);
  };

  const toggleReaderFill = () => {
    const nextMode =
      settings.pageWidthMode === 'full' ? lastPageWidthRef.current : 'full';
    updateSettings({ ...settings, pageWidthMode: nextMode });
    showToast(
      nextMode === 'full'
        ? '阅读区已铺满编辑区'
        : `版心宽度：${PAGE_WIDTH_MAP[nextMode].label}`,
    );
  };

  const stats = activeTab?.stats ?? EMPTY_STATS;
  const statsBadgeText = useMemo(() => {
    switch (settings.statsUnit) {
      case 'words':
        return `${stats.words} 词`;
      case 'chars':
        return `${stats.chars} 字`;
      case 'charsWithSpaces':
        return `${stats.charsWithSpaces} 字符`;
      case 'paragraphs':
        return `${stats.paragraphs} 段落`;
    }
  }, [settings.statsUnit, stats]);

  return (
    <div
      className="ml-workbench"
      style={{
        zoom: settings.uiZoom / 100,
      }}
    >
      {/* 1. 一体化无边框标题栏 + 多页签栏 */}
      <TitleBar
        tabs={tabSummaries}
        activeTabId={activeTab?.id ?? ''}
        appVersion={appVersion}
        recentFiles={recentFiles}
        onSelectTab={setActiveTabId}
        onCloseTab={handleCloseTab}
        onCloseOtherTabs={handleCloseOtherTabs}
        onCloseTabsToRight={handleCloseTabsToRight}
        onReorderTabs={handleReorderTabs}
        onNewTab={(afterId) => void handleNewTab(afterId)}
        onOpenFile={() => void handlePickFile()}
        onOpenRecentPath={(path) => void openPathInTab(path)}
        onSave={() => void handleSave()}
        onSaveAs={() => void handleSaveAs()}
        onCopyRichText={() => void handleCopyRichText()}
        onCopyHtml={() => void handleCopyHtml()}
        onCopyMarkdown={() => void handleCopyMarkdown()}
        onOpenSettings={() => setSettingsOpen(true)}
        onCopyPath={(p) => {
          void navigator.clipboard.writeText(p);
          showToast('已复制文件完整路径');
        }}
        onOpenFileDir={(p) => {
          void openFileDirectory(p).catch((error) => showToast(String(error)));
        }}
      />

      {/* 2. 主工具栏（复刻 git-extensions 分组簇 + SVG 图标风格） */}
      <div className="ml-toolbar">
        {/* 左侧：侧栏开关与文件操作簇 */}
        <div className="ml-toolbar-group">
          <button
            type="button"
            className={`ml-tool-btn ${leftOpen ? 'is-active' : ''}`}
            title="切换同目录文件侧栏"
            onClick={() => setLeftOpen((v) => !v)}
          >
            <Icon name="sidebar-left" size={15} />
          </button>
          <button
            type="button"
            className="ml-tool-btn"
            title="新建草稿页签 (Ctrl+N)"
            onClick={() => void handleNewTab()}
          >
            <Icon name="plus" size={15} />
            <span className="ml-tool-label">新建</span>
          </button>
          <button
            type="button"
            className="ml-tool-btn"
            title="打开本地 Markdown 文件 (Ctrl+O)"
            onClick={() => void handlePickFile()}
          >
            <Icon name="folder" size={15} />
            <span className="ml-tool-label">打开</span>
          </button>
          <button
            type="button"
            className={`ml-tool-btn ${isDirty ? 'is-primary' : ''}`}
            title="保存当前文档 (Ctrl+S)"
            onClick={() => void handleSave()}
          >
            <Icon name="save" size={15} />
            <span className="ml-tool-label">{isDirty ? '保存*' : '保存'}</span>
          </button>

          {/* 复制导出下拉按钮 */}
          <div className="ml-dropdown-anchor" onMouseDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ml-tool-btn"
              title="多格式复制 (富文本 / HTML / Markdown)"
              onClick={() => setCopyMenuOpen((v) => !v)}
            >
              <Icon name="copy" size={14} />
              <span className="ml-tool-label">复制为</span>
              <Icon name="chevron-down" size={12} />
            </button>
            {copyMenuOpen && (
              <div className="ml-popover-menu">
                <button
                  type="button"
                  className="ml-context-item"
                  onClick={() => {
                    setCopyMenuOpen(false);
                    void handleCopyRichText();
                  }}
                >
                  <span>复制为富文本 (Word / 飞书 / Notion)</span>
                </button>
                <button
                  type="button"
                  className="ml-context-item"
                  onClick={() => {
                    setCopyMenuOpen(false);
                    void handleCopyHtml();
                  }}
                >
                  <span>复制 HTML 源码</span>
                </button>
                <button
                  type="button"
                  className="ml-context-item"
                  onClick={() => {
                    setCopyMenuOpen(false);
                    void handleCopyMarkdown();
                  }}
                >
                  <span>复制 Markdown 源码</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="ml-toolbar-sep" />

        {/* 中部：阅读/分屏/编辑三态切换器 + 版心行宽 + 打字机/专注模式 */}
        <div className="ml-toolbar-group">
          <div className="ml-mode-segmented" role="group" aria-label="视图模式切换">
            <button
              type="button"
              className={`ml-seg-btn ${viewMode === 'read' ? 'is-active' : ''}`}
              onClick={() => setActiveViewMode('read')}
              title="纯净阅读模式 (双击正文任意段落可跳入编辑)"
            >
              <Icon name="eye" size={14} />
              <span>阅读</span>
            </button>
            <button
              type="button"
              className={`ml-seg-btn ${viewMode === 'split' ? 'is-active' : ''}`}
              onClick={() => setActiveViewMode('split')}
              title="左编右读实时分屏模式 (Ctrl+E)"
            >
              <Icon name="columns" size={14} />
              <span>分屏</span>
            </button>
            <button
              type="button"
              className={`ml-seg-btn ${viewMode === 'edit' ? 'is-active' : ''}`}
              onClick={() => setActiveViewMode('edit')}
              title="专注编辑模式"
            >
              <Icon name="edit" size={14} />
              <span>编辑</span>
            </button>
          </div>

          <button
            type="button"
            className={`ml-tool-btn ${settings.pageWidthMode === 'full' ? 'is-active' : ''}`}
            title={`当前行宽：${PAGE_WIDTH_MAP[settings.pageWidthMode].label}（点击循环切换）`}
            onClick={cyclePageWidth}
          >
            <Icon name="width" size={15} />
            <span className="ml-tool-label">
              {settings.pageWidthMode === 'full' ? '全宽' : PAGE_WIDTH_MAP[settings.pageWidthMode].cssMaxWidth}
            </span>
          </button>

          <button
            type="button"
            className={`ml-tool-btn ${settings.pageWidthMode === 'full' ? 'is-active' : ''}`}
            title={
              settings.pageWidthMode === 'full'
                ? '恢复上次阅读宽度'
                : '阅读区铺满编辑区（100% 宽度）'
            }
            onClick={toggleReaderFill}
          >
            <Icon name="maximize" size={14} />
            <span className="ml-tool-label">
              {settings.pageWidthMode === 'full' ? '铺满中' : '铺满'}
            </span>
          </button>

          <button
            type="button"
            className={`ml-tool-btn ${settings.typewriterMode ? 'is-active' : ''}`}
            title="打字机滚动模式：编辑时光标行始终保持纵向居中"
            onClick={() => {
              const next = !settings.typewriterMode;
              updateSettings({ ...settings, typewriterMode: next });
              showToast(next ? '已开启打字机居中滚动模式' : '已关闭打字机滚动模式');
            }}
          >
            <Icon name="typewriter" size={15} />
          </button>

          <button
            type="button"
            className={`ml-tool-btn ${settings.focusMode ? 'is-active' : ''}`}
            title="专注模式：突出高亮当前活跃段落，柔和淡化周围段落"
            onClick={() => {
              const next = !settings.focusMode;
              updateSettings({ ...settings, focusMode: next });
              showToast(next ? '已开启段落专注模式' : '已关闭段落专注模式');
            }}
          >
            <Icon name="focus" size={15} />
          </button>
        </div>

        <div className="ml-toolbar-spacer" />

        {/* 右侧：内嵌搜索框与大纲开关（主题与偏好设置统一收进设置弹窗） */}
        <div className="ml-toolbar-group">
          <div className={`ml-filter-box ${searchOpen || searchQuery ? 'is-active' : ''}`}>
            <Icon name="search" size={13} />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="查找正文 (Ctrl+F)…"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="ml-filter-clear"
                title="清空查找"
                onClick={() => setSearchQuery('')}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>

          <button
            type="button"
            className={`ml-tool-btn ${rightOpen ? 'is-active' : ''}`}
            title="切换右侧大纲目录 (TOC)"
            onClick={() => setRightOpen((v) => !v)}
          >
            <Icon name="sidebar-right" size={15} />
          </button>
        </div>
      </div>

      {/* 3. 主工作台：左侧同级文件树 + 中央画布 + 右侧浮动大纲 */}
      <div className="ml-body">
        {leftOpen && activeTab && (
          <aside
            ref={sidebarRef}
            className="ml-sidebar-left"
            style={{ width: `${sidebarWidth}px` }}
          >
            <div className="ml-panel-header">
              <span>
                {settings.multiFileTreeCards
                  ? '文件树卡片'
                  : settings.showDirectoryTree
                    ? '文档目录'
                    : '同级目录文档'}
              </span>
              <div className="ml-panel-header-actions">
                {(settings.showDirectoryTree || settings.multiFileTreeCards) && (
                  <button
                    type="button"
                    className={`ml-panel-icon-btn ${settings.focusActiveInTree ? 'is-active' : ''}`}
                    aria-pressed={settings.focusActiveInTree}
                    title={
                      settings.focusActiveInTree
                        ? '关闭实时聚焦当前文档'
                        : '实时聚焦当前文档（自动展开并定位）'
                    }
                    onClick={() =>
                      updateSettings({
                        ...settings,
                        focusActiveInTree: !settings.focusActiveInTree,
                      })
                    }
                  >
                    <Icon name="locate" size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className={`ml-panel-icon-btn ${settings.showDirectoryTree ? 'is-active' : ''}`}
                  aria-pressed={settings.showDirectoryTree}
                  title={settings.showDirectoryTree ? '隐藏目录树' : '显示目录树（按需懒加载）'}
                  onClick={() =>
                    updateSettings({ ...settings, showDirectoryTree: !settings.showDirectoryTree })
                  }
                >
                  <Icon name="folder-tree" size={14} />
                </button>
                <button
                  type="button"
                  className={`ml-panel-icon-btn ${settings.multiFileTreeCards ? 'is-active' : ''}`}
                  aria-pressed={settings.multiFileTreeCards}
                  title={settings.multiFileTreeCards ? '关闭多文件树卡片' : '开启多文件树卡片'}
                  onClick={() =>
                    updateSettings({
                      ...settings,
                      multiFileTreeCards: !settings.multiFileTreeCards,
                    })
                  }
                >
                  <Icon name="cards" size={14} />
                </button>
              </div>
            </div>
            {!settings.multiFileTreeCards && activeTab.dirPath && (
              <div className="ml-dir-path" title={activeTab.dirPath}>
                {activeTab.dirPath}
              </div>
            )}
            <div className="ml-sidebar-search">
              <input
                type="text"
                placeholder={
                  settings.showDirectoryTree ? '筛选已加载的文件…' : '筛选文件名…'
                }
                value={fileFilter}
                onChange={(e) => setFileFilter(e.target.value)}
              />
            </div>
            {settings.multiFileTreeCards && fileTreeCards.length > 0 ? (
              <div className="ml-tree-cards">
                {fileTreeCards.map((card) => (
                  <div className="ml-tree-card" key={card.id}>
                    <div
                      className="ml-tree-card-header"
                      title={card.rootPath}
                      style={{
                        backgroundColor: `color-mix(in srgb, ${card.color} 22%, var(--ml-bg-panel))`,
                        borderBottomColor: `color-mix(in srgb, ${card.color} 45%, var(--ml-border))`,
                      }}
                    >
                      <Icon name="folder" size={13} />
                      <span className="ml-tree-card-name">{card.rootName}</span>
                    </div>
                    <div className="ml-tree-card-body">
                      {settings.showDirectoryTree ? (
                        <SidebarDirectoryTree
                          key={`${card.id}:${card.rootPath}`}
                          rootPath={card.rootPath}
                          activeFilePath={activeTab.filePath}
                          filter={fileFilter}
                          focusActive={settings.focusActiveInTree}
                          hideRoot
                          onOpenFile={(path) => void openPathInTab(path)}
                        />
                      ) : (
                        renderFlatFiles(
                          cardSiblings(card),
                          fileFilter.trim() ? '没有匹配的同级 .md 文件' : '该目录暂无 Markdown 文件',
                        )
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : settings.showDirectoryTree && activeDocDir ? (
              <div className="ml-file-list ml-dir-tree-list">
                <SidebarDirectoryTree
                  key={activeDocDir}
                  rootPath={activeDocDir}
                  activeFilePath={activeTab.filePath}
                  filter={fileFilter}
                  focusActive={settings.focusActiveInTree}
                  onOpenFile={(path) => void openPathInTab(path)}
                />
              </div>
            ) : (
              <div className="ml-file-list">
                {renderFlatFiles(
                  filteredSiblings,
                  activeTab.filePath
                    ? '没有匹配的同级 .md 文件'
                    : '点击「打开」加载本地 .md 文件后，此处将自动列出同目录下的全部 Markdown 文档。',
                )}
              </div>
            )}
            <div
              className="ml-sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整左侧边栏宽度"
              title="拖拽调整侧栏宽度，双击恢复默认"
              onPointerDown={handleSidebarResizeDown}
              onPointerMove={handleSidebarResizeMove}
              onPointerUp={finishSidebarResize}
              onPointerCancel={finishSidebarResize}
              onDoubleClick={resetSidebarWidth}
            />
          </aside>
        )}

        {/* 中央主舞台：编辑区（带行号水槽 + 网格建表器） & 阅读区 */}
        {activeTab ? (
          <main className={`ml-main-stage mode-${viewMode}`}>
          {(viewMode === 'edit' || viewMode === 'split') && (
            <section className="ml-editor-pane">
              {/* 编辑器格式化快捷工具条 */}
              <div className="ml-editor-toolbar">
                <div className="ml-toolbar-group">
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('## ', '', '二级标题')}
                    title="插入二级标题"
                  >
                    H2
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('### ', '', '三级标题')}
                    title="插入三级标题"
                  >
                    H3
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('**', '**', '加粗文本')}
                    title="粗体 (**文本**)"
                  >
                    <Icon name="bold" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('*', '*', '斜体文本')}
                    title="斜体 (*文本*)"
                  >
                    <Icon name="italic" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('~~', '~~', '删除线文本')}
                    title="删除线 (~~文本~~)"
                  >
                    <Icon name="strikethrough" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('==', '==', '重点高亮')}
                    title="荧光笔高亮 (==文本==)"
                  >
                    <Icon name="highlight" size={13} />
                  </button>
                </div>

                <div className="ml-toolbar-sep" />

                <div className="ml-toolbar-group">
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('`', '`', 'code')}
                    title="行内代码 (`code`)"
                  >
                    <Icon name="code" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('\n```rust\n', '\n```\n', '// 代码块')}
                    title="插入代码块"
                  >
                    <Icon name="code-block" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('> ', '', '引用内容')}
                    title="插入引用"
                  >
                    <Icon name="quote" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('- [ ] ', '', '待办事项')}
                    title="插入任务列表"
                  >
                    <Icon name="task" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => insertAroundSelection('[', '](https://)', '链接文字')}
                    title="插入超链接"
                  >
                    <Icon name="link" size={13} />
                  </button>

                  {/* 移植自 MarkText 的可视化 2D 网格建表器 (Table Chessboard) */}
                  <div className="ml-dropdown-anchor" onMouseDown={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      title="可视化网格插入表格 (Table Picker)"
                      onClick={() => setTablePickerOpen((v) => !v)}
                    >
                      <Icon name="table" size={13} />
                      <span>表格</span>
                    </button>
                    {tablePickerOpen && (
                      <div className="ml-table-picker-popover">
                        <div className="ml-table-picker-header">
                          插入表格：{tableHover.rows} 行 × {tableHover.cols} 列
                        </div>
                        <div className="ml-table-grid">
                          {Array.from({ length: 6 }, (_, rIdx) => {
                            const r = rIdx + 1;
                            return (
                              <div key={r} className="ml-table-grid-row">
                                {Array.from({ length: 7 }, (_, cIdx) => {
                                  const c = cIdx + 1;
                                  const active = r <= tableHover.rows && c <= tableHover.cols;
                                  return (
                                    <button
                                      key={c}
                                      type="button"
                                      className={`ml-table-cell ${active ? 'is-active' : ''}`}
                                      onMouseEnter={() => setTableHover({ rows: Math.max(2, r), cols: Math.max(2, c) })}
                                      onClick={() => insertGridTable(Math.max(2, r), Math.max(2, c))}
                                    />
                                  );
                                })}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* GitHub Alerts 五色提示块下拉选择器 */}
                  <div className="ml-dropdown-anchor" onMouseDown={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      title="插入 GitHub Alerts 提示卡片"
                      onClick={() => setAlertMenuOpen((v) => !v)}
                    >
                      <Icon name="alert" size={13} />
                      <span>提示块</span>
                    </button>
                    {alertMenuOpen && (
                      <div className="ml-popover-menu">
                        {(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'] as const).map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            className="ml-context-item"
                            onClick={() => {
                              setAlertMenuOpen(false);
                              insertAroundSelection(`\n> [!${kind}]\n> `, '\n', '在此输入提示内容');
                            }}
                          >
                            <span>[!{kind}] 提示卡片</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => insertAroundSelection('\n---\n', '', '')}
                    title="插入水平分割线"
                  >
                    <Icon name="hr" size={13} />
                  </button>
                </div>
              </div>

              {/* 编辑器主体：CodeMirror 6 Markdown 源码编辑器（行号 / 语法高亮 / 查找替换 / 撤销重做） */}
              <div className="ml-editor-body">
                <SourceEditor
                  key={activeTab.id}
                  ref={editorRef}
                  tabId={activeTab.id}
                  value={activeTab.content}
                  fontSize={effectiveEditorFontSize}
                  lineHeight={settings.editorLineHeight}
                  lineNumbers={settings.editorLineNumbers}
                  wordWrap={settings.editorWordWrap}
                  tabSize={settings.tabSize}
                  autoPairBracket={settings.autoPairBracket}
                  autoPairQuote={settings.autoPairQuote}
                  autoPairMarkdown={settings.autoPairMarkdown}
                  typewriterMode={settings.typewriterMode}
                  dark={isDarkTheme}
                  onChange={handleEditorChange}
                  onCursorLine={handleEditorCursorLine}
                  onFocus={() => {
                    lastFocusPaneRef.current = 'editor';
                  }}
                  onGoToLine={openGotoLine}
                />
              </div>
            </section>
          )}

          {(viewMode === 'read' || viewMode === 'split') && (
            <section
              ref={readerRef}
              className={`ml-reader-pane ${settings.pageWidthMode === 'full' ? 'is-full' : ''}`}
              onMouseDown={() => {
                lastFocusPaneRef.current = 'prose';
              }}
              onScroll={handleReaderScroll}
              onClick={(e) => void handleReaderClick(e)}
              onDoubleClick={handleReaderDoubleClick}
            >
              <article
                className={[
                  'ml-prose',
                  settings.pageWidthMode === 'full' ? 'is-full' : '',
                  settings.showBlockLineBadge ? 'show-line-badge' : '',
                  settings.readerLineNumbers ? 'show-reader-ln' : '',
                  settings.showHeadingAnchor ? 'show-heading-anchor' : '',
                  settings.codeBlockLineNumbers ? 'show-code-ln' : '',
                  settings.wrapCodeBlocks ? 'wrap-code' : '',
                  settings.focusMode ? 'focus-mode' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  maxWidth: PAGE_WIDTH_MAP[settings.pageWidthMode].cssMaxWidth,
                  fontFamily: FONT_PRESET_MAP[settings.proseFontFamily].cssValue,
                  fontSize: `${effectiveProseFontSize}px`,
                  lineHeight: settings.proseLineHeight,
                }}
                dangerouslySetInnerHTML={{ __html: activeTab.html }}
              />
            </section>
          )}
          </main>
        ) : (
          <div className="ml-empty-stage">
            <Icon name="leaf" size={56} />
            <h2>没有打开的文档</h2>
            <p>新建一个 Markdown 草稿，或从磁盘打开已有文档继续阅读。</p>
            <div className="ml-empty-stage-actions">
              <button type="button" className="ml-btn ml-btn-primary" onClick={() => void handleNewTab()}>
                新建草稿
              </button>
              <button type="button" className="ml-btn" onClick={() => void handlePickFile()}>
                打开文件…
              </button>
            </div>
          </div>
        )}

        {/* 右侧文档目录大纲 (TOC) */}
        {rightOpen && activeTab && (
          <aside className="ml-sidebar-right">
            <div className="ml-panel-header">
              <span>文档大纲 (TOC)</span>
              <span className="ml-badge-count">{activeTab.toc.length}</span>
            </div>
            <nav ref={tocRef} className={`ml-toc-list ${settings.wordWrapInToc ? 'is-wrapped' : ''}`}>
              {activeTab.toc.length === 0 ? (
                <div className="ml-empty-hint">当前文档暂无标题大纲</div>
              ) : (
                activeTab.toc.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`ml-toc-item level-${item.level} ${
                      activeTab.activeLine === item.line ? 'is-active' : ''
                    }`}
                    onClick={() => {
                      updateTabById(activeTab.id, (prev) => ({ ...prev, activeLine: item.line }));
                      if (viewMode === 'edit') {
                        jumpEditorToLine(item.line);
                      } else {
                        const headingEl = document.getElementById(item.id);
                        headingEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    }}
                    title={`跳转到第 ${item.line} 行：${item.text}`}
                  >
                    <span className="ml-toc-text">{item.text}</span>
                    <span className="ml-toc-line">L{item.line}</span>
                  </button>
                ))
              )}
            </nav>
          </aside>
        )}
      </div>

      {/* 4. 底部状态栏 */}
      <footer className="ml-statusbar">
        <div className="ml-status-left">
          <span title="文件编码（保存时严格按原编码写回，不乱码）">编码: {activeTab?.encoding ?? '—'}</span>
          <span>行 {activeTab?.activeLine ?? 1} / 共 {stats.lines} 行</span>
          <span>版心: {PAGE_WIDTH_MAP[settings.pageWidthMode].label}</span>
        </div>
        <div className="ml-status-right">
          <div
            className="ml-stats-status-wrap"
            onMouseEnter={() => setStatsTipOpen(true)}
            onMouseLeave={() => setStatsTipOpen(false)}
          >
            <button
              type="button"
              className="ml-stats-status"
              title="文档实时统计：点击切换统计单位，悬停查看明细"
              aria-expanded={statsTipOpen}
              onClick={cycleStatsUnit}
            >
              <span>{statsBadgeText}</span>
              <span className="ml-stats-status-dot">·</span>
              <span>约 {stats.readingMinutes} 分钟阅读</span>
            </button>
            {statsTipOpen && (
              <div className="ml-stats-popover is-up">
                <div className="ml-stats-popover-title">文档实时统计（点击切换统计单位）</div>
                <div className="ml-stats-popover-row">
                  <span>词数 (Words)</span>
                  <strong>{stats.words}</strong>
                </div>
                <div className="ml-stats-popover-row">
                  <span>字数 (不含空格)</span>
                  <strong>{stats.chars}</strong>
                </div>
                <div className="ml-stats-popover-row">
                  <span>总字符 (含空格)</span>
                  <strong>{stats.charsWithSpaces}</strong>
                </div>
                <div className="ml-stats-popover-row">
                  <span>段落数 (Paragraphs)</span>
                  <strong>{stats.paragraphs}</strong>
                </div>
                <div className="ml-stats-popover-row">
                  <span>总行数 (Lines)</span>
                  <strong>{stats.lines}</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      </footer>

      {/* 5. 偏好设置双栏弹窗 */}
      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        effectiveTheme={effectiveTheme}
        onSave={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* 6. 内置图片灯箱预览器 (Lightbox Viewer) */}
      {lightbox && (
        <div className="ml-lightbox-backdrop" onClick={() => setLightbox(null)}>
          <div className="ml-lightbox-toolbar" onClick={(e) => e.stopPropagation()}>
            <span>{lightbox.alt}</span>
            <button
              type="button"
              onClick={() =>
                setLightbox((prev) =>
                  prev ? { ...prev, scale: Math.max(0.25, prev.scale - 0.25) } : null,
                )
              }
            >
              缩小 -
            </button>
            <span>{Math.round(lightbox.scale * 100)}%</span>
            <button
              type="button"
              onClick={() =>
                setLightbox((prev) =>
                  prev ? { ...prev, scale: Math.min(4, prev.scale + 0.25) } : null,
                )
              }
            >
              放大 +
            </button>
            <button
              type="button"
              onClick={() => setLightbox((prev) => (prev ? { ...prev, scale: 1 } : null))}
            >
              1:1
            </button>
            <button type="button" onClick={() => setLightbox(null)}>
              关闭 (Esc)
            </button>
          </div>
          <img
            src={lightbox.src}
            alt={lightbox.alt}
            className="ml-lightbox-img"
            style={{ transform: `scale(${lightbox.scale})` }}
            onClick={(e) => e.stopPropagation()}
            onWheel={(e) => {
              e.stopPropagation();
              const delta = e.deltaY < 0 ? 0.15 : -0.15;
              setLightbox((prev) =>
                prev ? { ...prev, scale: Math.min(5, Math.max(0.2, prev.scale + delta)) } : null,
              );
            }}
          />
        </div>
      )}

      {/* 6.5 定位行弹窗 (Ctrl+G) */}
      {gotoLineOpen && activeTab && (
        <div className="ml-goto-overlay" onMouseDown={() => setGotoLineOpen(false)}>
          <div className="ml-goto-box" onMouseDown={(e) => e.stopPropagation()}>
            <span className="ml-goto-label">定位到行</span>
            <input
              ref={gotoLineInputRef}
              className="ml-goto-input"
              type="text"
              inputMode="numeric"
              value={gotoLineValue}
              onChange={(e) => setGotoLineValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submitGotoLine();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setGotoLineOpen(false);
                }
              }}
              placeholder={`1 - ${Math.max(1, activeTab.content.split('\n').length)}`}
              aria-label="行号"
            />
            <span className="ml-goto-total">
              / {Math.max(1, activeTab.content.split('\n').length)} 行
            </span>
            <button type="button" className="ml-goto-submit" onClick={submitGotoLine}>
              跳转
            </button>
            <button
              type="button"
              className="ml-goto-cancel"
              title="关闭 (Esc)"
              onClick={() => setGotoLineOpen(false)}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        </div>
      )}

      {/* 6.6 全文档搜索弹窗 (Ctrl+P)：当前打开的全部文档 + 当前文档同级目录文档 */}
      {globalSearchOpen && (
        <div className="ml-global-search-backdrop" onMouseDown={() => setGlobalSearchOpen(false)}>
          <div
            className="ml-global-search-panel"
            role="dialog"
            aria-modal="true"
            aria-label="全文档搜索"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="ml-global-search-input-row">
              <Icon name="search" size={15} />
              <input
                ref={globalSearchInputRef}
                className="ml-global-search-input"
                type="text"
                value={globalSearchQuery}
                onChange={(e) => setGlobalSearchQuery(e.target.value)}
                placeholder="搜索标题与正文（当前打开的文档 + 当前文档同级目录文档）…"
                aria-label="全文档搜索关键词"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setGlobalSearchOpen(false);
                  } else if (e.key === 'Enter') {
                    const first = globalSearchResults[0];
                    if (first) {
                      e.preventDefault();
                      const line = first.blocks[0]?.line ?? 1;
                      void revealSearchHit(first, line);
                    }
                  }
                }}
              />
              <button
                type="button"
                className="ml-global-search-close"
                title="关闭 (Esc)"
                onClick={() => setGlobalSearchOpen(false)}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
            <div className="ml-global-search-status">
              {siblingSearchLoading && <span>正在读取同级目录文档…</span>}
              {!siblingSearchLoading && globalSearchQuery.trim() && (
                <span>
                  找到 {globalSearchResults.length} 个文档 ·{' '}
                  {globalSearchResults.reduce((sum, item) => sum + item.blocks.length, 0)} 处内容匹配
                </span>
              )}
              {!siblingSearchLoading && !globalSearchQuery.trim() && (
                <span>
                  可搜索 {searchSourceDocs.length} 个文档，支持空格分隔多个关键词（须同时命中）
                </span>
              )}
            </div>
            <div className="ml-global-search-results">
              {!globalSearchQuery.trim() ? (
                <div className="ml-global-search-empty">
                  输入标题、标题行或正文关键词开始搜索；结果按匹配度（文件名 / 标题 / 正文频次）排序。
                </div>
              ) : globalSearchResults.length === 0 ? (
                <div className="ml-global-search-empty">
                  {siblingSearchLoading ? '正在检索…' : '未找到匹配的标题或正文内容'}
                </div>
              ) : (
                globalSearchResults.map((result) => {
                  const headerLine = result.blocks[0]?.line ?? 1;
                  return (
                    <div className="ml-global-search-result" key={result.document.id}>
                      <button
                        type="button"
                        className="ml-global-search-file"
                        onClick={() => void revealSearchHit(result, headerLine)}
                        title={result.document.filePath ?? result.document.fileName}
                      >
                        <Icon name="file" size={13} />
                        <span className="ml-global-search-file-name">
                          <HighlightText text={result.document.fileName} terms={globalSearchTerms} />
                        </span>
                        <span className="ml-global-search-badge">
                          {result.document.source === 'open' ? '已打开' : '同级目录'}
                        </span>
                        {result.titleMatched && (
                          <span className="ml-global-search-title-flag">标题匹配</span>
                        )}
                        <span className="ml-global-search-score">相关度 {result.score}</span>
                      </button>
                      {result.document.filePath && (
                        <div className="ml-global-search-path">{result.document.filePath}</div>
                      )}
                      {result.blocks.length === 0 ? (
                        <div className="ml-global-search-title-only">
                          仅文件名 / 标题命中，正文中无匹配块
                        </div>
                      ) : (
                        result.blocks.map((block) => (
                          <button
                            type="button"
                            key={`${result.document.id}-${block.line}`}
                            className="ml-global-search-match"
                            onClick={() => void revealSearchHit(result, block.line)}
                          >
                            <span className="ml-global-search-line">L{block.line}</span>
                            <span className="ml-global-search-snippet">
                              <HighlightText
                                text={buildSnippet(block.text, globalSearchTerms)}
                                terms={globalSearchTerms}
                              />
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {fontSizeTip && (
        <div className="ml-fontsize-tip" role="status" aria-live="polite">
          <span>
            {fontSizeTip.target === 'prose' ? '阅读字号' : '编辑区字号'}{' '}
            <strong>{fontSizeTip.size}px</strong>
          </span>
          <span className="ml-fontsize-tip-default">
            默认 {fontSizeTip.defaultSize}px · Ctrl+0 还原
          </span>
        </div>
      )}
      {toast && <div className="ml-toast">{toast}</div>}
    </div>
  );
}

export default App;
