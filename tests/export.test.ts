import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { exportWorkbook } from '../src/lib/export';
import { escapeXml } from '../src/lib/xlsx';
import { demoData } from '../src/demo';
import { currentMonthId } from '../src/lib/calc';

describe('exportação para Excel', () => {
  const { settings, months } = demoData();
  settings.goals.push({ id: 'x', fiscalYear: 2026, name: '=CMD() <b>&', cents: 100, spent: false });
  const files = unzipSync(exportWorkbook(settings, months, currentMonthId()));
  const sheet = (n: number) => strFromU8(files[`xl/worksheets/sheet${n}.xml`]!);

  it('tem as 3 abas na ordem certa', () => {
    const wb = strFromU8(files['xl/workbook.xml']!);
    expect(wb.indexOf('Contas')).toBeLessThan(wb.indexOf('Investimentos'));
    expect(wb.indexOf('Investimentos')).toBeLessThan(wb.indexOf('Metas'));
  });
  it('uma linha por mês na aba Contas, com total em fórmula', () => {
    const xml = sheet(1);
    expect(xml.match(/<f>SUM\(/g)?.length).toBe(months.length);
    expect(xml).toContain('Quem pagou');
  });
  it('investimentos tem a proporção como fórmula e os aportes', () => {
    const xml = sheet(2);
    expect(xml).toContain('<f>M27/($M$27+$O$27)</f>');
    expect(xml).toContain('Aportes registrados');
  });
  it('texto digitado não vira fórmula nem quebra o XML', () => {
    const xml = sheet(3);
    expect(xml).toContain("'=CMD() &lt;b&gt;&amp;");
    expect(escapeXml('a\u0001b')).toBe('ab');
  });
});
