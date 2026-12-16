import axios from 'axios';

const ACCESS = 'bcs.access';
const REFRESH = 'bcs.refresh';

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

export const tokens = {
  get access() { return store.get(ACCESS); },
  get refresh() { return store.get(REFRESH); },
  save({ access, refresh }) {
    if (access) store.set(ACCESS, access);
    if (refresh) store.set(REFRESH, refresh);
  },
  clear() { store.remove(ACCESS); store.remove(REFRESH); },
};

const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use((config) => {
  const access = tokens.access;
  if (access) config.headers.Authorization = `Bearer ${access}`;
  return config;
});

let refreshing = null;

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const isAuthCall = original?.url?.startsWith('/auth/token');
    if (error.response?.status === 401 && !original._retry && !isAuthCall && tokens.refresh) {
      original._retry = true;
      try {
        refreshing ??= axios
          .post('/api/auth/token/refresh/', { refresh: tokens.refresh })
          .then((r) => tokens.save(r.data))
          .finally(() => { refreshing = null; });
        await refreshing;
        return api(original);
      } catch {
        tokens.clear();
        window.dispatchEvent(new Event('bcs:logout'));
      }
    }
    return Promise.reject(error);
  },
);

/** Flatten a DRF error payload into one readable message. */
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  const data = err?.response?.data;
  if (!data) return err?.message || fallback;
  if (typeof data === 'string') return fallback;
  if (data.detail) return data.detail;
  const parts = [];
  const walk = (value, key) => {
    if (Array.isArray(value)) value.forEach((v) => walk(v, key));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => walk(v, k));
    else if (value) parts.push(key && key !== 'non_field_errors' ? `${key.replaceAll('_', ' ')}: ${value}` : String(value));
  };
  walk(data);
  return parts.join(' ') || fallback;
}

/** Return field-level errors from a DRF 400 response, e.g. { amount: "…" }. */
export function fieldErrors(err) {
  const data = err?.response?.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const out = {};
  for (const [k, v] of Object.entries(data)) out[k] = Array.isArray(v) ? v.join(' ') : String(v);
  return out;
}

export async function downloadFile(url, params, filename) {
  const res = await api.get(url, { params, responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export default api;
