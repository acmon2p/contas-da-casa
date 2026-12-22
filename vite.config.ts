import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// Gera o sw.js ("ajudante de cache"): guarda o app no aparelho para abrir sem internet.
// A lista de arquivos muda a cada versão; o nome do cache também, e o antigo é apagado.
function offlineCache(): Plugin {
  return {
    name: 'offline-cache',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = [
        './',
        ...Object.keys(bundle).filter((f) => f !== 'sw.js' && !f.endsWith('.map') && !f.endsWith('.woff')),
        ...readdirSync('public'),
      ].map((f) => (f === './' ? f : `./${f}`));
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorker(version, files) });
    },
  };
}

function serviceWorker(version: string, files: string[]): string {
  return `// Gerado na montagem do app. Não editar.
const CACHE = 'contas-${version}';
const FILES = ${JSON.stringify(files)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('contas-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Página: tenta a internet (para pegar versão nova) e, sem resposta em 4 s, usa a guardada.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const fromNet = fetch(req).then((res) => {
        if (res.ok) cache.put('./', res.clone());
        return res;
      });
      const timeout = new Promise((resolve) => setTimeout(resolve, 4000));
      try {
        const res = await Promise.race([fromNet, timeout]);
        if (res) return res;
      } catch (e) {}
      return (await cache.match('./')) || fromNet;
    })());
    return;
  }
  // Arquivos do app: usa o guardado; se não tiver, busca e guarda.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
      return res;
    })),
  );
});
`;
}

// Só nos testes automáticos: deixa a página falar com o banco de mentira no computador.
function allowEmulator(): Plugin {
  return {
    name: 'allow-emulator',
    transformIndexHtml(html) {
      const emu = process.env.VITE_EMULATOR;
      return emu ? html.replace("connect-src 'self'", `connect-src 'self' http://${emu}`) : html;
    },
  };
}

export default defineConfig({
  // Caminhos relativos: funciona em qualquer endereço do GitHub Pages.
  base: './',
  plugins: [offlineCache(), allowEmulator()],
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  test: {
    include: ['tests/**/*.test.ts', 'dados-reais/**/*.test.ts'],
  },
});
