import { describe, expect, it } from 'vitest';
// @ts-ignore: módulo do Node, só nos testes
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { escapeXml, exportWorkbook } from '../src/lib/export';
import { demoData } from '../src/demo';

const template = new Uint8Array(readFileSync(new URL('../src/assets/modelo-planilha.xlsx', import.meta.url)));

describe('molde do Excel', () => {
  const files = unzipSync(template);
  const all = Object.values(files).map((f) => strFromU8(f)).join('\n');
  it('não tem nenhum número digitado nas abas (só estrutura)', () => {
    for (const n of [2, 3]) expect(strFromU8(files[`xl/worksheets/sheet${n}.xml`]!)).not.toMatch(/<v>/);
  });
  it('tem as 3 abas da planilha', () => {
    const wb = strFromU8(files['xl/workbook.xml']!);
    expect(wb).toContain('name="Investimentos"');
    expect(wb).toContain('name="Contas"');
    expect(wb).toContain('name="Metas"');
    expect(all).toContain('Tabela_das_Contas');
  });
});

describe('exportação para Excel', () => {
  const { settings, months } = demoData();
  const today = months[months.length - 1]!.id;
  settings.goals.push({ id: 'x', fiscalYear: Number(today.slice(0, 4)) - (Number(today.slice(5)) < 3 ? 1 : 0), name: '=CMD() <b>&', cents: 100, spent: false });
  const files = unzipSync(exportWorkbook(template, settings, months, today));
  const sheet = (n: number) => strFromU8(files[`xl/worksheets/sheet${n}.xml`]!);

  it('nomes das pessoas entram no lugar dos marcadores', () => {
    expect(sheet(2)).toContain('Alex');
    expect(sheet(1) + sheet(2) + sheet(3)).not.toContain('{A}');
  });
  it('uma linha por mês na tabela de contas, com total calculado', () => {
    const xml = sheet(2);
    expect(xml.match(/<f>SUM\(D\d+,F\d+,H\d+,J\d+,L\d+/g)!.length).toBeGreaterThanOrEqual(months.length);
    expect(strFromU8(files['xl/tables/table1.xml']!)).toMatch(/ref="B6:N\d+"/);
  });
  it('texto digitado não vira fórmula nem quebra o XML', () => {
    expect(sheet(3)).toContain("'=CMD() &lt;b&gt;&amp;");
    expect(escapeXml('a\u0001b')).toBe('ab');
  });
});
