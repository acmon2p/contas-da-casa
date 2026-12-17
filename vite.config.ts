import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Caminhos relativos: funciona em qualquer endereço do GitHub Pages.
  base: './',
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  test: {
    include: ['tests/**/*.test.ts', 'dados-reais/**/*.test.ts'],
  },
});
