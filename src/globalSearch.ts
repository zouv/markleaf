export interface SearchSourceDocument {
  id: string;
  tabId?: string;
  filePath: string | null;
  fileName: string;
  content: string;
  source: 'open' | 'sibling';
}

export interface SearchBlockHit {
  line: number;
  text: string;
  score: number;
  kind: 'heading' | 'body';
}

export interface SearchDocumentHit {
  document: SearchSourceDocument;
  score: number;
  titleMatched: boolean;
  blocks: SearchBlockHit[];
}

export function extractSearchTerms(query: string): string[] {
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = 0;
  while (index <= haystack.length) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) break;
    count += 1;
    index = found + needle.length;
  }
  return count;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface HeadingInfo {
  text: string;
  line: number;
}

function extractHeadings(content: string): HeadingInfo[] {
  const headings: HeadingInfo[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const match = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(lines[i]);
    if (match && match[1]) {
      headings.push({ text: match[1], line: i + 1 });
    }
  }
  return headings;
}

interface RawBlock {
  line: number;
  text: string;
  kind: 'heading' | 'body';
}

function splitBlocks(content: string): RawBlock[] {
  const lines = content.split(/\r?\n/);
  const blocks: RawBlock[] = [];
  let buffer: string[] = [];
  let bufferStart = 1;
  let inFence = false;
  let fenceStart = 1;

  const flush = () => {
    if (buffer.length === 0) return;
    const text = buffer.join('\n').trim();
    if (text) {
      blocks.push({ line: bufferStart, text, kind: 'body' });
    }
    buffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;
    if (inFence) {
      if (/^\s{0,3}(```|~~~)/.test(line)) {
        buffer.push(line);
        const text = buffer.join('\n').trim();
        if (text) blocks.push({ line: fenceStart, text, kind: 'body' });
        buffer = [];
        inFence = false;
      } else {
        buffer.push(line);
      }
      continue;
    }
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      flush();
      inFence = true;
      fenceStart = lineNumber;
      buffer = [line];
      continue;
    }
    const headingMatch = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      flush();
      blocks.push({
        line: lineNumber,
        text: line.trim(),
        kind: 'heading',
      });
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    if (buffer.length === 0) bufferStart = lineNumber;
    buffer.push(line);
  }
  if (inFence) flush();
  else flush();
  return blocks;
}

export function searchDocuments(
  query: string,
  documents: SearchSourceDocument[],
): SearchDocumentHit[] {
  const terms = extractSearchTerms(query);
  if (terms.length === 0) return [];

  const hits: SearchDocumentHit[] = [];
  for (const document of documents) {
    const contentLower = document.content.toLowerCase();
    const fileNameLower = document.fileName.toLowerCase();
    const combined = `${fileNameLower}\n${contentLower}`;
    if (!terms.every((term) => combined.includes(term))) continue;

    const headings = extractHeadings(document.content);
    let titleMatched = false;
    let score = 0;

    for (const term of terms) {
      if (fileNameLower.includes(term)) {
        score += 60;
        titleMatched = true;
      }
      if (fileNameLower === term || fileNameLower.replace(/\.[^.]+$/, '') === term) {
        score += 40;
      }
    }

    for (const heading of headings) {
      const lower = heading.text.toLowerCase();
      for (const term of terms) {
        const occurrences = countOccurrences(lower, term);
        if (occurrences > 0) {
          titleMatched = true;
          score += occurrences * 24;
        }
      }
    }

    const blocks: SearchBlockHit[] = [];
    for (const block of splitBlocks(document.content)) {
      const lower = block.text.toLowerCase();
      let blockScore = 0;
      let anyTerm = false;
      for (const term of terms) {
        const occurrences = countOccurrences(lower, term);
        if (occurrences > 0) {
          anyTerm = true;
          blockScore += occurrences * (block.kind === 'heading' ? 8 : 3);
        }
      }
      if (!anyTerm) continue;
      if (terms.every((term) => lower.includes(term))) {
        blockScore += block.kind === 'heading' ? 10 : 5;
      }
      blocks.push({
        line: block.line,
        text: block.text,
        score: blockScore,
        kind: block.kind,
      });
    }

    for (const term of terms) {
      const occurrences = countOccurrences(contentLower, term);
      score += Math.min(occurrences, 12) * 2;
    }
    score += Math.min(blocks.length, 6) * 2;

    blocks.sort((a, b) => b.score - a.score || a.line - b.line);
    hits.push({
      document,
      score,
      titleMatched,
      blocks: blocks.slice(0, 8),
    });
  }

  hits.sort((a, b) => b.score - a.score || a.document.fileName.localeCompare(b.document.fileName));
  return hits;
}

/** 截取包含首个命中的片段，供结果列表以紧凑文本展示。 */
export function buildSnippet(text: string, terms: string[], maxLength = 180): string {
  if (text.length <= maxLength) return text;
  const lower = text.toLowerCase();
  let first = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index !== -1 && (first === -1 || index < first)) first = index;
  }
  if (first === -1) return `${text.slice(0, maxLength)}…`;
  let start = Math.max(0, first - 48);
  let end = Math.min(text.length, start + maxLength);
  if (end === text.length) start = Math.max(0, end - maxLength);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end)}${suffix}`;
}
