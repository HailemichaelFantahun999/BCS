import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import {
  BarChart3, BookOpenCheck, ChevronsUpDown, Database, FileText, Grid3x3,
  LayoutDashboard, Lock, LogOut, Menu, Plus, ReceiptText, X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { useT } from '../i18n';
import { Badge, Button } from './ui';

const NAV = [
  { section: 'Overview', items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true }] },
  {
    section: 'Budget',
    items: [
      { to: '/matrix', label: 'Budget matrix', icon: Grid3x3 },
      { to: '/budget-lines', label: 'Budget lines', icon: BookOpenCheck },
    ],
  },
  {
    section: 'Expenditure',
    items: [
      { to: '/expenses', label: 'Expense ledger', icon: ReceiptText },
    ],
  },
  {
    section: 'Reports',
    items: [
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      { to: '/reports', label: 'Reports & exports', icon: FileText },
    ],
  },
  { section: 'Administration', items: [{ to: '/settings', label: 'Master data', icon: Database }] },
];

const TITLES = {
  '/': ['Dashboard', 'Budget execution at a glance'],
  '/matrix': ['Budget matrix', 'Funding and code allocations by department and RFW'],
  '/budget-lines': ['Budget lines', 'Set up funding and allocations per department and RFW'],
  '/expenses': ['Expense ledger', 'All recorded payments'],
  '/analytics': ['Analytics', 'Utilisation by source, category, department and code'],
  '/reports': ['Reports & exports', 'PDF reports and Excel workbooks'],
  '/settings': ['Master data', 'Fiscal years, departments, RFW codes, budget codes and funding sources'],
};

function LanguageSwitch({ dark }) {
  const { lang, setLang } = useT();
  return (
    <div className={clsx('inline-flex rounded-lg p-0.5 text-xs font-medium', dark ? 'bg-white/10' : 'bg-slate-100')}>
      {[['en', 'EN'], ['am', 'አማ']].map(([code, label]) => (
        <button
          key={code}
          onClick={() => setLang(code)}
          className={clsx('rounded-md px-2.5 py-1 transition-colors',
            lang === code
              ? (dark ? 'bg-white text-brand-950' : 'bg-white text-slate-900 shadow-xs')
              : (dark ? 'text-slate-300 hover:text-white' : 'text-slate-500 hover:text-slate-800'))}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
export { LanguageSwitch };

function Sidebar({ onNavigate }) {
  const { user, logout, can } = useAuth();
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
          <div className="text-[11px] text-slate-400">{t('Expenditure Management')}</div>
        </div>
      </div>

      <nav className="scroll-thin flex-1 space-y-6 overflow-y-auto px-3 py-2">
        {NAV.map((group) => (
          <div key={group.section}>
            <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{t(group.section)}</div>
            <ul className="space-y-0.5">
              {group.items.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    end={end}
                    onClick={onNavigate}
                    className={({ isActive }) => clsx(
                      'group flex items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                      isActive ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="flex-1">{t(label)}</span>
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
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

function ScopeSelect({ label, value, onChange, children }) {
  return (
    <label className="relative flex h-9 items-center rounded-lg bg-white pl-3 pr-8 text-sm shadow-xs ring-1 ring-inset ring-slate-300 focus-within:ring-2 focus-within:ring-brand-600">
      <span className="mr-2 whitespace-nowrap text-xs text-slate-500">{label}</span>
      <select value={value} onChange={onChange} className="max-w-[11rem] appearance-none truncate bg-transparent font-medium text-slate-900 focus:outline-none">
        {children}
      </select>
      <ChevronsUpDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-slate-400" />
    </label>
  );
}

export default function Layout() {
  const { can } = useAuth();
  const { fiscalYears, agencies, rfws, scope, setScope, fiscalYear, openExpense } = useApp();
  const { t } = useT();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();
  const [title, subtitle] = TITLES[pathname] || ['', ''];
  const showScope = pathname !== '/settings';

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 lg:block"><div className="fixed inset-y-0 w-64"><Sidebar /></div></aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="relative h-full w-64">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
            <button className="absolute right-[-44px] top-4 rounded-md bg-white p-1.5" onClick={() => setMobileOpen(false)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <button className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)}>
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-lg font-semibold text-slate-900">{t(title)}</h1>
                {fiscalYear?.is_closed && showScope && <Badge tone="warning"><Lock className="h-3 w-3" /> {t('Closed year')}</Badge>}
              </div>
              <p className="hidden truncate text-xs text-slate-500 sm:block">{t(subtitle)}</p>
            </div>

            {showScope && (
              <div className="flex flex-wrap items-center gap-2">
                <ScopeSelect label={t('Fiscal year')} value={scope.fiscalYear ?? ''} onChange={(e) => setScope({ fiscalYear: Number(e.target.value) })}>
                  {fiscalYears.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </ScopeSelect>
                <ScopeSelect label={t('Department')} value={scope.agency} onChange={(e) => setScope({ agency: e.target.value })}>
                  <option value="">{t('All departments')}</option>
                  {agencies.map((a) => <option key={a.id} value={a.id}>{a.code}</option>)}
                </ScopeSelect>
                <ScopeSelect label="RFW" value={scope.rfw} onChange={(e) => setScope({ rfw: e.target.value })}>
                  <option value="">{t('All RFW codes')}</option>
                  {rfws.map((r) => <option key={r.id} value={r.id}>{r.code}</option>)}
                </ScopeSelect>
              </div>
            )}

            {can.record && (
              <Button icon={Plus} onClick={() => openExpense()} disabled={fiscalYear?.is_closed}>{t('Record expense')}</Button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
