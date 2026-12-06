import React, { useEffect, useState } from 'react';
import {
  Database,
  Download,
  RefreshCw,
  Shield,
  Sliders,
  UserPlus,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  ActivityLog,
  PlatformSettings,
  UpdateCheckResult,
  User,
  UserRole,
} from '../shared/types';

interface SettingsViewProps {
  currentUser: User;
  settings: PlatformSettings | null;
  onRefresh: () => Promise<void>;
  onUpdateFound?: (result: UpdateCheckResult) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentUser,
  settings,
  onRefresh,
  onUpdateFound,
}) => {
  const [users, setUsers] = useState<User[]>([]);
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [requireApproval, setRequireApproval] = useState(settings?.requireHumanApproval ?? true);
  const [autoCheckpoint, setAutoCheckpoint] = useState(settings?.autoCheckpointBeforeEdit ?? true);
  const [updateFeedUrl, setUpdateFeedUrl] = useState(settings?.updateFeedUrl ?? '');
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(settings?.autoCheckUpdates ?? true);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('developer');
  const [downloading, setDownloading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isAdmin = currentUser.role === 'admin';

  const loadSecurityData = async () => {
    try {
      const actList = await api.listActivityLogs();
      setActivities(actList);
      if (isAdmin) {
        const userList = await api.listUsers();
        setUsers(userList);
      }
    } catch {
      // ignore if non-admin
    }
  };

  useEffect(() => {
    if (settings) {
      setRequireApproval(settings.requireHumanApproval);
      setAutoCheckpoint(settings.autoCheckpointBeforeEdit);
      setUpdateFeedUrl(settings.updateFeedUrl || '');
      setAutoCheckUpdates(settings.autoCheckUpdates);
    }
    loadSecurityData();
  }, [
    settings?.requireHumanApproval,
    settings?.autoCheckpointBeforeEdit,
    settings?.updateFeedUrl,
    settings?.autoCheckUpdates,
    isAdmin,
  ]);

  const handleSaveSettings = async () => {
    setFeedback(null);
    try {
      await api.updateSettings({
        requireHumanApproval: requireApproval,
        autoCheckpointBeforeEdit: autoCheckpoint,
        updateFeedUrl: updateFeedUrl.trim(),
        autoCheckUpdates,
      });
      setFeedback({ type: 'ok', text: 'تم حفظ إعدادات المنصة ومصدر التحديثات.' });
      await onRefresh();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.',
      });
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    setFeedback(null);
    try {
      if (window.aiteamDesktop?.isElectron) {
        const nativeCheck = await window.aiteamDesktop.checkUpdates(
          updateFeedUrl.trim() || undefined,
        );
        if (nativeCheck.supported) {
          if (nativeCheck.ok === false && nativeCheck.error) {
            setFeedback({ type: 'err', text: nativeCheck.error });
          } else {
            setFeedback({
              type: 'ok',
              text: 'تم إرسال طلب التحقق إلى محرك التحديث المباشر للتطبيق.',
            });
          }
          return;
        }
      }

      const result = await api.checkUpdates(updateFeedUrl.trim() || undefined);
      if (result.error) {
        setFeedback({ type: 'err', text: result.error });
        return;
      }
      if (result.updateAvailable && result.latestVersion) {
        setFeedback({
          type: 'ok',
          text: `يتوفر إصدار جديد v${result.latestVersion} (الإصدار الحالي v${result.currentVersion}).`,
        });
        onUpdateFound?.(result);
      } else {
        setFeedback({
          type: 'ok',
          text: result.releaseNotes || `أنت تستخدم أحدث إصدار بالفعل (v${result.currentVersion}).`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر التحقق من التحديثات.',
      });
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await api.createUser({
        username: newUsername,
        displayName: newDisplay || newUsername,
        password: newPassword,
        role: newRole,
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'تمت إضافة المستخدم بنجاح.' });
      await loadSecurityData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إضافة المستخدم.',
      });
    }
  };

  const handleBackupDb = async () => {
    setFeedback(null);
    try {
      const res = await api.backupDatabase();
      setFeedback({ type: 'ok', text: `تم إنشاء نسخة احتياطية لقاعدة البيانات: ${res.fileName}` });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر النسخ الاحتياطي.',
      });
    }
  };

  const handleCheckIntegrity = async () => {
    setFeedback(null);
    try {
      const res = await api.checkDbIntegrity();
      setFeedback({
        type: res.ok ? 'ok' : 'err',
        text: `فحص سلامة قاعدة البيانات SQLite: ${res.result}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر فحص قاعدة البيانات.',
      });
    }
  };

  const handleDownloadPackage = async () => {
    setDownloading(true);
    setFeedback(null);
    try {
      await api.downloadDesktopPackage();
      setFeedback({
        type: 'ok',
        text: 'تم تجهيز وتنزيل حزمة AITeam-Desktop-Package.zip بنجاح.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تنزيل الحزمة.',
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-950/40 border-emerald-800 text-emerald-200'
              : 'bg-rose-950/50 border-rose-800 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Desktop Installer Package & .exe Builder Card (visible only in web preview, hidden inside installed .exe) */}
      {!window.aiteamDesktop?.isElectron && (
        <section className="bg-[#111827] border border-emerald-500/30 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-3xl">
              <h2 className="text-lg font-semibold text-white">
                نسخة سطح المكتب المستقلة (Windows .exe) وحزمة التثبيت
              </h2>
              <p className="text-sm text-slate-300 mt-1 leading-relaxed">
                نزّل الحزمة المضغوطة الكاملة التي تحتوي على إعداد <span dir="ltr" className="font-mono text-emerald-400">electron-builder</span>،
                وسكربت بناء مثبّت ويندوز المستقل (<span dir="ltr" className="font-mono text-emerald-400">build-windows-exe.bat</span>)
                لإنتاج ملف التثبيت <span dir="ltr" className="font-mono text-emerald-400">AITeam-Setup-{settings?.appVersion || '1.1.1'}.exe</span> الذي يعمل بنقرة واحدة بدون حاجة لتثبيت Node.js عند المستخدمين.
              </p>
            </div>
            <button
              type="button"
              disabled={downloading}
              onClick={handleDownloadPackage}
              className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" />
              <span>{downloading ? 'جارٍ ضغط الحزمة...' : 'تنزيل حزمة البناء والتثبيت (ZIP)'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800/80 text-xs text-slate-300">
            <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded-lg space-y-1">
              <div className="font-medium text-white">البناء المحلي على جهاز Windows</div>
              <p className="text-slate-400 leading-relaxed">
                بعد فك الضغط، شغّل <span dir="ltr" className="font-mono text-emerald-400">build-windows-exe.bat</span> ليتم إنشاء المثبت داخل <span dir="ltr" className="font-mono text-slate-200">release\AITeam-Setup-{settings?.appVersion || '1.1.1'}.exe</span>.
              </p>
            </div>
            <div className="p-3 bg-[#0B0F17] border border-slate-800 rounded-lg space-y-1">
              <div className="font-medium text-white">البناء السحابي التلقائي عبر GitHub Actions</div>
              <p className="text-slate-400 leading-relaxed">
                يحتوي المشروع على <span dir="ltr" className="font-mono text-emerald-400">.github/workflows/build-windows-exe.yml</span> لبناء ونشر ملف <span dir="ltr" className="font-mono text-slate-200">.exe</span> وتحديثاته تلقائياً عند كل إصدار <span dir="ltr" className="font-mono text-slate-200">v*</span>.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Auto-Update Section */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-white">
              التحديثات التلقائية داخل البرنامج
            </h3>
            <span className="text-xs font-mono text-emerald-300 tabular-nums">
              v{settings?.appVersion || '1.0.0'}
            </span>
          </div>

          <button
            type="button"
            disabled={checkingUpdates}
            onClick={handleCheckUpdates}
            className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`} />
            <span>{checkingUpdates ? 'جارٍ الفحص...' : 'التحقق من التحديثات الآن'}</span>
          </button>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          عند فتح البرنامج في نسخة سطح المكتب، يفحص مصدر التحديثات تلقائياً؛ وإذا وُجد إصدار جديد يعرض نافذة موافقة للمستخدم للتحديث أو التأجيل، ثم ينزّل التحديث ويثبته ويطلب إعادة تشغيل التطبيق.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-300">
              مصدر التحديثات (مستودع GitHub بصيغة owner/repo أو رابط HTTPS لملف version.json)
            </span>
            <input
              type="text"
              dir="ltr"
              disabled={!isAdmin}
              value={updateFeedUrl}
              onChange={(e) => setUpdateFeedUrl(e.target.value)}
              placeholder="your-name/AITeam أو https://example.com/version.json"
              className="w-full px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs font-mono text-white placeholder:text-slate-600"
            />
          </label>

          <label className="flex items-center justify-between gap-4 p-3 bg-[#0B0F17] border border-slate-800 rounded-lg cursor-pointer self-end">
            <div>
              <div className="text-xs font-medium text-white">فحص التحديثات تلقائياً عند تشغيل البرنامج</div>
              <div className="text-[11px] text-slate-400">
                تنبيه المستخدم فور فتح التطبيق عند توفر إصدار جديد
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoCheckUpdates}
              disabled={!isAdmin}
              onChange={(e) => setAutoCheckUpdates(e.target.checked)}
              className="w-4 h-4 accent-emerald-500"
            />
          </label>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={handleSaveSettings}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg"
          >
            حفظ إعدادات التحديثات والسير العام
          </button>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* General Settings */}
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-white">الإعدادات العامة وسير العمل</h3>
          </div>

          <label className="flex items-center justify-between gap-4 p-3 bg-[#0B0F17] border border-slate-800 rounded-lg cursor-pointer">
            <div>
              <div className="text-sm font-medium text-white">الموافقة البشرية قبل تعديل الملفات</div>
              <div className="text-xs text-slate-400">
                وضع تعديلات الذكاء الاصطناعي في قائمة المراجعة (Diff) قبل تطبيقها
              </div>
            </div>
            <input
              type="checkbox"
              checked={requireApproval}
              disabled={!isAdmin}
              onChange={(e) => setRequireApproval(e.target.checked)}
              className="w-4 h-4 accent-emerald-500"
            />
          </label>

          <label className="flex items-center justify-between gap-4 p-3 bg-[#0B0F17] border border-slate-800 rounded-lg cursor-pointer">
            <div>
              <div className="text-sm font-medium text-white">نقطة حفظ تلقائية قبل التطبيق</div>
              <div className="text-xs text-slate-400">
                حفظ نسخة احتياطية للمشروع قبل اعتماد أي تعديل جديد
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoCheckpoint}
              disabled={!isAdmin}
              onChange={(e) => setAutoCheckpoint(e.target.checked)}
              className="w-4 h-4 accent-emerald-500"
            />
          </label>

          {isAdmin && (
            <button
              type="button"
              onClick={handleSaveSettings}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg"
            >
              حفظ الإعدادات العامة
            </button>
          )}
        </section>

        {/* Database Maintenance */}
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-white">قاعدة البيانات والنسخ الاحتياطي</h3>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            تعمل المنصة بقاعدة بيانات SQLite محلية تخزّن المستخدمين، المشاريع، المهام، الذاكرة، وسجلات الأداء.
          </p>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleBackupDb}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-lg"
              >
                إنشاء نسخة احتياطية الآن
              </button>
              <button
                type="button"
                onClick={handleCheckIntegrity}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-lg"
              >
                التحقق من سلامة البيانات
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Users & Permissions */}
      {isAdmin && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-400" />
            <h3 className="text-base font-semibold text-white">إدارة المستخدمين والصلاحيات</h3>
          </div>

          <form onSubmit={handleCreateUser} className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              type="text"
              required
              aria-label="اسم المستخدم الجديد"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="اسم المستخدم"
              className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <input
              type="text"
              aria-label="الاسم الظاهر"
              value={newDisplay}
              onChange={(e) => setNewDisplay(e.target.value)}
              placeholder="الاسم الظاهر"
              className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <input
              type="password"
              required
              minLength={6}
              aria-label="كلمة المرور"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="كلمة المرور (6+)"
              className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            />
            <select
              aria-label="الصلاحية"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="px-3 py-2 bg-[#0B0F17] border border-slate-700 rounded-lg text-xs text-white"
            >
              <option value="developer">مطور (Developer)</option>
              <option value="reviewer">مراجع (Reviewer)</option>
              <option value="admin">مدير (Admin)</option>
            </select>
            <button
              type="submit"
              className="flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>إضافة مستخدم</span>
            </button>
          </form>

          <div className="divide-y divide-slate-800">
            {users.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-medium text-white">{u.displayName}</span>{' '}
                  <span className="text-slate-400 font-mono">(@{u.username})</span>
                </div>
                <div className="text-slate-300">
                  الصلاحية: {u.role} · {u.active ? 'نشط' : 'معطل'}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Activity Audit Trail */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5">
        <h3 className="text-base font-semibold text-white mb-3">سجل النشاط والأمان</h3>
        <div className="divide-y divide-slate-800/80 max-h-60 overflow-y-auto text-xs">
          {activities.map((a) => (
            <div key={a.id} className="py-2 flex items-center justify-between gap-4">
              <div className="text-slate-300">
                <span className="font-medium text-white">{a.username}</span> · {a.details}
              </div>
              <div className="font-mono text-slate-500 tabular-nums shrink-0">
                {new Date(a.createdAt).toLocaleString('ar-EG')}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
