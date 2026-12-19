import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function normalizeBase(value: string | undefined) {
  const raw = (value || '/').trim();
  if (!raw || raw === '/') return '/';
  return `${raw.startsWith('/') ? raw : `/${raw}`}`.replace(/\/+$/, '') + '/';
}

export default defineConfig(() => ({
  // 部署到子路径时：VITE_BASE=/hearth/ npm run build（默认 /）
  base: normalizeBase(process.env.VITE_BASE),
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
  },
  preview: {
    port: 4173,
    host: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
}));
