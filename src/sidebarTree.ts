export const TREE_CARD_COLORS = [
  '#34d399',
  '#60a5fa',
  '#f59e0b',
  '#f472b6',
  '#a78bfa',
  '#2dd4bf',
  '#fb7185',
  '#facc15',
] as const;

export interface SidebarTabInput {
  id: string;
  filePath: string | null;
}

export interface FileTreeCard {
  id: string;
  rootPath: string;
  rootName: string;
  tabIds: string[];
  color: string;
  colorIndex: number;
}

interface PathParts {
  prefix: string;
  parts: string[];
  caseInsensitive: boolean;
}

function parsePath(rawPath: string): PathParts {
  let raw = rawPath.trim().replace(/\\/g, '/');
  if (raw.startsWith('//?/')) raw = raw.slice(4);
  const replacedBackslash = rawPath.includes('\\');
  const caseInsensitive = /^[a-zA-Z]:/.test(raw) || raw.startsWith('//') || replacedBackslash;
  let prefix = '';
  let rest = raw;
  const drive = /^([a-zA-Z]:)\/?/.exec(raw);
  if (drive) {
    prefix = `${drive[1]}/`;
    rest = raw.slice(drive[0].length);
  } else if (raw.startsWith('//')) {
    const withoutLeading = raw.slice(2);
    const segments = withoutLeading.split('/').filter(Boolean);
    if (segments.length >= 2) {
      prefix = `//${segments[0]}/${segments[1]}/`;
      rest = segments.slice(2).join('/');
    } else {
      prefix = '//';
      rest = segments.join('/');
    }
  } else if (raw.startsWith('/')) {
    prefix = '/';
    rest = raw.slice(1);
  }
  const parts = rest.split('/').filter((part) => part && part !== '.');
  return { prefix, parts, caseInsensitive };
}

function comparePart(part: string, caseInsensitive: boolean): string {
  return caseInsensitive ? part.toLowerCase() : part;
}

function comparePrefix(prefix: string, caseInsensitive: boolean): string {
  return caseInsensitive ? prefix.toLowerCase() : prefix;
}

export function normalizePathKey(path: string): string {
  return pathKey(path);
}

/** 返回从 ancestorDir 到 filePath 所在目录的相对目录段；文件不在该目录树下时返回 null。 */
export function relativeDirSegments(ancestorDir: string, filePath: string): string[] | null {
  const targetDir = directoryOfFile(filePath);
  if (!isSameOrAncestorDir(ancestorDir, targetDir)) return null;
  const ancestor = parsePath(ancestorDir);
  const target = parsePath(targetDir);
  const caseInsensitive = ancestor.caseInsensitive || target.caseInsensitive;
  if (ancestor.parts.length > target.parts.length) return null;
  for (let i = 0; i < ancestor.parts.length; i++) {
    if (
      comparePart(ancestor.parts[i], caseInsensitive) !==
      comparePart(target.parts[i], caseInsensitive)
    ) {
      return null;
    }
  }
  return target.parts.slice(ancestor.parts.length);
}

/** 把单个目录名追加到目录路径（保留原分隔风格与根前缀）。 */
export function joinDirSegment(dir: string, segment: string): string {
  const parsed = parsePath(dir);
  return joinPath(parsed.prefix, [...parsed.parts, segment]);
}

function pathKey(path: string): string {
  const parsed = parsePath(path);
  const prefix = comparePrefix(parsed.prefix, parsed.caseInsensitive);
  const parts = parsed.parts.map((part) => comparePart(part, parsed.caseInsensitive));
  return `${prefix}${parts.join('/')}`;
}

function joinPath(prefix: string, parts: string[]): string {
  return `${prefix}${parts.join('/')}`;
}

export function directoryOfFile(filePath: string): string {
  const parsed = parsePath(filePath);
  if (parsed.parts.length <= 1) {
    return parsed.prefix || '.';
  }
  return joinPath(parsed.prefix, parsed.parts.slice(0, -1));
}

export function baseNameOfPath(path: string): string {
  const parsed = parsePath(path);
  if (parsed.parts.length > 0) return parsed.parts[parsed.parts.length - 1];
  return parsed.prefix || path;
}

export function isSamePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b);
}

