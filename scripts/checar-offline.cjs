// Teste sem internet, com dois "celulares" (A e B) e um banco de mentira no computador (emulador).
// Uso: npm run offline   (precisa do emulador do Firestore rodando na porta 8085)
// Nunca toca no banco de verdade.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(process.argv[2] || 'dist-offline');
const CODE = 'teste' + Math.random().toString(36).slice(2).padEnd(24, 'x').slice(0, 24);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.xlsx': 'application/octet-stream' };
const results = [];
const check = (ok, text) => {
  results.push(`${ok ? 'OK  ' : 'FALHOU'} ${text}`);
  if (!ok) process.exitCode = 1;
};

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(fs.readFileSync(file));
    });
    srv.listen(5180, '127.0.0.1', () => resolve(srv));
  });
}

async function phone(browser, name) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript((code) => localStorage.setItem('contas-codigo', code), CODE);
  const page = await context.newPage();
  page.__name = name;
  (global.__pages ||= []).push(page);
  page.on('pageerror', (e) => results.push(`erro na página ${name}: ${e}`));
  await page.goto('http://127.0.0.1:5180/');
  await page.waitForSelector('nav');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(800);
  return { context, page };
}

const strip = (page) => page.locator('.sync-area').innerText().catch(() => '');
async function setBill(page, bill, value) {
  await page.getByText('Mês', { exact: true }).last().click();
  const input = page.getByLabel(`Valor de ${bill}`, { exact: true });
  await input.fill(value);
  await input.press('Enter');
  await input.blur();
  await page.waitForTimeout(300);
}
const billValue = async (page, bill) => {
  await page.getByText('Mês', { exact: true }).last().click();
  return page.getByLabel(`Valor de ${bill}`, { exact: true }).inputValue();
};

(async () => {
  execFileSync('npx', ['tsx', 'scripts/semear-emulador.ts', CODE], { stdio: 'ignore' });
  const srv = await serve();
  const browser = await chromium.launch();
  const A = await phone(browser, 'A');
  const B = await phone(browser, 'B');

  // 1. A sem internet: lança a luz e um depósito; B (com internet) lança o gás e outro depósito.
  await A.context.setOffline(true);
  await A.page.waitForTimeout(300);
  check((await strip(A.page)).includes('Sem internet'), 'A sem internet mostra a faixa');
  await setBill(A.page, 'Luz', '111,11');
  await setBill(A.page, 'Internet', '50,00');
  check((await billValue(A.page, 'Luz')) === '111,11', 'A vê a luz que lançou mesmo sem internet');
  check((await strip(A.page)).trim() === 'Sem internet', `A sem internet mostra só "Sem internet" ("${await strip(A.page)}")`);
  await A.page.getByText('Início', { exact: true }).last().click();
  const settle = A.page.locator('button', { hasText: /^Acerto feito$/ });
  check((await settle.count()) === 0 || (await settle.first().isDisabled()), 'A sem internet: "Acerto feito" bloqueado');
  await A.page.screenshot({ path: '/tmp/visual/offline-A.png' });

  await setBill(B.page, 'Gás', '222,22');
  await setBill(B.page, 'Internet', '60,00');
  await B.page.waitForTimeout(800);

  // 2. A fecha e abre o app sem internet.
  await A.page.reload();
  await A.page.waitForSelector('nav', { timeout: 15000 });
  await A.page.waitForTimeout(1000);
  check(true, 'A abre o app sem internet (depois de fechar)');
  check((await billValue(A.page, 'Luz')) === '111,11', 'A ainda vê a luz lançada offline depois de reabrir');
  check((await strip(A.page)).includes('Sem internet'), `A reaberto mostra "Sem internet" ("${await strip(A.page)}")`);
  check(await A.page.evaluate(() => Number(localStorage.getItem('contas-fila'))) >= 2, 'A reaberto ainda sabe que há alterações na fila');

  // 3. Internet volta para A.
  await A.context.setOffline(false);
  await A.page.waitForTimeout(1500);
  const back = await strip(A.page);
  check(back.trim() === 'Conectado', `A com internet de volta mostra "${back}"`);
  await A.page.waitForTimeout(3500);
  const s = await strip(A.page);
  check(s === '' || s.includes('tudo enviado'), `A com internet de volta: "${s || '(faixa sumiu)'}"`);
  await B.page.waitForTimeout(1500);
  for (const [who, p] of [['A', A.page], ['B', B.page]]) {
    check((await billValue(p, 'Luz')) === '111,11', `${who} vê a luz lançada por A offline`);
    check((await billValue(p, 'Gás')) === '222,22', `${who} vê o gás lançado por B`);
    const net = await billValue(p, 'Internet');
    check(net === '50,00', `${who}: mesmo valor mudado pelos dois → vale o último a chegar (A, 50,00): ${net}`);
  }

  // 4. Depósitos dos dois, um deles sem internet, ficam os dois.
  await A.context.setOffline(true);
  await A.page.getByText('Mês', { exact: true }).last().click();
  await A.page.getByLabel(/Outro valor de investimento de/).first().fill('10,00');
  await A.page.locator('.deposit-block').first().getByText('Outro valor').click();
  await A.page.locator('dialog.ask >> text=Agora não').click().catch(() => undefined);
  await B.page.getByText('Mês', { exact: true }).last().click();
  await B.page.getByLabel(/Outro valor de investimento de/).first().fill('20,00');
  await B.page.locator('.deposit-block').first().getByText('Outro valor').click();
  await B.page.locator('dialog.ask >> text=Agora não').click().catch(() => undefined);
  await A.context.setOffline(false);
  await A.page.waitForTimeout(4000);
  for (const [who, p] of [['A', A.page], ['B', B.page]]) {
    const rows = await p.locator('.deposit-block').first().locator('.deposit-row').allInnerTexts();
    const txt = rows.join(' | ');
    check(txt.includes('10,00') && txt.includes('20,00'), `${who} vê os dois depósitos (${txt})`);
  }

  await browser.close();
  srv.close();
  console.log(results.join('\n'));
})().catch(async (e) => {
  console.log(results.join('\n'));
  for (const p of global.__pages || []) await p.screenshot({ path: `/tmp/visual/falha-${p.__name}.png` }).catch(() => undefined);
  console.error(e);
  process.exit(1);
});
