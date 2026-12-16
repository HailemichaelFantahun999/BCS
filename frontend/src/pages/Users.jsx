import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { Eye, EyeOff, KeyRound, Pencil, Search, UserPlus, Users as UsersIcon } from 'lucide-react';
import api, { errorMessage, fieldErrors } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useT } from '../i18n';
import {
  Alert, Badge, Button, Card, Checkbox, Drawer, EmptyState, Field, Input, Select, Spinner, Td, Th, useToast,
} from '../components/ui';

const ROLES = [
  { value: 'budget_manager', label: 'Budget Manager', hint: 'Sets up budgets, allocations and master data' },
  { value: 'finance_officer', label: 'Finance Officer', hint: 'Records expenses' },
  { value: 'viewer', label: 'Viewer', hint: 'Read-only access to budgets and reports' },
  { value: 'admin', label: 'Administrator', hint: 'Manages user accounts and system settings only — no budget access' },
];
const ROLE_TONE = { admin: 'danger', budget_manager: 'brand', finance_officer: 'success', viewer: 'neutral' };

function formatDate(value) {
  if (!value) return null;
  return new Date(value).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function PasswordInput({ value, onChange, invalid, autoComplete = 'new-password' }) {
  const { t } = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={onChange} invalid={invalid} className="pr-10" />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? t('Hide password') : t('Show password')}
        title={show ? t('Hide password') : t('Show password')}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-700"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ create / edit */

const EMPTY = { username: '', first_name: '', last_name: '', email: '', role: 'finance_officer', is_active: true, password: '' };

function UserDrawer({ open, user, onClose, onSaved }) {
  const { t } = useT();
  const { user: me } = useAuth();
  const notify = useToast();
  const isNew = !user;
  const isSelf = user && me && user.id === me.id;
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(user ? { ...EMPTY, ...user, password: '' } : EMPTY);
    setErrors({}); setError('');
  }, [open, user]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e?.preventDefault();
    setSaving(true); setErrors({}); setError('');
    const { username, first_name, last_name, email, role, is_active, password } = form;
    const payload = { first_name, last_name, email, role, is_active };
    try {
      if (isNew) await api.post('/users/', { ...payload, username, password });
      else await api.patch(`/users/${user.id}/`, payload);
      notify(isNew ? t('User created') : t('User updated'));
      onSaved();
      onClose();
    } catch (err) {
      const fe = fieldErrors(err);
      setErrors(fe);
      if (!Object.keys(fe).some((k) => k in EMPTY)) setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const roleHint = ROLES.find((r) => r.value === form.role)?.hint;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={isNew ? t('New user') : t('Edit user')}
      subtitle={isNew ? t('Create an account and choose what the person can do.') : user?.username}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
        <Button loading={saving} onClick={save}>{isNew ? t('Create user') : t('Save changes')}</Button>
      </>}
    >
      <form onSubmit={save} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        {isNew && (
          <Field label={t('Username')} required error={errors.username}>
            <Input autoFocus autoComplete="off" value={form.username} onChange={set('username')} invalid={!!errors.username} />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('First name')} error={errors.first_name}>
            <Input value={form.first_name} onChange={set('first_name')} />
          </Field>
          <Field label={t('Last name')} error={errors.last_name}>
            <Input value={form.last_name} onChange={set('last_name')} />
          </Field>
        </div>
        <Field label={t('Email')} error={errors.email}>
          <Input type="email" value={form.email} onChange={set('email')} invalid={!!errors.email} />
        </Field>
        <Field label={t('Role')} required error={errors.role} hint={roleHint && t(roleHint)}>
          <Select value={form.role} onChange={set('role')} disabled={isSelf}>
            {ROLES.map((r) => <option key={r.value} value={r.value}>{t(r.label)}</option>)}
          </Select>
        </Field>
        {isNew && (
          <Field label={t('Password')} required error={errors.password} hint={!errors.password && t('At least 8 characters; avoid common or name-based passwords.')}>
            <PasswordInput value={form.password} onChange={set('password')} invalid={!!errors.password} />
          </Field>
        )}
        {!isSelf && (
          <div className="rounded-lg bg-slate-50 px-3 py-2.5">
            <Checkbox label={t('Account is active (can sign in)')} checked={form.is_active} onChange={set('is_active')} />
          </div>
        )}
        <button type="submit" className="hidden" />
      </form>
    </Drawer>
  );
}

/* ------------------------------------------------------------------ reset password */

