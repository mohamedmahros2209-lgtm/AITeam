import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

const EXCLUDED_PACKAGE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-server',
  'release',
  'data',
  'workspaces',
  '.playwright-cli',
  '.aistudio',
]);

const EXCLUDED_PACKAGE_FILES = new Set([
  '.env',
  '.env.local',
  '.env.production',
]);

function addDirectoryToZip(zip: JSZip, rootDir: string, currentDir: string): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (EXCLUDED_PACKAGE_DIRS.has(entry.name) || EXCLUDED_PACKAGE_FILES.has(entry.name)) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

    if (entry.isDirectory()) {
      addDirectoryToZip(zip, rootDir, fullPath);
    } else if (entry.isFile()) {
      let content: Buffer | string = fs.readFileSync(fullPath);
      if (relPath === 'package.json') {
        try {
          const pkg = JSON.parse(content.toString('utf8')) as {
            description?: string;
            author?: string;
            main?: string;
            devDependencies?: Record<string, string>;
            optionalDependencies?: Record<string, string>;
          };
          pkg.description = pkg.description || 'AITeam AI Software Development Management Platform';
          pkg.author = pkg.author || 'AITeam';
          pkg.main = 'electron-main.cjs';
          if (pkg.devDependencies?.esbuild) {
            pkg.devDependencies.esbuild = '^0.28.0';
          }
          pkg.optionalDependencies = {
            ...(pkg.optionalDependencies || {}),
            'electron-updater': '^6.3.9',
          };
          content = JSON.stringify(pkg, null, 2) + '\n';
        } catch {
          // keep original if parse fails
        }
      }
      zip.file(`AITeam-Desktop/${relPath}`, content);
    }
  }
}

export async function buildInstallableZipBuffer(): Promise<Buffer> {
  const rootDir = process.cwd();
  const zip = new JSZip();
  addDirectoryToZip(zip, rootDir, rootDir);
  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}