export function isSameOrAncestorDir(ancestor: string, descendant: string): boolean {
  const a = parsePath(ancestor);
  const b = parsePath(descendant);
  if (a.caseInsensitive !== b.caseInsensitive) {
    // 一侧为 Windows 盘符路径时按大小写不敏感比较
    const insensitive = a.caseInsensitive || b.caseInsensitive;
    if (comparePrefix(a.prefix, insensitive) !== comparePrefix(b.prefix, insensitive)) {
      return false;
    }
    if (a.parts.length > b.parts.length) return false;
    for (let i = 0; i < a.parts.length; i++) {
      if (comparePart(a.parts[i], insensitive) !== comparePart(b.parts[i], insensitive)) {
        return false;
      }
    }
    return true;
  }
  if (comparePrefix(a.prefix, a.caseInsensitive) !== comparePrefix(b.prefix, b.caseInsensitive)) {
    return false;
  }
  if (a.parts.length > b.parts.length) return false;
  for (let i = 0; i < a.parts.length; i++) {
    if (comparePart(a.parts[i], a.caseInsensitive) !== comparePart(b.parts[i], b.caseInsensitive)) {
      return false;
    }
  }
  return true;
}

export function commonAncestorDir(paths: string[]): string {
  if (paths.length === 0) return '';
  const parsed = paths.map(parsePath);
  const base = parsed[0];
  const caseInsensitive = parsed.some((item) => item.caseInsensitive);
  let commonLength = base.parts.length;
  const baseParts = base.parts.map((part) => comparePart(part, caseInsensitive));
  for (const item of parsed.slice(1)) {
    if (comparePrefix(item.prefix, caseInsensitive) !== comparePrefix(base.prefix, caseInsensitive)) {
      return base.prefix;
    }
    let length = 0;
    const limit = Math.min(commonLength, item.parts.length);
    while (
      length < limit &&
      comparePart(item.parts[length], caseInsensitive) === baseParts[length]
    ) {
      length++;
    }
    commonLength = length;
  }
  return joinPath(base.prefix, base.parts.slice(0, commonLength));
}

/** 根据打开顺序与目录关系生成左侧文件树卡片；颜色按卡片最终顺序循环分配。 */
export function buildFileTreeCards(
  tabs: SidebarTabInput[],
  directoryDisplayEnabled: boolean,
): FileTreeCard[] {
  const directoryInfos: { key: string; display: string; tabIds: string[]; firstIndex: number }[] = [];
  const dirByKey = new Map<
    string,
    { key: string; display: string; tabIds: string[]; firstIndex: number }
  >();

  tabs.forEach((tab, index) => {
    if (!tab.filePath) return;
    const dir = directoryOfFile(tab.filePath);
    const key = pathKey(dir);
    let info = dirByKey.get(key);
    if (!info) {
      info = { key, display: dir, tabIds: [], firstIndex: index };
      dirByKey.set(key, info);
      directoryInfos.push(info);
    }
    info.tabIds.push(tab.id);
  });

  if (directoryInfos.length === 0) return [];

  const groups: typeof directoryInfos[] = [];
  if (directoryDisplayEnabled) {
    const visited = new Set<number>();
    for (let i = 0; i < directoryInfos.length; i++) {
      if (visited.has(i)) continue;
      const component: typeof directoryInfos = [];
      const stack = [i];
      visited.add(i);
      while (stack.length > 0) {
        const current = stack.pop()!;
        component.push(directoryInfos[current]);
        for (let j = 0; j < directoryInfos.length; j++) {
          if (visited.has(j)) continue;
          const a = directoryInfos[current].display;
          const b = directoryInfos[j].display;
          if (isSameOrAncestorDir(a, b) || isSameOrAncestorDir(b, a)) {
            visited.add(j);
            stack.push(j);
          }
        }
      }
      groups.push(component);
    }
  } else {
    for (const info of directoryInfos) groups.push([info]);
  }

  const tabOrder = new Map(tabs.map((tab, index) => [tab.id, index]));
  const rawCards = groups.map((group) => {
    const allTabIds = group.flatMap((info) => info.tabIds);
    allTabIds.sort((a, b) => (tabOrder.get(a) ?? 0) - (tabOrder.get(b) ?? 0));
    const rootPath = directoryDisplayEnabled
      ? commonAncestorDir(group.map((info) => info.display))
      : group[0].display;
    return {
      rootPath,
      rootName: baseNameOfPath(rootPath),
      tabIds: allTabIds,
      firstIndex: Math.min(...allTabIds.map((id) => tabOrder.get(id) ?? 0)),
    };
  });
  rawCards.sort((a, b) => a.firstIndex - b.firstIndex);

  return rawCards.map((card, index) => ({
    id: `tree-card-${card.tabIds[0] ?? index}`,
    rootPath: card.rootPath,
    rootName: card.rootName || card.rootPath,
    tabIds: card.tabIds,
    color: TREE_CARD_COLORS[index % TREE_CARD_COLORS.length],
    colorIndex: index,
  }));
}

export function buildTabColorMap(cards: FileTreeCard[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const card of cards) {
    for (const tabId of card.tabIds) map.set(tabId, card.color);
  }
  return map;
}
