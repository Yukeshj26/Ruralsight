/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Dev: Vite on http://127.0.0.1:5173 proxies /api to FastAPI on http://127.0.0.1:8000.
// Prod: `npm run build` writes web/dist, which FastAPI serves itself.
const API_TARGET = process.env.RURAL_SIGHT_API_URL ?? 'http://127.0.0.1:8000';

function collectDistFiles(dir: string, baseDir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectDistFiles(full, baseDir, out);
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (/\.(js|css|woff2?|ttf|svg|png|webp|json|webmanifest)$/i.test(rel)) {
        out.push(`/${rel}`);
      }
    }
  }
}

/** Generate versioned precache manifest from the actual hashed Vite output (no hardcoded names). */
function rs2ShellManifestPlugin(): Plugin {
  return {
    name: 'rs2-shell-manifest',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      if (!fs.existsSync(distDir)) return;
      const assetUrls: string[] = [];
      collectDistFiles(path.join(distDir, 'assets'), distDir, assetUrls);
      const baseUrls = ['/', '/index.html', '/favicon.svg', '/manifest.webmanifest'].filter((u) => {
        if (u === '/') return true;
        return fs.existsSync(path.join(distDir, u.slice(1)));
      });
      const allUrls = Array.from(new Set([...baseUrls, ...assetUrls.sort()]));
      const hash = createHash('sha256');
      for (const u of allUrls) {
        hash.update(u);
        const fpath = u === '/' ? path.join(distDir, 'index.html') : path.join(distDir, u.slice(1));
        if (fs.existsSync(fpath)) hash.update(fs.readFileSync(fpath));
      }
      const version = hash.digest('hex').slice(0, 12);
      fs.writeFileSync(
        path.join(distDir, 'sw-manifest.json'),
        JSON.stringify({ version, generated_at: new Date().toISOString(), assets: allUrls }, null, 2),
        'utf-8',
      );
      const swPath = path.join(distDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swContent = fs.readFileSync(swPath, 'utf-8').replace(/__RS2_CACHE_VERSION__/g, version);
        fs.writeFileSync(swPath, swContent, 'utf-8');
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), rs2ShellManifestPlugin()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    // Reserved future-feature plans contain no tests yet.
    exclude: ['tests/features/**', 'node_modules/**'],
    restoreMocks: true,
    testTimeout: 15000,
  },
});
