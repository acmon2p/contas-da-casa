// Conferência visual automática da página de teste (dados inventados).
// Uso: npm run visual  (monta a página de teste e confere iPhone e Mac)
// Procura: botões/campos sobrepostos (contando a borda azul de foco), coisas saindo da tela
// e janelas de confirmação/patrimônio com elementos encavalados. Salva prints em /tmp/visual.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(process.argv[2] || 'dist-teste');
const OUT = '/tmp/visual';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(fs.readFileSync(file));
    });
    srv.listen(0, () => resolve(srv));
  });
}

// Roda dentro da página: lista problemas visuais no que está visível.
function findProblems(scopeSel) {
  const FOCUS_RING = 4; // borda de foco (2px + 2px de afastamento)
  const scope = document.querySelector(scopeSel) || document.body;
  const vw = document.documentElement.clientWidth;
  const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.placeholder || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none' && !el.closest('details:not([open]) > :not(summary)');
  };
  const els = [...scope.querySelectorAll('button, input, select, a, .money')].filter(visible);
  const problems = [];
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.left < -1 || r.right > vw + 1) problems.push(`sai da tela: "${label(el)}"`);
  }
  const boxes = els
    .filter((el) => !(el.tagName === 'INPUT' && el.closest('.money')))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const pad = el.matches('input, select, .money') ? FOCUS_RING : 0;
      const box = { el, l: r.left - pad, r: r.right + pad, t: r.top - pad, b: r.bottom + pad };
      // O que está dentro da área que rola só aparece dentro dela (o resto fica escondido).
      const area = el.closest('.content');
      if (area && !el.closest('dialog')) {
        const c = area.getBoundingClientRect();
        box.t = Math.max(box.t, c.top);
        box.b = Math.min(box.b, c.bottom);
      }
      return box;
    })
    .filter((b) => b.b - b.t > 1);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const ix = Math.min(a.r, b.r) - Math.max(a.l, b.l);
      const iy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (ix > 1 && iy > 1) problems.push(`sobreposto: "${label(a.el)}" x "${label(b.el)}" (${Math.round(ix)}x${Math.round(iy)}px)`);
    }
  const content = document.querySelector('.content');
  if (content && content.scrollWidth > content.clientWidth + 1) problems.push('a tela rola para o lado');
  return problems;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve();
  const url = `http://localhost:${srv.address().port}/?teste`;
  const browser = await chromium.launch();
  const all = [];
  for (const [device, viewport] of [['iphone', { width: 390, height: 844 }], ['mac', { width: 1280, height: 800 }]]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    await page.waitForSelector('nav');
    const check = async (name, scope) => {
      const found = await page.evaluate(findProblems, scope);
      await page.screenshot({ path: `${OUT}/${device}-${name}.png`, fullPage: false });
      for (const p of found) all.push(`[${device}] ${name}: ${p}`);
    };
    for (const tab of ['Início', 'Mês', 'Planejamento', 'Metas', 'Mais']) {
      await page.getByText(tab, { exact: true }).last().click();
      await page.waitForTimeout(300);
      await page.evaluate(() => document.querySelectorAll('.content details').forEach((d) => (d.open = true)));
      const h = await page.evaluate(() => document.querySelector('.content').scrollHeight);
      for (let y = 0, k = 0; y < h; y += viewport.height - 200, k++) {
        await page.evaluate((y) => (document.querySelector('.content').scrollTop = y), y);
        await check(`${tab}-${k}`, '.content');
      }
    }
    // Janela do patrimônio (com o campo focado, como no iPhone).
    await page.getByText('Mês', { exact: true }).last().click();
    await page.waitForTimeout(300);
    await page.locator('.wealth-line button').first().click();
    await page.locator('dialog.ask input').focus();
    await check('janela-patrimonio', 'dialog.ask');
    await page.fill('dialog.ask input', 'abc');
    await page.click('dialog.ask >> text=Salvar');
    await check('janela-patrimonio-erro', 'dialog.ask');
    await page.click('dialog.ask >> text=Agora não');
    // Janela de confirmação.
    await page.locator('.deposit-row .icon-btn').first().click();
    await check('janela-confirmar', 'dialog.ask');
    await page.click('dialog.ask >> text=Cancelar');
    // Sem internet: faixa laranja e acerto bloqueado.
    await page.context().setOffline(true);
    for (const tab of ['Início', 'Mês']) {
      await page.getByText(tab, { exact: true }).last().click();
      await page.waitForTimeout(300);
      await page.evaluate(() => (document.querySelector('.content').scrollTop = 0));
      await check(`sem-internet-${tab}`, 'body');
    }
    await page.context().setOffline(false);
    await page.waitForTimeout(1000);
    await check('internet-de-volta', 'body');
    for (const e of errors) all.push(`[${device}] erro na página: ${e}`);
    await page.close();
  }
  await browser.close();
  srv.close();
  if (all.length) {
    console.log(`PROBLEMAS VISUAIS (${all.length}):\n` + all.join('\n'));
    process.exit(1);
  }
  console.log(`Conferência visual OK (iPhone e Mac). Prints em ${OUT}`);
})();
