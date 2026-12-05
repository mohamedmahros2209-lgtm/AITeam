import path from 'node:path';

export const DEFAULT_EXCLUDED_PATTERNS: string[] = [
  '.env',
  '.env.*',
  '.git',
  '.git/*',
  'node_modules',
  '__pycache__',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.db',
  '*.sqlite',
  'id_rsa',
  'id_ed25519',
  'secrets.json',
  'credentials.json',
  '.DS_Store',
  'dist',
  'build',
];

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

/**
 * Checks whether a relative path touches any excluded file or sensitive folder.
 */
export function isExcludedPath(
  relativePath: string,
  extraPatterns: string[] = [],
): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return true;

  const segments = normalized.split('/').filter(Boolean);
  const allPatterns = [...DEFAULT_EXCLUDED_PATTERNS, ...extraPatterns];

  for (const pattern of allPatterns) {
    const cleanPattern = pattern.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanPattern) continue;

    // Match full relative path
    if (globToRegex(cleanPattern).test(normalized)) {
      return true;
    }

    // Match any path segment (e.g. node_modules, .git, .env)
    const segRegex = globToRegex(cleanPattern.replace(/\/\*$/, ''));
    if (segments.some((seg) => segRegex.test(seg))) {
      return true;
    }
  }

  return false;
}

/**
 * Validates and normalizes a relative file path inside a workspace,
 * preventing path traversal, drive letters, and null-byte injection.
 */
export function sanitizeRelativePath(inputPath: string): string | null {
  if (!inputPath || typeof inputPath !== 'string') return null;
  if (inputPath.includes('\0')) return null;

  const replaced = inputPath.replace(/\\/g, '/').trim();
  if (!replaced || replaced.startsWith('/') || /^[a-zA-Z]:/.test(replaced)) {
    return null;
  }

  const normalized = path.posix.normalize(replaced);
  if (
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.includes('/../')
  ) {
    return null;
  }

  return normalized.replace(/^\.\//, '');
}

/**
 * Resolves a workspace child path and guarantees strict confinement
 * inside baseDir using path.sep boundary checking.
 */
export function resolveConfinedPath(baseDir: string, relativePath: string): string | null {
  const safeRel = sanitizeRelativePath(relativePath);
  if (!safeRel) return null;

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safeRel);

  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }

  return resolvedTarget;
}

/**
 * Masks API keys so raw secrets never appear in logs or UI responses.
 */
export function maskSecret(secret: string | undefined | null): string {
  if (!secret || secret.trim().length === 0) return '';
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}
