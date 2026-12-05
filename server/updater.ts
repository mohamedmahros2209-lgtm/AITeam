import { getPlatformSettings } from './orchestrator';
import { isNewerVersion } from '../src/shared/routerLogic';
import type { UpdateCheckResult } from '../src/shared/types';

function resolveUpdateEndpoint(rawFeed: string): {
  endpoint: string;
  mode: 'github' | 'manifest';
} {
  const trimmed = rawFeed.trim();
  if (!trimmed) {
    throw new Error('لم يتم تحديد رابط مصدر التحديثات أو مستودع GitHub بعد.');
  }

  // Allow shorthand "owner/repo" for GitHub Releases
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return {
      endpoint: `https://api.github.com/repos/${trimmed}/releases/latest`,
      mode: 'github',
    };
  }

  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    throw new Error('يجب أن يستخدم مصدر التحديثات بروتوكول HTTPS الآمن فقط.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    throw new Error('عنوان مصدر التحديثات غير مسموح به لأسباب أمنية.');
  }

  if (host === 'api.github.com') {
    return { endpoint: parsed.toString(), mode: 'github' };
  }

  return { endpoint: parsed.toString(), mode: 'manifest' };
}

export function validateUpdateFeedInput(rawFeed: string): string {
  const trimmed = rawFeed.trim();
  if (!trimmed) return '';
  resolveUpdateEndpoint(trimmed);
  return trimmed;
}

export async function checkForRemoteUpdates(
  overrideFeed?: string,
): Promise<UpdateCheckResult> {
  const settings = getPlatformSettings();
  const currentVersion = settings.appVersion || '1.0.0';
  const checkedAt = new Date().toISOString();
  const feedInput = (overrideFeed ?? settings.updateFeedUrl).trim();

  if (!feedInput) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      releaseNotes: 'أدخل اسم مستودع GitHub (مثال: owner/aiteam) أو رابط HTTPS لملف version.json لتفعيل فحص التحديثات.',
      downloadUrl: null,
      publishedAt: null,
      checkedAt,
    };
  }

  try {
    const { endpoint, mode } = resolveUpdateEndpoint(feedInput);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);

    try {
      const resp = await fetch(endpoint, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AITeam-Desktop-Updater',
        },
        signal: controller.signal,
      });

      if (!resp.ok) {
        throw new Error(`تعذر جلب بيانات التحديث (${resp.status})`);
      }

      const data = (await resp.json()) as Record<string, unknown>;

      if (mode === 'github') {
        const tag = String(data.tag_name || data.name || currentVersion);
        const assets = Array.isArray(data.assets)
          ? (data.assets as Array<{ name?: string; browser_download_url?: string }>)
          : [];
        const exeAsset = assets.find((a) => a.name?.toLowerCase().endsWith('.exe'));
        const zipAsset = assets.find((a) => a.name?.toLowerCase().endsWith('.zip'));
        const downloadUrl =
          exeAsset?.browser_download_url ||
          zipAsset?.browser_download_url ||
          (typeof data.html_url === 'string' ? data.html_url : null);

        return {
          currentVersion,
          latestVersion: tag.replace(/^v/i, ''),
          updateAvailable: isNewerVersion(currentVersion, tag),
          releaseNotes: String(data.body || 'تحديث جديد متاح للتنزيل والتثبيت.'),
          downloadUrl,
          publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
          checkedAt,
        };
      }

      const latestVersion = String(data.version || currentVersion);
      return {
        currentVersion,
        latestVersion: latestVersion.replace(/^v/i, ''),
        updateAvailable: isNewerVersion(currentVersion, latestVersion),
        releaseNotes: String(data.releaseNotes || 'تحديث جديد متاح.'),
        downloadUrl: typeof data.downloadUrl === 'string' ? data.downloadUrl : null,
        publishedAt: typeof data.publishedAt === 'string' ? data.publishedAt : null,
        checkedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseNotes: '',
      downloadUrl: null,
      publishedAt: null,
      checkedAt,
      error: err instanceof Error ? err.message : 'تعذر فحص التحديثات.',
    };
  }
}
