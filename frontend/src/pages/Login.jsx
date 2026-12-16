import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import { errorMessage } from '../lib/api';
import { Alert, Button, Field, Input } from '../components/ui';
import { LanguageSwitch } from '../components/Layout';

export default function Login() {
  const { login } = useAuth();
  const { t } = useT();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true); setError('');
    try {
      await login(username, password);
    } catch (err) {
      setError(err?.response?.status === 401 ? t('Incorrect username or password.') : errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative flex min-h-full items-center justify-center bg-slate-50 px-4 py-12">
      <div className="absolute right-6 top-6"><LanguageSwitch /></div>

      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <img src="/ahri-logo.png" alt="Armauer Hansen Research Institute" className="h-24 w-auto object-contain" />
          <div className="mt-4 text-lg font-semibold text-slate-900">{t('Budget Control System')}</div>
          <div className="text-sm text-slate-500">{t('Expenditure Management')}</div>
        </div>

        <div className="mt-8 rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200 sm:p-8">
          <h1 className="text-xl font-semibold text-slate-900">{t('Sign in')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('Use your organisation account to continue.')}</p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            {error && <Alert>{error}</Alert>}
            <Field label={t('Username')}>
              <Input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
            </Field>
            <Field label={t('Password')}>
              <div className="relative">
                <Input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pr-10"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t('Hide password') : t('Show password')}
                  title={showPassword ? t('Hide password') : t('Show password')}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>
            <Button type="submit" loading={loading} className="w-full justify-center">{t('Sign in')}</Button>
          </form>
        </div>

        <div className="mt-6 text-center text-xs text-slate-400">© {new Date().getFullYear()} Armauer Hansen Research Institute</div>
      </div>
    </div>
  );
}
