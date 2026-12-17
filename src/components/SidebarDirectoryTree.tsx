import { useEffect, useRef, useState, type ReactNode } from 'react';
import { listDirectoryEntries, type DirectoryEntry } from '../api';
import {
  baseNameOfPath,
  isSamePath,
  joinDirSegment,
  normalizePathKey,
  relativeDirSegments,
} from '../sidebarTree';
import Icon from '../ui/Icon';

interface SidebarDirectoryTreeProps {
  rootPath: string;
  activeFilePath: string | null;
  filter: string;
  focusActive: boolean;
  /** 卡片模式隐藏根目录行（根名已在卡片标题栏显示），直接展示根下内容 */
  hideRoot?: boolean;
  onOpenFile: (path: string) => void;
}

interface DirCacheEntry {
  status: 'loading' | 'loaded' | 'error';
  entries?: DirectoryEntry[];
  error?: string;
}

const dirCache = new Map<string, DirCacheEntry>();
const pendingLoads = new Map<string, Promise<DirectoryEntry[] | null>>();
const requestSeq = new Map<string, number>();

function loadDirectory(
  path: string,
  force: boolean,
  notify: () => void,
): Promise<DirectoryEntry[] | null> {
  const key = normalizePathKey(path);
  const existing = dirCache.get(key);
  if (!force) {
    if (existing?.status === 'loaded' && existing.entries) {
      return Promise.resolve(existing.entries);
    }
    if (existing?.status === 'error') return Promise.resolve(null);
    const pending = pendingLoads.get(key);
    if (pending) return pending;
  }
  const seq = (requestSeq.get(key) ?? 0) + 1;
  requestSeq.set(key, seq);
  dirCache.set(key, { status: 'loading' });
  notify();
  const promise = listDirectoryEntries(path)
    .then((entries) => {
      if (requestSeq.get(key) !== seq) return null;
      dirCache.set(key, { status: 'loaded', entries });
      notify();
      return entries;
    })
    .catch((err) => {
      if (requestSeq.get(key) !== seq) return null;
      dirCache.set(key, {
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
      notify();
      return null;
    });
  pendingLoads.set(key, promise);
  void promise.then(() => {
    if (pendingLoads.get(key) === promise) pendingLoads.delete(key);
  });
  return promise;
}

function cacheMatchesFilter(entry: DirectoryEntry, query: string): boolean {
  if (!query) return true;
  if (entry.name.toLowerCase().includes(query)) return true;
  if (!entry.isDir) return false;
  const key = normalizePathKey(entry.path);
  const cached = dirCache.get(key);
  if (!cached || cached.status !== 'loaded' || !cached.entries) return false;
  return cached.entries.some((child) => cacheMatchesFilter(child, query));
}

export default function SidebarDirectoryTree({
  rootPath,
  activeFilePath,
  filter,
  focusActive,
  hideRoot = false,
  onOpenFile,
}: SidebarDirectoryTreeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [, setVersion] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(hideRoot ? [normalizePathKey(rootPath)] : []),
  );
  const [focusNonce, setFocusNonce] = useState(0);
  const rootKey = normalizePathKey(rootPath);
  const query = filter.trim().toLowerCase();
  const bump = () => setVersion((value) => value + 1);

  useEffect(() => {
    setExpanded(new Set(hideRoot ? [rootKey] : []));
    if (hideRoot) {
      void loadDirectory(rootPath, false, bump);
    }
  }, [rootKey, hideRoot, rootPath]);

  // 实时聚焦当前文档：自动展开从根到目标目录的所有折叠目录，并按需懒加载
  useEffect(() => {
    if (!focusActive || !activeFilePath) return;
    const segments = relativeDirSegments(rootPath, activeFilePath);
    if (!segments) return;
    const chain = [rootPath];
    let current = rootPath;
    for (const segment of segments) {
      current = joinDirSegment(current, segment);
      chain.push(current);
    }
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const dir of chain) next.add(normalizePathKey(dir));
      return next;
    });
    let cancelled = false;
    void (async () => {
      for (const dir of chain) {
        const entries = await loadDirectory(dir, false, bump);
        if (cancelled) return;
        if (!entries) break;
      }
      if (cancelled) return;
      setFocusNonce((value) => value + 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [focusActive, activeFilePath, rootPath]);

  useEffect(() => {
    if (!focusActive || !activeFilePath) return;
    const container = containerRef.current;
    if (!container) return;
    const row = container.querySelector<HTMLElement>('.ml-file-item.is-active');
    if (!row) return;
    const timer = window.setTimeout(() => {
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [focusActive, activeFilePath, focusNonce, expanded, rootPath]);

  const toggleDirectory = (path: string) => {
    const key = normalizePathKey(path);
    if (expanded.has(key)) {
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      return;
    }
    const cached = dirCache.get(key);
    void loadDirectory(path, cached?.status === 'error', bump);
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const renderDirectory = (path: string, depth: number): ReactNode => {
    const key = normalizePathKey(path);
    if (!expanded.has(key)) return null;
    const cached = dirCache.get(key);
    let body: ReactNode;
    if (!cached || cached.status === 'loading') {
      body = (
        <div className="ml-tree-hint" style={{ paddingLeft: `${(depth + 1) * 14 + 12}px` }}>
          加载中…
        </div>
      );
    } else if (cached.status === 'error') {
      body = (
        <div
          className="ml-tree-hint is-error"
          style={{ paddingLeft: `${(depth + 1) * 14 + 12}px` }}
        >
          <span>读取失败：{cached.error}</span>
          <button
            type="button"
            className="ml-tree-retry"
            onClick={(e) => {
              e.stopPropagation();
              void loadDirectory(path, true, bump);
            }}
          >
            重试
          </button>
        </div>
      );
    } else {
      const visible = (cached.entries ?? []).filter((entry) => cacheMatchesFilter(entry, query));
      if (visible.length === 0) {
        body = (
          <div className="ml-tree-hint" style={{ paddingLeft: `${(depth + 1) * 14 + 12}px` }}>
            {query ? '没有匹配的文件' : '空目录'}
          </div>
        );
      } else {
        body = visible.map((entry) => {
          const entryKey = normalizePathKey(entry.path);
          const isExpanded = expanded.has(entryKey);
          if (entry.isDir) {
            return (
              <div key={entry.path} className="ml-tree-node">
                <button
                  type="button"
                  className="ml-tree-row is-dir"
                  style={{ paddingLeft: `${(depth + 1) * 14 + 6}px` }}
                  onClick={() => toggleDirectory(entry.path)}
                  title={entry.path}
                >
                  <Icon
                    name="chevron-down"
                    size={11}
                    className={isExpanded ? 'ml-tree-chevron is-open' : 'ml-tree-chevron'}
                  />
                  <Icon name="folder" size={13} />
                  <span className="ml-tree-name">{entry.name}</span>
                </button>
                {renderDirectory(entry.path, depth + 1)}
              </div>
            );
          }
          const isCurrent =
            Boolean(activeFilePath) && isSamePath(entry.path, activeFilePath ?? '');
          return (
            <button
              key={entry.path}
              type="button"
              className={`ml-tree-row ml-file-item ${isCurrent ? 'is-active' : ''}`}
              style={{ paddingLeft: `${(depth + 1) * 14 + 18}px` }}
              onClick={() => onOpenFile(entry.path)}
              title={entry.path}
            >
              <Icon name="file" size={13} />
              <span className="ml-tree-name">{entry.name}</span>
            </button>
          );
        });
      }
    }
    return <div className="ml-tree-children">{body}</div>;
  };

  const rootExpanded = expanded.has(rootKey);
  return (
    <div className="ml-dir-tree" ref={containerRef}>
      {!hideRoot && (
        <button
          type="button"
          className="ml-tree-row ml-tree-root"
          onClick={() => toggleDirectory(rootPath)}
          title={rootPath}
        >
          <Icon
            name="chevron-down"
            size={11}
            className={rootExpanded ? 'ml-tree-chevron is-open' : 'ml-tree-chevron'}
          />
          <Icon name="folder" size={13} />
          <span className="ml-tree-name">{baseNameOfPath(rootPath) || rootPath}</span>
        </button>
      )}
      {renderDirectory(rootPath, hideRoot ? -1 : 0)}
    </div>
  );
}
