import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeUsername } from './concurrency.js';

export interface LoadedUsernames {
  usernames: string[];
  skippedLines: Array<{ line: number; raw: string; reason: string }>;
}

function parseCsvFirstOrNamedColumn(line: string, targetColIndex: number): string {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells[targetColIndex] ?? cells[0] ?? '';
}

/**
 * Loads, normalizes, and deduplicates Instagram usernames/URLs from a `.txt` or `.csv` file.
 * Ignores empty lines and `#` comments; automatically detects `username`/`handle`/`url` CSV headers.
 */
export async function loadUsernamesFromFile(filePath: string): Promise<LoadedUsernames> {
  const resolved = path.resolve(filePath);
  const content = await fs.readFile(resolved, 'utf8');
  const lines = content.split(/\r?\n/);
  const isCsv = resolved.toLowerCase().endsWith('.csv');

  const seen = new Set<string>();
  const usernames: string[] = [];
  const skippedLines: Array<{ line: number; raw: string; reason: string }> = [];

  let targetColIndex = 0;
  let startIndex = 0;

  if (isCsv && lines.length > 0) {
    const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
    if (firstNonEmptyIdx !== -1) {
      const headerCells = lines[firstNonEmptyIdx]!.split(',').map((c) => c.replace(/^"|"$/g, '').trim().toLowerCase());
      const namedIdx = headerCells.findIndex((h) => ['username', 'handle', 'account', 'url', 'profile_url'].includes(h));
      if (namedIdx !== -1) {
        targetColIndex = namedIdx;
        startIndex = firstNonEmptyIdx + 1;
      }
    }
  }

  for (let i = startIndex; i < lines.length; i++) {
    const rawLine = lines[i]?.trim() ?? '';
    if (!rawLine || rawLine.startsWith('#')) continue;

    const rawCandidate = isCsv ? parseCsvFirstOrNamedColumn(rawLine, targetColIndex) : rawLine.split(/\s+/)[0] ?? '';
    if (!rawCandidate) continue;

    try {
      const normalized = normalizeUsername(rawCandidate);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        usernames.push(normalized);
      }
    } catch (err) {
      skippedLines.push({
        line: i + 1,
        raw: rawCandidate,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { usernames, skippedLines };
}
