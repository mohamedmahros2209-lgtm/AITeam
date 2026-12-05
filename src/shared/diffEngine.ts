export interface DiffLine {
  type: 'unchanged' | 'added' | 'removed';
  lineNumberOld: number | null;
  lineNumberNew: number | null;
  content: string;
}

export interface DiffSummary {
  lines: DiffLine[];
  additions: number;
  deletions: number;
}

/**
 * Computes a clean line-by-line LCS diff between oldContent and newContent.
 */
export function computeLineDiff(oldContent: string, newContent: string): DiffSummary {
  const oldLines = oldContent === '' ? [] : oldContent.split(/\r?\n/);
  const newLines = newContent === '' ? [] : newContent.split(/\r?\n/);

  const m = oldLines.length;
  const n = newLines.length;

  // Guard against overly huge files in memory
  if (m * n > 250_000) {
    const lines: DiffLine[] = [
      ...oldLines.map((content, idx) => ({
        type: 'removed' as const,
        lineNumberOld: idx + 1,
        lineNumberNew: null,
        content,
      })),
      ...newLines.map((content, idx) => ({
        type: 'added' as const,
        lineNumberOld: null,
        lineNumberNew: idx + 1,
        content,
      })),
    ];
    return { lines, additions: newLines.length, deletions: oldLines.length };
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let additions = 0;
  let deletions = 0;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      lines.push({
        type: 'unchanged',
        lineNumberOld: i + 1,
        lineNumberNew: j + 1,
        content: oldLines[i],
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({
        type: 'removed',
        lineNumberOld: i + 1,
        lineNumberNew: null,
        content: oldLines[i],
      });
      deletions++;
      i++;
    } else {
      lines.push({
        type: 'added',
        lineNumberOld: null,
        lineNumberNew: j + 1,
        content: newLines[j],
      });
      additions++;
      j++;
    }
  }

  while (i < m) {
    lines.push({
      type: 'removed',
      lineNumberOld: i + 1,
      lineNumberNew: null,
      content: oldLines[i],
    });
    deletions++;
    i++;
  }

  while (j < n) {
    lines.push({
      type: 'added',
      lineNumberOld: null,
      lineNumberNew: j + 1,
      content: newLines[j],
    });
    additions++;
    j++;
  }

  return { lines, additions, deletions };
}
