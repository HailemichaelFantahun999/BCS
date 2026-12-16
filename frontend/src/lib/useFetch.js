import { useEffect, useState } from 'react';
import api, { errorMessage } from './api';

/** GET `url` with `params`, re-running when the params, url or `deps` change. */
export default function useFetch(url, params, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const key = JSON.stringify(params);

  useEffect(() => {
    if (!url) return undefined;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: '' }));
    api.get(url, { params })
      .then((r) => !cancelled && setState({ data: r.data, loading: false, error: '' }))
      .catch((e) => !cancelled && setState({ data: null, loading: false, error: errorMessage(e) }));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, key, ...deps]);

  return state;
}