function ResetPasswordDrawer({ user, onClose }) {
  const { t } = useT();
  const notify = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { setPassword(''); setConfirm(''); setError(''); }, [user]);

  const save = async (e) => {
    e?.preventDefault();
    if (password !== confirm) { setError(t('The two passwords do not match.')); return; }
    setSaving(true); setError('');
    try {
      await api.post(`/users/${user.id}/reset-password/`, { password });
      notify(t('Password reset for {name}', { name: user.full_name }));
      onClose();
    } catch (err) {
      setError(fieldErrors(err).password || errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={!!user}
      onClose={onClose}
      title={t('Reset password')}
      subtitle={user && `${user.full_name} · ${user.username}`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
        <Button icon={KeyRound} loading={saving} disabled={!password || !confirm} onClick={save}>{t('Set new password')}</Button>
      </>}
    >
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-slate-600">{t('Choose a new password and share it with the user securely. They can sign in with it immediately.')}</p>
        {error && <Alert>{error}</Alert>}
        <Field label={t('New password')} required hint={t('At least 8 characters; avoid common or name-based passwords.')}>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('Confirm new password')} required>
          <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Drawer>
  );
}

/* ------------------------------------------------------------------ page */

export default function Users() {
  const { t } = useT();
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [editing, setEditing] = useState(null); // null = closed, {} = new, user = edit
  const [resetting, setResetting] = useState(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get('/users/');
      setUsers(r.data); setLoadError('');
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (users || []).filter((u) => (!roleFilter || u.role === roleFilter)
      && (!q || [u.username, u.full_name, u.email].some((v) => (v || '').toLowerCase().includes(q))));
  }, [users, query, roleFilter]);

  const counts = useMemo(() => {
    const c = { total: users?.length || 0, active: 0 };
    (users || []).forEach((u) => { c[u.role] = (c[u.role] || 0) + 1; if (u.is_active) c.active += 1; });
    return c;
  }, [users]);

  if (loadError) return <Alert>{loadError}</Alert>;
  if (!users) return <Spinner />;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          [t('Total accounts'), counts.total],
          [t('Active'), counts.active],
          [t('Budget managers'), counts.budget_manager || 0],
          [t('Finance officers'), counts.finance_officer || 0],
        ].map(([label, value]) => (
          <Card key={label} className="px-4 py-3">
            <div className="text-xs text-slate-500">{label}</div>
            <div className="num mt-1 text-xl font-semibold text-slate-900">{value}</div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input className="flex-1 pl-9" placeholder={t('Search name, username or email')} value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <Select className="w-48" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">{t('All roles')}</option>
            {ROLES.map((r) => <option key={r.value} value={r.value}>{t(r.label)}</option>)}
          </Select>
          <Button icon={UserPlus} onClick={() => setEditing({})}>{t('New user')}</Button>
        </div>

        {filtered.length === 0 ? (
          <EmptyState icon={UsersIcon} title={t('No users found')} message={query || roleFilter ? t('Try a different search or role.') : undefined} />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-100">
              <thead className="bg-slate-50/70">
                <tr>
                  <Th>{t('User')}</Th>
                  <Th>{t('Role')}</Th>
                  <Th>{t('Status')}</Th>
                  <Th>{t('Last sign-in')}</Th>
                  <Th align="right"><span className="sr-only">{t('Actions')}</span></Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((u) => (
                  <tr key={u.id} className={clsx('hover:bg-slate-50/70', !u.is_active && 'opacity-60')}>
                    <Td>
                      <div className="font-medium text-slate-900">
                        {u.full_name}
                        {me?.id === u.id && <span className="ml-2 text-xs font-normal text-slate-400">({t('you')})</span>}
                      </div>
                      <div className="text-xs text-slate-500">{u.username}{u.email && ` · ${u.email}`}</div>
                    </Td>
                    <Td><Badge tone={ROLE_TONE[u.role]}>{t(u.role_label)}</Badge></Td>
                    <Td>
                      {u.is_active
                        ? <Badge tone="success">{t('Active')}</Badge>
                        : <Badge tone="neutral">{t('Deactivated')}</Badge>}
                    </Td>
                    <Td className="whitespace-nowrap text-slate-600">{formatDate(u.last_login) || <span className="text-slate-400">{t('Never')}</span>}</Td>
                    <Td align="right">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="secondary" icon={KeyRound} onClick={() => setResetting(u)}>{t('Reset password')}</Button>
                        <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(u)} aria-label={t('Edit')} title={t('Edit')} />
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <UserDrawer open={editing !== null} user={editing?.id ? editing : null} onClose={() => setEditing(null)} onSaved={load} />
      <ResetPasswordDrawer user={resetting} onClose={() => setResetting(null)} />
    </div>
  );
}
