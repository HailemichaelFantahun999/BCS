import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import { LanguageProvider } from './i18n';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppProvider } from './context/AppContext';
import { Spinner, ToastProvider } from './components/ui';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Matrix from './pages/Matrix';
import BudgetLines from './pages/BudgetLines';
import Ledger from './pages/Ledger';
import Analytics from './pages/Analytics';
import Reports from './pages/Reports';
import MasterData from './pages/MasterData';
import AdminLayout from './components/AdminLayout';
import Users from './pages/Users';
import Departments from './pages/Departments';

function App() {
  const { user, ready } = useAuth();
  if (!ready) return <Spinner />;
  if (!user) return <Login />;
  // Administrators manage users and system settings only; they never see budget pages.
  if (user.role === 'admin') {
    return (
      <Routes>
        <Route element={<AdminLayout />}>
          <Route index element={<Users />} />
          <Route path="departments" element={<Departments />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    );
  }
  return (
    <AppProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="matrix" element={<Matrix />} />
          <Route path="budget-lines" element={<BudgetLines />} />
          <Route path="expenses" element={<Ledger />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<MasterData />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AppProvider>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <LanguageProvider>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </LanguageProvider>
  </StrictMode>,
);
