import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle } from 'lucide-react';
import { useT } from '../i18n';

/* ------------------------------------------------------------------ Button */
const buttonVariants = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 shadow-sm disabled:bg-brand-300',
  secondary: 'bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 shadow-sm',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  danger: 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm',
  'danger-ghost': 'text-rose-600 hover:bg-rose-50',
};
const buttonSizes = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-sm gap-2',
  icon: 'h-8 w-8 justify-center',
};

export function Button({ variant = 'primary', size = 'md', loading, icon: Icon, className, children, ...props }) {
  return (
    <button
      className={clsx(
        'inline-flex items-center rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-not-allowed disabled:opacity-60',
        buttonVariants[variant], buttonSizes[size], className,
      )}
      disabled={loading || props.disabled}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : Icon && <Icon className="h-4 w-4 shrink-0" />}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ Card */
export function Card({ className, children }) {
  return <div className={clsx('rounded-xl border border-slate-200 bg-white shadow-xs', className)}>{children}</div>;
}

export function CardHeader({ title, subtitle, actions, className }) {
  return (
    <div className={clsx('flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4', className)}>
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ Badge */
const badgeTones = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  brand: 'bg-brand-50 text-brand-800 ring-brand-200',
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-rose-50 text-rose-700 ring-rose-200',
};
export function Badge({ tone = 'neutral', className, children }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', badgeTones[tone], className)}>
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ Progress */
const barTones = { success: 'bg-emerald-500', warning: 'bg-amber-500', danger: 'bg-rose-500', brand: 'bg-brand-600' };
export function Progress({ value, tone = 'brand', className }) {
  return (
    <div className={clsx('h-1.5 w-full overflow-hidden rounded-full bg-slate-100', className)}>
      <div className={clsx('h-full rounded-full transition-all', barTones[tone])} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ Form controls */
const controlBase =
  'block rounded-lg border-0 bg-white text-sm text-slate-900 shadow-xs ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-inset focus:ring-brand-600 disabled:bg-slate-50 disabled:text-slate-500';

export function Field({ label, hint, error, required, children, className }) {
  return (
    <label className={clsx('block', className)}>
      {label && (
        <span className="mb-1.5 block text-xs font-medium text-slate-700">
          {label}{required && <span className="text-rose-500"> *</span>}
        </span>
      )}
      {children}
      {error ? <span className="mt-1 block text-xs text-rose-600">{error}</span>
        : hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

// Full width unless the caller sets its own width class.
const widthOf = (className) => (/(^|\s)(w-|max-w-|min-w-|flex-1)/.test(className || '') ? '' : 'w-full');

export function Input({ className, invalid, ...props }) {
  return <input className={clsx(controlBase, widthOf(className), 'h-9 px-3', invalid && 'ring-rose-400', className)} {...props} />;
}

export function Textarea({ className, ...props }) {
  return <textarea className={clsx(controlBase, 'w-full px-3 py-2', className)} {...props} />;
}

export function Select({ className, invalid, children, ...props }) {
  return (
    <select className={clsx(controlBase, widthOf(className), 'h-9 pl-3 pr-8', invalid && 'ring-rose-400', className)} {...props}>
      {children}
    </select>
  );
}

export function Checkbox({ label, ...props }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-700 focus:ring-brand-600" {...props} />
      {label}
    </label>
  );
}

/* ------------------------------------------------------------------ Drawer (slide-over) */
export function Drawer({ open, onClose, title, subtitle, children, footer, width = 'max-w-lg' }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="animate-fade-in absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose} />
      <div className={clsx('animate-slide-in relative flex h-full w-full flex-col bg-white shadow-2xl', width)}>
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Confirm dialog */
export function ConfirmDialog({ open, title, message, confirmLabel, onConfirm, onCancel, loading, tone: dialogTone = 'danger' }) {
  const { t } = useT();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="animate-fade-in absolute inset-0 bg-slate-900/40" onClick={onCancel} />
      <div className="relative w-full max-w-sm rounded-xl bg-white p-5 shadow-2xl">
        <div className="flex gap-3">
          <div className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', dialogTone === 'danger' ? 'bg-rose-100' : 'bg-brand-100')}>
            {dialogTone === 'danger' ? <AlertTriangle className="h-4 w-4 text-rose-600" /> : <CheckCircle2 className="h-4 w-4 text-brand-700" />}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <p className="mt-1 text-sm text-slate-600">{message}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>{t('Cancel')}</Button>
          <Button variant={dialogTone === 'danger' ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel || t('Delete')}</Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ States */
export function Spinner({ label }) {
  const lang = useT();
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" /> {label || (lang ? lang.t('Loading…') : 'Loading…')}
    </div>
  );
}

export function EmptyState({ icon: Icon = Info, title, message, action }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100">
        <Icon className="h-5 w-5 text-slate-500" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-slate-900">{title}</h3>
      {message && <p className="mt-1 max-w-sm text-sm text-slate-500">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Alert({ tone = 'danger', children }) {
  const styles = {
    danger: 'bg-rose-50 text-rose-800 ring-rose-200',
    warning: 'bg-amber-50 text-amber-800 ring-amber-200',
    info: 'bg-brand-50 text-brand-900 ring-brand-200',
  };
  const Icon = tone === 'danger' ? XCircle : tone === 'warning' ? AlertTriangle : Info;
  return (
    <div className={clsx('flex gap-2 rounded-lg px-3 py-2.5 text-sm ring-1 ring-inset', styles[tone])}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ Table helpers */
export function Th({ className, align = 'left', children, ...props }) {
  return (
    <th
      className={clsx('whitespace-nowrap px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500',
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left', className)}
      {...props}
    >
      {children}
    </th>
  );
}

export function Td({ className, align = 'left', children, ...props }) {
  return (
    <td className={clsx('px-4 py-3 text-sm', align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left', className)} {...props}>
      {children}
    </td>
  );
}

/* ------------------------------------------------------------------ Toasts */
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const notify = useCallback((message, tone = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <div key={t.id} className="animate-toast-in pointer-events-auto flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm shadow-lg">
            {t.tone === 'error'
              ? <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />}
            <span className="text-slate-700">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ------------------------------------------------------------------ Tabs */
export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="border-b border-slate-200">
      <nav className="-mb-px flex gap-6 overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.value}
            onClick={() => onChange(tab.value)}
            className={clsx('flex items-center gap-2 whitespace-nowrap border-b-2 px-1 pb-3 text-sm font-medium transition-colors',
              value === tab.value ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700')}
          >
            {tab.icon && <tab.icon className="h-4 w-4" />} {tab.label}
            {tab.count != null && (
              <span className={clsx('rounded-full px-1.5 py-0.5 text-[10px]', value === tab.value ? 'bg-brand-50 text-brand-800' : 'bg-slate-100 text-slate-500')}>{tab.count}</span>
            )}
          </button>
        ))}
      </nav>
    </div>
  );
}
