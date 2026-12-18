// Backup automático do app Contas da Casa (Google Apps Script).
// Ele SÓ LÊ os dados do banco e guarda uma cópia no seu Google Drive.
// Roda a cada 15 dias e mantém as 10 cópias mais recentes.
//
// Como usar: cole este texto em script.google.com, troque os 3 valores abaixo
// e rode a função "instalar" uma vez.

const CODIGO = 'TROQUE_PELO_CODIGO';
const PROJETO = 'TROQUE_PELO_PROJETO';
const CHAVE = 'TROQUE_PELA_CHAVE_WEB';
const PASTA = 'Backups Contas da Casa';
const MANTER = 10;

function instalar() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'fazerBackup'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('fazerBackup').timeBased().everyDays(15).atHour(3).create();
  fazerBackup();
}

function ler_(caminho) {
  const url = 'https://firestore.googleapis.com/v1/projects/' + PROJETO +
    '/databases/(default)/documents/households/' + CODIGO + '/' + caminho +
    (caminho.indexOf('?') >= 0 ? '&' : '?') + 'key=' + CHAVE;
  const resposta = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resposta.getResponseCode() !== 200) {
    throw new Error('Não consegui ler ' + caminho.split('?')[0] + ' (código ' + resposta.getResponseCode() + ')');
  }
  return JSON.parse(resposta.getContentText());
}

function fazerBackup() {
  const ajustes = ler_('meta/settings');
  const meses = [];
  let pagina = '';
  do {
    const lista = ler_('months?pageSize=100' + (pagina ? '&pageToken=' + encodeURIComponent(pagina) : ''));
    (lista.documents || []).forEach(function (d) { meses.push(d); });
    pagina = lista.nextPageToken || '';
  } while (pagina);
  if (meses.length === 0) throw new Error('Nenhum mês encontrado: confira o código.');

  const copia = { feitoEm: new Date().toISOString(), ajustes: ajustes, meses: meses };
  const pastas = DriveApp.getFoldersByName(PASTA);
  const pasta = pastas.hasNext() ? pastas.next() : DriveApp.createFolder(PASTA);
  const nome = 'contas-da-casa-' + Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd-HHmm') + '.json';
  pasta.createFile(nome, JSON.stringify(copia), 'application/json');

  // Mantém só as cópias mais recentes (as antigas vão para a lixeira do Drive).
  const arquivos = [];
  const it = pasta.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.getName().indexOf('contas-da-casa-') === 0) arquivos.push(f);
  }
  arquivos.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  arquivos.slice(MANTER).forEach(function (f) { f.setTrashed(true); });
}
