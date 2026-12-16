import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api from '../lib/api';
import ExpenseDrawer from '../components/ExpenseDrawer';

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

const SCOPE_KEY = 'bcs.scope';
const readScope = () => {
  try { return JSON.parse(localStorage.getItem(SCOPE_KEY)) || {}; } catch { return {}; }
};

/**
 * Reference data (fiscal years, agencies, RFWs, codes, sources), the global
 * scope selected in the top bar, budget lines of the selected year (with what is
 * left on each code and source), and the shared "record expense" drawer.
 */
export function AppProvider({ children }) {
  const [ref, setRef] = useState({ fiscalYears: [], agencies: [], rfws: [], budgetCodes: [], fundingSources: [] });
  const [refLoaded, setRefLoaded] = useState(false);
  const [scope, setScopeState] = useState(() => ({ fiscalYear: null, agency: '', rfw: '', ...readScope() }));
  const [lines, setLines] = useState([]);
  const [version, setVersion] = useState(0);
  const [expenseDrawer, setExpenseDrawer] = useState({ open: false, expense: null, preset: null });

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  const loadReference = useCallback(async () => {
    const [fy, ag, rfw, codes, sources] = await Promise.all([
      api.get('/fiscal-years/'), api.get('/agencies/'), api.get('/rfws/'),
      api.get('/budget-codes/'), api.get('/funding-sources/'),
    ]);
    setRef({ fiscalYears: fy.data, agencies: ag.data, rfws: rfw.data, budgetCodes: codes.data, fundingSources: sources.data });
    setRefLoaded(true);
    setScopeState((s) => {
      const valid = fy.data.some((f) => f.id === s.fiscalYear);
      const fallback = fy.data.find((f) => f.is_active) || fy.data[0];
      return valid ? s : { ...s, fiscalYear: fallback?.id ?? null };
    });
  }, []);

  useEffect(() => { loadReference(); }, [loadReference]);

  const setScope = useCallback((patch) => {
    setScopeState((s) => {
      const next = { ...s, ...patch };
      try { localStorage.setItem(SCOPE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!scope.fiscalYear) { setLines([]); return; }
    const params = { fiscal_year: scope.fiscalYear };
    api.get('/budget-lines/', { params }).then((r) => setLines(r.data));
  }, [scope.fiscalYear, version]);

  /** Query params for report/list endpoints honouring the global scope. */
  const scopeParams = useMemo(() => {
    const p = { fiscal_year: scope.fiscalYear };
    if (scope.agency) p.agency = scope.agency;
    if (scope.rfw) p.rfw = scope.rfw;
    return p;
  }, [scope]);

  const fiscalYear = ref.fiscalYears.find((f) => f.id === scope.fiscalYear) || null;

  const openExpense = useCallback((expense = null, preset = null) => {
    setExpenseDrawer({ open: true, expense, preset });
  }, []);

  const value = useMemo(() => ({
    ...ref, refLoaded, reloadReference: loadReference,
    scope, setScope, scopeParams, fiscalYear,
    lines, version, refresh, openExpense,
  }), [ref, refLoaded, loadReference, scope, setScope, scopeParams, fiscalYear, lines, version, refresh, openExpense]);

  return (
    <AppContext.Provider value={value}>
      {children}
      <ExpenseDrawer {...expenseDrawer} onClose={() => setExpenseDrawer({ open: false, expense: null, preset: null })} />
    </AppContext.Provider>
  );
}
