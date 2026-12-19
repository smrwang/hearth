import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { App } from './App';
import { IS_NATIVE_SHELL } from './lib/api';
import { initTheme } from './lib/theme';
import { AuthProvider } from './context/AuthContext';
import { ToastHost } from './components/ToastHost';
import {
  QUERY_CACHE_BUSTER,
  QUERY_CACHE_MAX_AGE,
  queryPersister,
  shouldDehydrateQuery,
} from './lib/queryPersister';
import './styles.css';

initTheme();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30 * 1000,
      refetchOnWindowFocus: false,
    },
  },
});

const basename = IS_NATIVE_SHELL ? '/' : import.meta.env.BASE_URL.replace(/\/+$/, '') || '/';
const Router = IS_NATIVE_SHELL ? HashRouter : BrowserRouter;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: queryPersister,
        maxAge: QUERY_CACHE_MAX_AGE,
        buster: QUERY_CACHE_BUSTER,
        dehydrateOptions: { shouldDehydrateQuery },
      }}
    >
      <Router basename={basename}>
        <AuthProvider>
          <App />
          <ToastHost />
        </AuthProvider>
      </Router>
    </PersistQueryClientProvider>
  </StrictMode>,
);
