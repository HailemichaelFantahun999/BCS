import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import clsx from 'clsx';
import { Building2, ExternalLink, LogOut, Menu, ShieldCheck, Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import { LanguageSwitch } from './Layout';

/** Shell for the administrator: user accounts and system settings only — no budget pages. */
function AdminSidebar({ onNavigate }) {
  const { user, logout } = useAuth();
  const { t } = useT();
  const initials = (user?.full_name || user?.username || '?').split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();

  return (
    <div className="flex h-full flex-col bg-brand-950 text-slate-300">
      <div className="flex items-center gap-3 px-5 py-5">
        <div className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg bg-white p-1 shadow-sm">
          <img src="/ahri-logo.png" alt="AHRI" className="h-full w-full object-contain" />
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold text-white">{t('Budget Control')}</div>
          <div className="text-[11px] text-slate-400">{t('System administration')}</div>
        </div>
      </div>

      <nav className="flex-1 space-y-6 px-3 py-2">
        <div>
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t('Administration')}</div>
          <ul className="space-y-0.5">
            <li>
              <NavLink
                to="/"
                end
                onClick={onNavigate}
                className={({ isActive }) => clsx(
                  'flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                  isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100',
                )}
              >
                <Users className="h-4 w-4 shrink-0" /> {t('Users & access')}
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/departments"
                onClick={onNavigate}
                className={({ isActive }) => clsx(
                  'flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                  isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100',
                )}
              >
                <Building2 className="h-4 w-4 shrink-0" /> {t('Departments')}
              </NavLink>
            </li>
            <li>
              <a
                href="/admin/"
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium text-slate-400 transition-colors hover:bg-white/5 hover:text-slate-100"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span className="flex-1">{t('System settings')}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </li>
          </ul>
        </div>
      </nav>

      <div className="space-y-2 border-t border-white/10 p-3">
        <div className="px-2"><LanguageSwitch dark /></div>
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{initials}</div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-medium text-white">{user?.full_name}</div>
            <div className="truncate text-[11px] text-slate-400">{t(user?.role_label || '')}</div>
          </div>
          <button onClick={logout} title={t('Sign out')} className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AdminLayout() {
  const { t } = useT();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 lg:block"><div className="fixed inset-y-0 w-64"><AdminSidebar /></div></aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="relative h-full w-64">
            <AdminSidebar onNavigate={() => setMobileOpen(false)} />
            <button className="absolute right-[-44px] top-4 rounded-md bg-white p-1.5" onClick={() => setMobileOpen(false)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
          <div className="flex items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <button className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)}>
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-lg font-semibold text-slate-900">{t('Users & access')}</h1>
              <p className="hidden truncate text-xs text-slate-500 sm:block">{t('Create accounts, assign roles and reset passwords')}</p>
            </div>
          </div>
        </header>
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
