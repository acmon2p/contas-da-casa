// Exportação para Excel a partir do MOLDE da planilha original (src/assets/modelo-planilha.xlsx).
// O molde tem só a estrutura (rótulos, fórmulas, cores, larguras); aqui entram os dados do app.
// Também gravamos o resultado das fórmulas principais, para o arquivo aparecer certo
// mesmo em visualizadores que não recalculam (ex.: pré-visualização do iPhone).
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { currentMonthId, fiscalYearMonths, fiscalYearOf, incomeVersionFor, parseMonthId } from './calc';
import type { Month, PersonId, Settings } from './model';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SHORT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const reais = (cents: number) => Math.round(cents) / 100;

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}
/** Texto digitado nunca vira fórmula ao abrir no Excel. */
const safeText = (t: string) => (/^[=+\-@\t\r]/.test(t) ? `'${t}` : t);

export function colName(index: number): string {
  let s = '';
  let n = index;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
function colIndex(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function splitRef(ref: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) throw new Error(`Célula inválida: ${ref}`);
  return { col: colIndex(m[1]!), row: Number(m[2]) };
}

interface XCell {
  col: number;
  style: string;
  type: string;
  extra: string;
  body: string;
}

/** Edita a parte <sheetData> de uma aba, mantendo os estilos do molde. */
class SheetXml {
  private rows = new Map<number, { attrs: string; cells: Map<number, XCell> }>();
  private before: string;
  private after: string;
  constructor(xml: string) {
    const start = xml.indexOf('<sheetData');
    if (start < 0) throw new Error('Aba sem dados');
    const end = xml.indexOf('</sheetData>');
    this.before = xml.slice(0, start);
    if (end < 0) {
      this.after = xml.slice(xml.indexOf('/>', start) + 2);
      return;
    }
    this.after = xml.slice(end + '</sheetData>'.length);
    const inner = xml.slice(xml.indexOf('>', start) + 1, end);
    const rowRe = /<row ([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g;
    let m: RegExpExecArray | null;
    while ((m = rowRe.exec(inner))) {
      const attrs = m[1]!.replace(/\s*spans="[^"]*"/, '');
      const r = Number(/r="(\d+)"/.exec(attrs)![1]);
      const cells = new Map<number, XCell>();
      const cellRe = /<c ([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;
      let c: RegExpExecArray | null;
      while ((c = cellRe.exec(m[3] ?? ''))) {
        const a = c[1]!;
        const col = splitRef(/r="([A-Z]+\d+)"/.exec(a)![1]!).col;
        cells.set(col, {
          col,
          style: /\ss="(\d+)"/.exec(a)?.[1] ?? '',
          type: /\st="(\w+)"/.exec(a)?.[1] ?? '',
          extra: /\scm="\d+"/.exec(a)?.[0] ?? '',
          body: c[3] ?? '',
        });
      }
      this.rows.set(r, { attrs, cells });
    }
  }
  private cell(ref: string): XCell {
    const { col, row } = splitRef(ref);
    if (!this.rows.has(row)) this.rows.set(row, { attrs: `r="${row}"`, cells: new Map() });
    const cells = this.rows.get(row)!.cells;
    if (!cells.has(col)) cells.set(col, { col, style: '', type: '', extra: '', body: '' });
    return cells.get(col)!;
  }
  style(ref: string): string {
    const { col, row } = splitRef(ref);
    return this.rows.get(row)?.cells.get(col)?.style ?? '';
  }
  setStyle(ref: string, style: string): this {
    if (style) this.cell(ref).style = style;
    return this;
  }
  text(ref: string, t: string | null | undefined): this {
    const c = this.cell(ref);
    c.extra = '';
    c.type = t ? 'inlineStr' : '';
    c.body = t ? `<is><t xml:space="preserve">${escapeXml(safeText(t))}</t></is>` : '';
    return this;
  }
  num(ref: string, n: number | null | undefined): this {
    const c = this.cell(ref);
    c.type = '';
    c.extra = '';
    c.body = n === null || n === undefined || !Number.isFinite(n) ? '' : `<v>${n}</v>`;
    return this;
  }
  /** Fórmula (sem "="), com o resultado já calculado quando der. */
  formula(ref: string, f: string, value?: number | null): this {
    const c = this.cell(ref);
    c.type = '';
    c.body = `<f>${escapeXml(f)}</f>` + (value !== undefined && value !== null && Number.isFinite(value) ? `<v>${value}</v>` : '');
    return this;
  }
  /** Acrescenta o resultado a uma fórmula que já está no molde. */
  cache(ref: string, value: number | null | undefined): this {
    const c = this.cell(ref);
    if (!c.body.includes('<f') || value === null || value === undefined || !Number.isFinite(value)) return this;
    c.body = c.body.replace(/<v>[^<]*<\/v>/, '') + `<v>${value}</v>`;
    return this;
  }
  appendFormula(ref: string, extra: string): this {
    const c = this.cell(ref);
    c.body = c.body.replace(/<\/f>/, `${escapeXml(extra)}</f>`);
    return this;
  }
  hasFormula(ref: string): boolean {
    const { col, row } = splitRef(ref);
    return !!this.rows.get(row)?.cells.get(col)?.body.includes('<f');
  }
  toString(): string {
    const rows = [...this.rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([r, { attrs, cells }]) => {
        const cs = [...cells.values()]
          .sort((a, b) => a.col - b.col)
          .map((c) => {
            const ref = `${colName(c.col)}${r}`;
            const s = c.style ? ` s="${c.style}"` : '';
            const t = c.type ? ` t="${c.type}"` : '';
            return c.body ? `<c r="${ref}"${s}${t}${c.extra}>${c.body}</c>` : `<c r="${ref}"${s}/>`;
          })
          .join('');
        return `<row ${attrs}>${cs}</row>`;
      })
      .join('');
    return `${this.before}<sheetData>${rows}</sheetData>${this.after}`;
  }
}

/** Colunas da tabela de contas no molde: [valor, quem pagou]. */
const BILL_COLUMNS: Record<string, [string, string]> = {
  aluguel: ['D', 'E'],
  cartao: ['F', 'G'],
  luz: ['H', 'I'],
  gas: ['J', 'K'],
  internet: ['L', 'M'],
};

type Values = Record<string, number>;
const money = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function exportWorkbook(template: Uint8Array, settings: Settings, months: Month[], today: string = currentMonthId()): Uint8Array {
  const files = unzipSync(template);
  const names = settings.names;
  const read = (path: string) =>
    strFromU8(files[path]!)
      .replace(/\{A\}/g, escapeXml(names.A))
      .replace(/\{G\}/g, escapeXml(names.G));

  const inv = new SheetXml(read('xl/worksheets/sheet1.xml'));
  const contas = new SheetXml(read('xl/worksheets/sheet2.xml'));
  const metas = new SheetXml(read('xl/worksheets/sheet3.xml'));
  let table = read('xl/tables/table1.xml');

  // ---------- Investimentos: renda ----------
  const version = incomeVersionFor(settings.incomeHistory, today) ?? settings.incomeHistory[settings.incomeHistory.length - 1];
  const I: Values = {};
  if (version) {
    const a = version.people.A;
    const g = version.people.G;
    const gA = reais(a.grossSalary);
    const gG = reais(g.grossSalary);
    const plA = a.grossSalary > 0 ? a.profitSharing / a.grossSalary : 0;
    const plG = g.grossSalary > 0 ? g.profitSharing / g.grossSalary : 0;
    inv.num('M19', gA).num('O19', gG);
    inv.formula('M20', `${a.netFactor}*M19`).formula('O20', `${g.netFactor}*O19`);
    inv.num('M21', a.salariesPerYear).num('N21', plA).num('O21', g.salariesPerYear).num('P21', plG);
    inv.formula('M22', `M19*M21*${a.netFactor}`).formula('N22', `M19*N21*${a.profitSharingNetFactor}`);
    inv.formula('P22', `P21*O19*${g.profitSharingNetFactor}`);
    Object.assign(I, {
      M19: gA,
      O19: gG,
      N19: gA * plA,
      P19: plG * gG,
      M20: a.netFactor * gA,
      O20: g.netFactor * gG,
      M22: gA * a.salariesPerYear * a.netFactor,
      N22: gA * plA * a.profitSharingNetFactor,
      O22: g.netFactor * gG * g.salariesPerYear,
      P22: plG * gG * g.profitSharingNetFactor,
    });
  }
  I.M25 = (I.M22 ?? 0) + (I.N22 ?? 0);
  I.O25 = (I.O22 ?? 0) + (I.P22 ?? 0);
  I.M27 = I.M25 + I.O25;
  I.M24 = I.M27 ? I.M25 / I.M27 : 0;
  I.O24 = I.M27 ? I.O25 / I.M27 : 0;
  I.M26 = I.M25 / 12;
  I.O26 = I.O25 / 12;
  for (const c of ['M', 'N', 'O', 'P']) I[`${c}23`] = I.M27 ? (I[`${c}22`] ?? 0) / I.M27 : 0;
  I.N3 = I.M19 ?? 0;
  I.O3 = I.M26;
  I.N4 = I.O19 ?? 0;
  I.O4 = I.O26;
  I.N5 = I.N3 + I.N4;
  I.O5 = I.O3 + I.O4;
  I.P3 = I.O5 ? I.O3 / I.O5 : 0;
  I.P4 = I.O5 ? I.O4 / I.O5 : 0;
  I.P5 = I.P3 + I.P4;
  I.Q3 = 0;
  I.Q4 = 0;
  I.C3 = I.N5;
  I.C4 = I.O5;

  // ---------- Investimentos: orçamento (linhas 9 a 14, na ordem da planilha) ----------
  const order = ['investimentos', 'custos', 'conforto', 'metas', 'prazeres', 'conhecimento'];
  const pct = (id: string) => (settings.budget.find((b) => b.id === id)?.basisPoints ?? 0) / 10000;
  order.forEach((id, i) => {
    const r = 9 + i;
    inv.num(`O${r}`, pct(id));
    I[`O${r}`] = pct(id);
    I[`N${r}`] = pct(id) * I.O5!;
    I[`P${r}`] = I.P3! * I[`N${r}`]!;
    I[`R${r}`] = I.P4! * I[`N${r}`]!;
    I[`T${r}`] = pct(id) * I.M27!;
    I[`Q${r}`] = I[`P${r}`]!;
    I[`S${r}`] = I[`R${r}`]!;
  });
  inv.num('C18', settings.emergencyMonths);
  const lastRent = [...months].sort((x, y) => y.id.localeCompare(x.id)).find((m) => (m.bills.aluguel?.cents ?? 0) > 0);
  const rent = lastRent ? reais(lastRent.bills.aluguel!.cents) : 0;
  inv.num('C2', lastRent ? rent : null);
  I.C5 = I.C4! - rent;
  I.D13 = I.N10! - rent;

  // ---------- Metas (vem antes: Q9 e S12 usam Metas!C12 e D12) ----------
  const M: Values = {};
  M.E4 = I.T12!;
  M.C4 = I.P3! * M.E4;
  M.D4 = I.P4! * M.E4;
  M.C6 = I.M20 ?? 0;
  M.D6 = I.O20 ?? 0;
  M.C7 = M.C6 / 3;
  M.D7 = M.D6 / 3;
  M.C8 = I.N22 ?? 0;
  M.D8 = I.P22 ?? 0;
  M.C9 = M.C6 + M.C7 + M.C8;
  M.D9 = M.D6 + M.D7 + M.D8;
  M.C11 = M.C9 - M.C4;
  M.D11 = M.D9 - M.D4;
  M.C12 = M.C11 / 12;
  M.D12 = M.D11 / 12;
  M.D15 = M.C8 - M.C4;

  I.Q9 = I.P9! - M.C12;
  I.Q12 = 0;
  I.S12 = -M.D12;
  for (const c of ['N', 'O', 'P', 'Q', 'R', 'S', 'T']) {
    let sum = 0;
    for (let r = 9; r <= 14; r++) sum += I[`${c}${r}`] ?? 0;
    I[`${c}15`] = sum;
  }
  I.U13 = I.S9! + I.S10! + I.S11! + I.S12!;
  I.B19 = settings.emergencyMonths * (I.N10! + I.N11! + I.N13!);
  I.C19 = I.P3! * I.B19;
  I.D19 = I.P4! * I.B19;
  I.S19 = I.T12! * I.M24;
  I.T19 = I.T12! * I.O24;
  I.S21 = I.M20 ?? 0;
  I.T21 = I.O20 ?? 0;
  I.S22 = (I.M20 ?? 0) / 3;
  I.T22 = (I.O20 ?? 0) / 3;
  I.S23 = I.N22 ?? 0;

  // ---------- Investimentos: aportes do mês (F3:H14), ano fiscal atual ----------
  const fy = fiscalYearOf(today);
  let annual = 0;
  fiscalYearMonths(fy).forEach((id, i) => {
    const r = 3 + i;
    const { year, month } = parseMonthId(id);
    const deps = (months.find((x) => x.id === id)?.deposits ?? []).filter((d) => d.kind === 'investment');
    const total = reais(deps.reduce((s, d) => s + d.cents, 0));
    inv.text(`F${r}`, `${SHORT[month - 1]}/${String(year).slice(2)}`);
    inv.num(`G${r}`, deps.length ? total : null);
    annual += total;
    inv.text(
      `H${r}`,
      (['A', 'G'] as PersonId[])
        .map((p) => {
          const c = deps.filter((d) => d.person === p).reduce((s, d) => s + d.cents, 0);
          return c ? `${names[p]} ${money(reais(c))}` : '';
        })
        .filter(Boolean)
        .join(' · '),
    );
  });
  I.G15 = Math.round(annual * 100) / 100;
  I.G16 = I.G15 / 12;
  for (const [ref, v] of Object.entries(I)) if (inv.hasFormula(ref)) inv.cache(ref, v);

  // ---------- Contas ----------
  const header = 6;
  const known = Object.keys(BILL_COLUMNS);
  for (const [id, [col]] of Object.entries(BILL_COLUMNS)) {
    const b = settings.bills.find((x) => x.id === id);
    if (!b) continue;
    contas.text(`${col}${header}`, b.name);
    // O nome da coluna da tabela precisa ser igual ao do cabeçalho (coluna B é a 1ª).
    const idx = colIndex(col) - 1;
    table = table.replace(new RegExp(`(<tableColumn id="${idx}"[^>]*? name=")[^"]*(")`), `$1${escapeXml(b.name)}$2`);
  }
  const othersOf = (m: Month) => [
    ...Object.entries(m.bills)
      .filter(([id, e]) => !known.includes(id) && e.cents > 0)
      .map(([id, e]) => ({ name: settings.bills.find((b) => b.id === id)?.name ?? id, cents: e.cents, paidBy: e.paidBy })),
    ...m.oneOff.filter((o) => o.cents > 0).map((o) => ({ name: o.name, cents: o.cents, paidBy: o.paidBy })),
  ];
  const hasOthers = months.some((m) => othersOf(m).length > 0);
  if (hasOthers) {
    // Contas novas e pontuais ficam à direita da tabela, separadas por quem pagou.
    const hs = contas.style(`D${header}`);
    contas.text(`S${header}`, `Outras pagas por ${names.A}`).setStyle(`S${header}`, hs);
    contas.text(`T${header}`, `Outras pagas por ${names.G}`).setStyle(`T${header}`, hs);
    contas.text(`U${header}`, 'Outras sem quem pagou').setStyle(`U${header}`, hs);
    contas.text(`V${header}`, 'Quais').setStyle(`V${header}`, hs);
  }

  const sorted = [...months].sort((a, b) => b.id.localeCompare(a.id));
  // Como na planilha: o mês atual fica na 1ª linha (mesmo vazio) e o acerto olha a 2ª.
  if (!sorted[0] || sorted[0].id < today) {
    sorted.unshift({ id: today, proportion: { A: 0, G: 0 }, bills: {}, oneOff: [], deposits: [], settlement: null, history: [], updatedAt: '' });
  }
  const firstRow = header + 1;
  const lastTemplateRow = 18;
  const styleRow = 17; // última linha com dados no molde: dá o formato das linhas novas
  const lastRow = Math.max(lastTemplateRow, firstRow + sorted.length - 1);
  const C: Values = {};
  const parts = ['D', 'F', 'H', 'J', 'L', ...(hasOthers ? ['S', 'T', 'U'] : [])];
  for (let r = firstRow; r <= lastRow; r++) {
    if (r >= lastTemplateRow && sorted[r - firstRow])
      for (const col of ['B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N']) contas.setStyle(`${col}${r}`, contas.style(`${col}${styleRow}`));
    const sum = `SUM(${parts.map((c) => `${c}${r}`).join(',')})`;
    const m = sorted[r - firstRow];
    if (!m) continue; // linha vazia, como na planilha
    const { year, month } = parseMonthId(m.id);
    contas.num(`B${r}`, year).text(`C${r}`, MONTHS[month - 1]);
    let total = 0;
    for (const [id, [vc, pc]] of Object.entries(BILL_COLUMNS)) {
      const e = m.bills[id];
      const v = e && e.cents > 0 ? reais(e.cents) : 0;
      contas.num(`${vc}${r}`, v || null).text(`${pc}${r}`, e?.paidBy ?? '');
      total += v;
      C[`${vc}${r}`] = v;
      if (e?.paidBy) C[`${pc}${r}`] = e.paidBy === 'A' ? 1 : 2;
    }
    if (hasOthers) {
      const others = othersOf(m);
      const sumOf = (who: PersonId | null) => reais(others.filter((o) => o.paidBy === who).reduce((acc, o) => acc + o.cents, 0));
      const [sa, sg, sn] = [sumOf('A'), sumOf('G'), sumOf(null)];
      for (const [col, v] of [['S', sa], ['T', sg], ['U', sn]] as const) contas.setStyle(`${col}${r}`, contas.style(`D${r}`)).num(`${col}${r}`, v || null);
      contas.setStyle(`V${r}`, contas.style(`E${r}`)).text(`V${r}`, others.map((o) => `${o.name} (${o.paidBy ? names[o.paidBy] : 'sem quem pagou'})`).join('; '));
      C[`S${r}`] = sa;
      C[`T${r}`] = sg;
      total += sa + sg + sn;
    }
    total = Math.round(total * 100) / 100;
    contas.formula(`N${r}`, sum, total);
    C[`N${r}`] = total;
  }
  // Quadro do acerto (O2:R4), igual à planilha: usa a 2ª linha da tabela.
  const r2 = firstRow + 1;
  const paid = (who: number) =>
    ['D', 'F', 'H', 'J', 'L'].reduce((s, vc) => s + (C[`${colName(colIndex(vc) + 1)}${r2}`] === who ? (C[`${vc}${r2}`] ?? 0) : 0), 0);
  const qA = paid(1) + (C[`S${r2}`] ?? 0);
  const qG = paid(2) + (C[`T${r2}`] ?? 0);
  if (hasOthers) {
    // O quadro do acerto também soma as "outras" pagas por cada um.
    contas.appendFormula('Q3', `+S${r2}`).appendFormula('Q4', `+T${r2}`);
  }
  const n2 = C[`N${r2}`] ?? 0;
  contas.cache('P3', I.M24).cache('P4', I.O24).cache('Q3', qA).cache('Q4', qG);
  contas.cache('R3', qA - I.M24 * n2).cache('R4', qG - I.O24 * n2);
  table = table.replace(/ref="B6:N\d+"/g, `ref="B6:N${lastRow}"`);
  let contasXml = contas.toString();
  if (lastRow > lastTemplateRow) {
    contasXml = contasXml.replace(/sqref="M7:M18 E7:E18 K7:K18 I7:I18 G7:G18"/, `sqref="M7:M${lastRow} E7:E${lastRow} K7:K${lastRow} I7:I${lastRow} G7:G${lastRow}"`);
  }
  if (hasOthers) contasXml = contasXml.replace('</cols>', '<col min="19" max="21" width="23" customWidth="1"/><col min="22" max="22" width="55" customWidth="1"/></cols>');
  contasXml = contasXml.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="B2:${hasOthers ? 'V' : 'R'}${Math.max(lastRow, 33)}"/>`);

  // ---------- Metas: metas do ano fiscal lado a lado (G7 em diante) ----------
  const goals = settings.goals.filter((gl) => gl.fiscalYear === fy);
  const cols = Math.max(3, goals.length);
  const sName = metas.style('G7') || metas.style('H7');
  const sVal = metas.style('G8');
  const sShare = metas.style('G9');
  let goalsSum = 0;
  for (let i = 0; i < cols; i++) {
    const c = colName(7 + i);
    const gl = goals[i];
    const v = gl ? reais(gl.cents) : 0;
    goalsSum += v;
    // Colunas a mais (além das 3 do molde) copiam o estilo da 1ª.
    for (const [r, st] of [[7, sName], [8, sVal], [9, sShare], [10, sShare], [11, sShare]] as const)
      if (!metas.style(`${c}${r}`)) metas.setStyle(`${c}${r}`, st);
    metas.text(`${c}7`, gl?.name ?? '').num(`${c}8`, gl ? v : null);
    if (metas.hasFormula(`${c}9`)) metas.cache(`${c}9`, I.M24 * v).cache(`${c}10`, I.O24 * v);
    else metas.formula(`${c}9`, `Investimentos!M24*${c}8`, I.M24 * v).formula(`${c}10`, `Investimentos!O24*${c}8`, I.O24 * v);
    metas.text(`${c}11`, gl ? (gl.spent ? 'Já gasto' : 'Não gasto') : '');
  }
  metas.text('F11', 'Situação').setStyle('F11', metas.style('F10'));
  if (goals.length > 9) metas.formula('F4', `E4-SUM(G8:${colName(6 + goals.length)}8)`);
  M.F4 = M.E4 - goalsSum;
  for (const [ref, v] of Object.entries(M)) if (metas.hasFormula(ref)) metas.cache(ref, v);

  files['xl/worksheets/sheet1.xml'] = strToU8(inv.toString());
  files['xl/worksheets/sheet2.xml'] = strToU8(contasXml);
  files['xl/worksheets/sheet3.xml'] = strToU8(metas.toString());
  files['xl/tables/table1.xml'] = strToU8(table);
  return zipSync(files, { level: 6 });
}
