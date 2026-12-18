// Exportação para Excel: abas Contas, Investimentos e Metas, no formato da planilha original.
import {
  annualSliceTarget,
  depositsInFiscalYear,
  fiscalYearOf,
  incomeVersionFor,
  parseMonthId,
  summarizeMonth,
} from './calc';
import type { Month, PersonId, Settings } from './model';
import { formatMoney } from './money';
import { buildXlsx, colName, S, Sheet } from './xlsx';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const reais = (cents: number) => Math.round(cents) / 100;
const monthName = (id: string) => MONTHS[parseMonthId(id).month - 1]!;
const fyLabel = (fy: number) => `mar/${fy} a fev/${fy + 1}`;

export function contasSheet(settings: Settings, months: Month[]): Sheet {
  const sh = new Sheet('Contas');
  const name = (p: PersonId) => settings.names[p];
  // Contas fixas: as ativas e as que aparecem em algum mês.
  const used = new Set(months.flatMap((m) => Object.keys(m.bills)));
  const bills = settings.bills.filter((b) => b.active || used.has(b.id));

  // Cabeçalho da tabela (linha 6), como na planilha: valor e "quem pagou" lado a lado.
  const header = 6;
  sh.set(`B${header}`, 'Ano', S.header).set(`C${header}`, 'Mês', S.header);
  let col = 4;
  const valueCols: string[] = [];
  for (const b of bills) {
    sh.set(`${colName(col)}${header}`, b.name, S.header).width(colName(col), 14);
    sh.set(`${colName(col + 1)}${header}`, 'Quem pagou', S.header).width(colName(col + 1), 11);
    valueCols.push(colName(col));
    col += 2;
  }
  const oneOffCol = colName(col);
  sh.set(`${oneOffCol}${header}`, 'Pontuais', S.header).width(oneOffCol, 14);
  sh.set(`${colName(col + 1)}${header}`, 'Quais', S.header).width(colName(col + 1), 30);
  valueCols.push(oneOffCol);
  col += 2;
  const totalCol = colName(col);
  const settledCol = colName(col + 1);
  const resultCol = colName(col + 2);
  sh.set(`${totalCol}${header}`, 'TOTAL', S.header).width(totalCol, 14);
  sh.set(`${settledCol}${header}`, 'Acerto feito em', S.header).width(settledCol, 15);
  sh.set(`${resultCol}${header}`, 'Acerto', S.header).width(resultCol, 34);
  sh.width('B', 8).width('C', 12);

  // Mais recente primeiro, como na planilha.
  const sorted = [...months].sort((a, b) => b.id.localeCompare(a.id));
  sorted.forEach((m, i) => {
    const r = header + 1 + i;
    sh.set(`B${r}`, parseMonthId(m.id).year).set(`C${r}`, monthName(m.id));
    bills.forEach((b, j) => {
      const e = m.bills[b.id];
      const vc = valueCols[j]!;
      const pc = colName(colIndexOf(vc) + 1);
      if (e && e.cents > 0) sh.set(`${vc}${r}`, reais(e.cents), S.money);
      if (e?.paidBy) sh.set(`${pc}${r}`, e.paidBy);
    });
    const ones = m.oneOff.filter((o) => o.cents > 0);
    if (ones.length) {
      sh.set(`${oneOffCol}${r}`, reais(ones.reduce((s, o) => s + o.cents, 0)), S.money);
      sh.set(
        `${colName(colIndexOf(oneOffCol) + 1)}${r}`,
        ones.map((o) => `${o.name} (${o.paidBy ?? 'sem quem pagou'})`).join('; '),
      );
    }
    sh.formula(`${totalCol}${r}`, `SUM(${valueCols.map((c) => `${c}${r}`).join(',')})`, S.money);
    if (m.settlement) {
      sh.set(`${settledCol}${r}`, m.settlement.at.slice(0, 10));
      const st = m.settlement;
      sh.set(
        `${resultCol}${r}`,
        st.debtor ? `${name(st.debtor)} pagou ${formatMoney(st.amountCents)} para ${name(st.debtor === 'A' ? 'G' : 'A')}` : 'Sem diferença',
      );
    }
  });

  // Quadro do acerto do mês mais recente (O2:R4 na planilha).
  const latest = sorted[0];
  if (latest) {
    const s = summarizeMonth(latest, settings);
    const firstRow = header + 1;
    sh.set('O1', `Acerto de ${monthName(latest.id)} ${parseMonthId(latest.id).year}`, S.bold);
    sh.set('P2', 'Proporção', S.header).set('Q2', 'Pago', S.header).set('R2', 'Receber (+) / pagar (-)', S.header);
    (['A', 'G'] as PersonId[]).forEach((p, i) => {
      const r = 3 + i;
      sh.set(`O${r}`, name(p), S.bold);
      sh.set(`P${r}`, latest.proportion[p], S.percent);
      sh.set(`Q${r}`, reais(s.paid[p]), S.money);
      sh.formula(`R${r}`, `Q${r}-P${r}*(Q3+Q4)`, S.money);
    });
    sh.set('O5', `Só entram no acerto as contas com quem pagou (linha ${firstRow}).`);
    sh.width('O', 12).width('P', 11).width('Q', 13).width('R', 22);
  }
  return sh;
}

