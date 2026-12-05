import React, { useEffect, useState } from 'react';
import { Lock, LogIn, ShieldCheck, UserPlus } from 'lucide-react';
import { api, setAuthToken } from '../lib/api';
import type { User } from '../shared/types';

const REMEMBERED_USER_KEY = 'aiteam_remembered_username';

interface AuthScreenProps {
  needsBootstrap: boolean;
  onAuthenticated: (user: User) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsBootstrap,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState(needsBootstrap ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsBootstrap ? 'مدير المنصة' : '');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (needsBootstrap) return;
    try {
      const saved = localStorage.getItem(REMEMBERED_USER_KEY);
      if (saved) {
        setUsername(saved);
        setRememberMe(true);
      }
    } catch {
      // ignore storage error
    }
  }, [needsBootstrap]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const cleanUser = username.trim();
      const res = needsBootstrap
        ? await api.bootstrapAdmin({ username: cleanUser, displayName, password })
        : await api.login({ username: cleanUser, password });

      try {
        if (rememberMe && cleanUser) {
          localStorage.setItem(REMEMBERED_USER_KEY, cleanUser);
        } else {
          localStorage.removeItem(REMEMBERED_USER_KEY);
        }
      } catch {
        // ignore storage error
      }

      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إتمام المصادقة.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-[#111827] border border-slate-800 rounded-xl p-8">
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              {needsBootstrap ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">AITeam</h1>
              <p className="text-xs text-slate-400">
                منصة إدارة وتطوير المشاريع بفريق الذكاء الاصطناعي
              </p>
            </div>
          </div>
          <h2 className="text-lg font-semibold text-slate-100 mt-4">
            {needsBootstrap ? 'إعداد حساب المدير الأول' : 'تسجيل الدخول إلى مساحة العمل'}
          </h2>
          <p className="text-sm text-slate-400 mt-1 leading-relaxed">
            {needsBootstrap
              ? 'هذه المرة الأولى لتشغيل المنصة محلياً. أنشئ حساب المدير لحماية المشاريع ومفاتيح المزودين.'
              : 'أدخل بيانات حسابك للوصول إلى المشاريع وفريق الوكلاء.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-username" className="block text-sm font-medium text-slate-300 mb-1.5">
              اسم المستخدم
            </label>
            <input
              id="auth-username"
              type="text"
              required
              minLength={3}
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={needsBootstrap ? 'مثال: admin' : 'أدخل اسم المستخدم'}
              className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          {needsBootstrap && (
            <div>
              <label htmlFor="auth-display" className="block text-sm font-medium text-slate-300 mb-1.5">
                الاسم الظاهر
              </label>
              <input
                id="auth-display"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="مثال: مدير المنصة"
                className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-password" className="block text-sm font-medium text-slate-300 mb-1.5">
              كلمة المرور
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="6 أحرف على الأقل"
              className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 accent-emerald-500 rounded"
            />
            <span>تذكرني (حفظ اسم المستخدم للدخول السريع)</span>
          </label>

          {error && (
            <div
              role="alert"
              className="p-3 bg-rose-950/60 border border-rose-800 rounded-lg text-sm text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-medium text-sm rounded-lg transition-colors whitespace-nowrap"
          >
            {needsBootstrap ? <UserPlus className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
            <span>
              {loading
                ? 'جارٍ التحقق...'
                : needsBootstrap
                  ? 'تأسيس حساب المدير والدخول'
                  : 'تسجيل الدخول'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};
