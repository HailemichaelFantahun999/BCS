import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api, { tokens } from '../lib/api';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const loadMe = useCallback(async () => {
    const { data } = await api.get('/auth/me/');
    setUser(data);
    return data;
  }, []);

  useEffect(() => {
    if (!tokens.access) { setReady(true); return; }
    loadMe().catch(() => tokens.clear()).finally(() => setReady(true));
  }, [loadMe]);

  useEffect(() => {
    const onLogout = () => setUser(null);
    window.addEventListener('bcs:logout', onLogout);
    return () => window.removeEventListener('bcs:logout', onLogout);
  }, []);

  const login = useCallback(async (username, password) => {
    const { data } = await api.post('/auth/token/', { username, password });
    tokens.save(data);
    return loadMe();
  }, [loadMe]);

  const logout = useCallback(() => { tokens.clear(); setUser(null); }, []);

  const value = useMemo(() => {
    const role = user?.role;
    return {
      user, ready, login, logout,
      can: {
        manage: role === 'budget_manager',
        record: role === 'budget_manager' || role === 'finance_officer',
        admin: role === 'admin',
      },
    };
  }, [user, ready, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