function colIndexOf(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function investimentosSheet(settings: Settings, months: Month[], today: string): Sheet {
  const sh = new Sheet('Investimentos');
  const name = (p: PersonId) => settings.names[p];
  const version = incomeVersionFor(settings.incomeHistory, today) ?? settings.incomeHistory[settings.incomeHistory.length - 1];

  // Renda (bloco L18:P27 da planilha), com as fórmulas visíveis.
  sh.set('L17', `Renda (vale a partir de ${version ? monthName(version.from) + ' ' + parseMonthId(version.from).year : '-'})`, S.title);
  sh.set('M18', name('A'), S.header).set('O18', name('G'), S.header);
  const rows: [number, string][] = [
    [19, 'Salário bruto'],
    [20, 'Parte líquida do salário'],
    [21, 'Salário líquido mensal'],
    [22, 'Quantidade de salários (com 13º e 1/3 de férias)'],
    [23, 'Participação nos lucros (PL) bruta'],
    [24, 'Parte líquida da PL'],
    [25, 'Salário líquido anual'],
    [26, 'PL líquida'],
    [27, 'Líquido anual cada'],
    [28, 'Porcentagem do total (proporção)'],
    [29, 'Equivalente líquido mensal'],
  ];
  for (const [r, label] of rows) sh.set(`L${r}`, label);
  if (version) {
    (['M', 'O'] as const).forEach((c, i) => {
      const inc = version.people[i === 0 ? 'A' : 'G'];
      sh.set(`${c}19`, reais(inc.grossSalary), S.money);
      sh.set(`${c}20`, inc.netFactor, S.percent);
      sh.formula(`${c}21`, `${c}19*${c}20`, S.money);
      sh.set(`${c}22`, inc.salariesPerYear);
      sh.set(`${c}23`, reais(inc.profitSharing), S.money);
      sh.set(`${c}24`, inc.profitSharingNetFactor, S.percent);
      sh.formula(`${c}25`, `${c}21*${c}22`, S.money);
      sh.formula(`${c}26`, `${c}23*${c}24`, S.money);
      sh.formula(`${c}27`, `${c}25+${c}26`, S.boldMoney);
      sh.formula(`${c}28`, `${c}27/($M$27+$O$27)`, S.percent);
      sh.formula(`${c}29`, `${c}27/12`, S.money);
    });
  }
  sh.set('L30', 'Total líquido anual', S.bold).formula('M30', 'M27+O27', S.boldMoney);

  // Orçamento (bloco M8:T15).
  sh.set('M7', 'Orçamento do ano', S.title);
  sh.set('M8', 'Fatia', S.header).set('O8', '% da renda', S.header).set('P8', 'Total no ano', S.header);
  sh.set('Q8', name('A'), S.header).set('R8', name('G'), S.header).set('S8', 'Por mês (total)', S.header);
  settings.budget.forEach((b, i) => {
    const r = 9 + i;
    sh.set(`M${r}`, b.name);
    sh.set(`O${r}`, b.basisPoints / 10000, S.percent);
    sh.formula(`P${r}`, `O${r}*$M$30`, S.money);
    sh.formula(`Q${r}`, `O${r}*$M$27`, S.money);
    sh.formula(`R${r}`, `O${r}*$O$27`, S.money);
    sh.formula(`S${r}`, `P${r}/12`, S.money);
  });
  const last = 8 + settings.budget.length;
  const tr = last + 1;
  sh.set(`M${tr}`, 'Total', S.bold);
  for (const c of ['O', 'P', 'Q', 'R', 'S']) sh.formula(`${c}${tr}`, `SUM(${c}9:${c}${last})`, c === 'O' ? S.percent : S.boldMoney);

  // Reserva de emergência (abaixo da renda).
  sh.set('L32', 'Reserva de emergência (meses de gastos)', S.bold).set('M32', settings.emergencyMonths);
  const costRows = settings.budget
    .map((b, i) => ({ id: b.id, r: 9 + i }))
    .filter((x) => ['custos', 'conforto', 'prazeres'].includes(x.id))
    .map((x) => `S${x.r}`);
  sh.set('L33', 'Reserva total / de cada');
  if (costRows.length) {
    sh.formula('M33', `M32*(${costRows.join('+')})*M28`, S.money);
    sh.formula('O33', `M32*(${costRows.join('+')})*O28`, S.money);
    sh.formula('P33', 'M33+O33', S.boldMoney);
  }

  // Aportes registrados no app, por ano fiscal (a planilha não tinha esse registro).
  sh.set('B2', 'Aportes registrados', S.title);
  sh.set('B3', 'Mês', S.header).set('C3', 'Pessoa', S.header).set('D3', 'Para', S.header).set('E3', 'Valor', S.header);
  sh.set('F3', 'De uma vez', S.header).set('G3', 'Comentário', S.header).set('H3', 'Ano fiscal', S.header);
  let r = 4;
  const deps = [...months]
    .sort((a, b) => a.id.localeCompare(b.id))
    .flatMap((m) => m.deposits.map((d) => ({ m, d })));
  for (const { m, d } of deps) {
    sh.set(`B${r}`, `${monthName(m.id)} ${parseMonthId(m.id).year}`);
    sh.set(`C${r}`, name(d.person));
    sh.set(`D${r}`, d.kind === 'investment' ? 'Investimentos' : 'Metas');
    sh.set(`E${r}`, reais(d.cents), S.money);
    sh.set(`F${r}`, d.lump ? 'Sim' : 'Não');
    sh.set(`G${r}`, d.comment);
    sh.set(`H${r}`, fyLabel(fiscalYearOf(m.id)));
    r++;
  }
  if (!deps.length) sh.set('B4', 'Nenhum aporte registrado ainda.');

  // Resumo do ano fiscal atual: meta x feito.
  const fy = fiscalYearOf(today);
  const sr = Math.max(r + 2, 24);
  sh.set(`B${sr}`, `Ano fiscal ${fyLabel(fy)}`, S.title);
  sh.set(`B${sr + 1}`, '', S.header).set(`C${sr + 1}`, 'Meta do ano', S.header).set(`D${sr + 1}`, 'Já feito', S.header).set(`E${sr + 1}`, 'Falta', S.header);
  if (version) {
    const rowsSum: [string, 'investment' | 'goals', string][] = [
      ['investimentos', 'investment', 'Investimentos'],
      ['metas', 'goals', 'Metas'],
    ];
    let k = sr + 2;
    for (const [slice, kind, label] of rowsSum) {
      const bp = settings.budget.find((b) => b.id === slice)?.basisPoints ?? 0;
      const target = annualSliceTarget(version, bp);
      const done = depositsInFiscalYear(months, fy, kind);
      for (const p of ['A', 'G'] as PersonId[]) {
        sh.set(`B${k}`, `${label} · ${name(p)}`);
        sh.set(`C${k}`, reais(target[p]), S.money);
        sh.set(`D${k}`, reais(done[p]), S.money);
        sh.formula(`E${k}`, `MAX(0,C${k}-D${k})`, S.money);
        k++;
      }
    }
  }

  // Histórico de renda.
  const hr = 36;
  sh.set(`L${hr}`, 'Histórico de renda', S.title);
  sh.set(`L${hr + 1}`, 'Vale a partir de', S.header).set(`M${hr + 1}`, `Salário ${name('A')}`, S.header).set(`N${hr + 1}`, `PL ${name('A')}`, S.header);
  sh.set(`O${hr + 1}`, `Salário ${name('G')}`, S.header).set(`P${hr + 1}`, `PL ${name('G')}`, S.header);
  settings.incomeHistory.forEach((v, i) => {
    const row = hr + 2 + i;
    sh.set(`L${row}`, `${monthName(v.from)} ${parseMonthId(v.from).year}`);
    sh.set(`M${row}`, reais(v.people.A.grossSalary), S.money).set(`N${row}`, reais(v.people.A.profitSharing), S.money);
    sh.set(`O${row}`, reais(v.people.G.grossSalary), S.money).set(`P${row}`, reais(v.people.G.profitSharing), S.money);
  });

  sh.width('B', 22).width('C', 14).width('D', 14).width('E', 14).width('F', 11).width('G', 34).width('H', 18);
  sh.width('L', 40).width('M', 16).width('N', 14).width('O', 16).width('P', 16).width('Q', 14).width('R', 14).width('S', 15);
  return sh;
}

export function metasSheet(settings: Settings, months: Month[], today: string): Sheet {
  const sh = new Sheet('Metas');
  const name = (p: PersonId) => settings.names[p];
  const fy = fiscalYearOf(today);
  sh.set('A1', 'O dinheiro das metas vem da fatia "Metas" do orçamento (aba Investimentos).');

  // Bloco B3:F4 da planilha: limite do ano e quanto falta planejar.
  sh.set('B3', `Metas ${fyLabel(fy)}`, S.title).set('C3', name('A'), S.header).set('D3', name('G'), S.header).set('E3', 'Total', S.header).set('F3', 'Falta planejar', S.header);
  const metasRow = settings.budget.findIndex((b) => b.id === 'metas');
  sh.set('B4', 'Parte de cada (limite do ano)');
  if (metasRow >= 0) {
    sh.formula('C4', `Investimentos!Q${9 + metasRow}`, S.money);
    sh.formula('D4', `Investimentos!R${9 + metasRow}`, S.money);
    sh.formula('E4', `C4+D4`, S.boldMoney);
  }
  const goals = settings.goals.filter((g) => g.fiscalYear === fy);
  const lastGoalCol = colName(7 + Math.max(goals.length, 1) - 1);
  sh.formula('F4', `E4-SUM(G8:${lastGoalCol}8)`, S.boldMoney);

  // Dinheiro já separado no ano (registrado no app).
  const done = depositsInFiscalYear(months, fy, 'goals');
  sh.set('B6', 'Já separado no ano').set('C6', reais(done.A), S.money).set('D6', reais(done.G), S.money).formula('E6', 'C6+D6', S.money);
  sh.set('B7', 'Falta separar').formula('C7', 'MAX(0,C4-C6)', S.money).formula('D7', 'MAX(0,D4-D6)', S.money).formula('E7', 'C7+D7', S.money);

  // Metas lado a lado (G7 em diante), como na planilha.
  sh.set('F8', 'Valor', S.bold).set('F9', name('A')).set('F10', name('G')).set('F11', 'Gasto?');
  goals.forEach((g, i) => {
    const c = colName(7 + i);
    sh.set(`${c}7`, g.name, S.header).width(c, 16);
    sh.set(`${c}8`, reais(g.cents), S.boldMoney);
    sh.formula(`${c}9`, `Investimentos!$M$28*${c}8`, S.money);
    sh.formula(`${c}10`, `Investimentos!$O$28*${c}8`, S.money);
    sh.set(`${c}11`, g.spent ? 'Sim' : 'Não');
  });
  if (!goals.length) sh.set('G7', 'Nenhuma meta neste ano.');

  // Todas as metas, de todos os anos.
  sh.set('B14', 'Todas as metas', S.title);
  sh.set('B15', 'Ano fiscal', S.header).set('C15', 'Meta', S.header).set('D15', 'Valor', S.header).set('E15', 'Gasto?', S.header);
  [...settings.goals]
    .sort((a, b) => a.fiscalYear - b.fiscalYear || a.name.localeCompare(b.name))
    .forEach((g, i) => {
      const r = 16 + i;
      sh.set(`B${r}`, fyLabel(g.fiscalYear)).set(`C${r}`, g.name).set(`D${r}`, reais(g.cents), S.money).set(`E${r}`, g.spent ? 'Sim' : 'Não');
    });
  sh.width('A', 3).width('B', 30).width('C', 22).width('D', 16).width('E', 14).width('F', 16);
  return sh;
}

/** Arquivo Excel completo, pronto para baixar. */
export function exportWorkbook(settings: Settings, months: Month[], today: string): Uint8Array {
  return buildXlsx([contasSheet(settings, months), investimentosSheet(settings, months, today), metasSheet(settings, months, today)]);
}
