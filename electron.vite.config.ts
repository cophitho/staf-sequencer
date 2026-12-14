import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Production CSP (Global Constraints). In dev we add 'unsafe-inline' to style-src only,
// allow the dev server's websocket for hot reload, and allow inline dev scripts by hash.
export const PROD_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'none'";

function cspPlugin(): Plugin {
  let dev = false;
  return {
    name: 'sq-csp',
    configResolved(config) {
      dev = config.command === 'serve';
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        let csp = PROD_CSP;
        if (dev) {
          const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
            (m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
          );
          csp = csp
            .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
            .replace("script-src 'self'", ["script-src 'self'", ...hashes].join(' '))
            .replace("connect-src 'none'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*");
        }
        return html.replace('%SQ_CSP%', csp);
      },
    },
  };
}

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // native-host: the process native.call and the .NET nodes run in (src/engine/native/client.ts).
        input: {
          index: resolve('src/main/index.ts'),
          // ---- extra main-side entries (engine utility process, hosts): append below ----
          engineHost: resolve('src/engine/host-entry.ts'),
          'sq-convert': resolve('src/cli/sq-convert.ts'),
          'sq-analyze': resolve('src/cli/sq-analyze.ts'),
          'sq-diff': resolve('src/cli/sq-diff.ts'),
          'sq-deploy': resolve('src/cli/sq-deploy.ts'),
        },
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') },
      },
    },
  },
  renderer: {
    root: resolve('src/renderer'),
    build: {
      rollupOptions: {
        input: { index: resolve('src/renderer/index.html'), station: resolve('src/renderer/station/index.html') },
      },
    },
    plugins: [react(), cspPlugin()],
  },
});
