// Novidades do app, da mais nova para a mais antiga. A 1ª é a versão atual.
// A cada mudança publicada, acrescente uma entrada aqui (em português simples).
export interface Novidade {
  versao: string;
  data: string;
  itens: string[];
}

export const NOVIDADES: Novidade[] = [
  {
    versao: '1.9',
    data: '29/12/2026',
    itens: [
      '"O que mudou desde o mês passado" não mostra mais queda de 100% quando a conta ainda não foi lançada no mês.',
      '"Contas do mês": a comparação com o mês anterior só usa as contas que já foram lançadas nos dois meses.',
      'Metas: cada meta fica em sua própria caixinha, e "Nova meta" ganhou um quadro separado.',
    ],
  },
  {
    versao: '1.8',
    data: '22/12/2026',
    itens: [
      'O app abre sem internet (depois de aberto uma vez com conexão).',
      'Sem internet dá para ver e lançar: tudo é enviado sozinho quando a conexão volta.',
      'Faixa "Sem internet" no topo; quando a conexão volta e tudo é enviado, aparece "Conectado" e some.',
      'Se vocês dois mudam coisas diferentes ao mesmo tempo, as duas ficam. No mesmo valor, vale o último.',
      'O "acerto feito" só pode ser marcado com internet.',
    ],
  },
  {
    versao: '1.7',
    data: '18/12/2026',
    itens: [
      'Patrimônio: ao registrar o investimento do mês, o app pergunta quanto cada um tem investido no total.',
      'Nova curva do patrimônio do casal na tela Planejamento, com o quanto cresceu em % nos últimos 12 meses.',
      'Na tela Mês, o quadro Investimentos mostra o patrimônio anotado e deixa alterar.',
    ],
  },
  {
    versao: '1.6',
    data: '18/12/2026',
    itens: ['Versão e novidades agora ficam no fim da página Mais, logo acima de Segurança.'],
  },
  {
    versao: '1.5',
    data: '18/12/2026',
    itens: ['Número da versão e esta lista de novidades, aqui em Mais.'],
  },
  {
    versao: '1.4',
    data: '18/12/2026',
    itens: [
      'Excel no mesmo formato da planilha antiga (abas Contas, Investimentos e Metas).',
      'Face ID: um toque em qualquer lugar da tela abre o app.',
    ],
  },
  {
    versao: '1.3',
    data: '18/12/2026',
    itens: ['Face ID ao abrir o app e depois de 5 minutos sem uso.'],
  },
  {
    versao: '1.2',
    data: '18/12/2026',
    itens: ['Botão "Baixar Excel".', 'Backup automático no Google Drive a cada 15 dias.'],
  },
  {
    versao: '1.1',
    data: '18/12/2026',
    itens: ['Ícone dos dois anéis.', 'Barra de baixo no lugar certo no iPhone.'],
  },
  {
    versao: '1.0',
    data: '18/12/2026',
    itens: ['Primeira versão: contas do mês, acerto, planejamento, investimentos e metas, com os dados da planilha.'],
  },
];

export const VERSAO_ATUAL = NOVIDADES[0]!.versao;
