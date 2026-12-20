/**
 * Robô do Gmail para o controle BR.
 * Roda na SUA conta Google (script.google.com), de graça. A cada 15 minutos ele procura os avisos do
 * Nubank e do PicPay, manda para a função email-ingest do Supabase e marca o e-mail com a etiqueta
 * "controleBR/lido" para não mandar de novo. Ele só LÊ e etiqueta: não apaga, não responde, não encaminha.
 *
 * Como instalar (você faz, uma vez):
 * 1. script.google.com > Novo projeto > cole este arquivo.
 * 2. Configurações do projeto > Propriedades do script > adicione:
 *      INGEST_URL   = https://<seu-projeto>.supabase.co/functions/v1/email-ingest
 *      INGEST_TOKEN = a mesma senha longa que você pôs em EMAIL_INGEST_TOKEN no Supabase
 * 3. Rode a função instalar() uma vez e autorize o acesso ao Gmail.
 */
var BUSCA = '(from:todomundo@nubank.com.br OR from:no-reply@picpay.com) newer_than:3d -label:controleBR/lido';
var ETIQUETA = 'controleBR/lido';

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('enviarAvisos').timeBased().everyMinutes(15).create();
  GmailApp.getUserLabelByName(ETIQUETA) || GmailApp.createLabel(ETIQUETA);
  enviarAvisos();
}

function enviarAvisos() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('INGEST_URL'), token = props.getProperty('INGEST_TOKEN');
  if (!url || !token) throw new Error('Configure INGEST_URL e INGEST_TOKEN nas propriedades do script.');

  var label = GmailApp.getUserLabelByName(ETIQUETA) || GmailApp.createLabel(ETIQUETA);
  var threads = GmailApp.search(BUSCA, 0, 50);
  var messages = [], porId = {};
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      messages.push({ id: m.getId(), from: m.getFrom(), subject: m.getSubject(), date: m.getDate().toISOString(), body: m.getPlainBody().slice(0, 20000) });
      porId[m.getId()] = th;
    });
  });
  if (messages.length === 0) return;

  var res = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-ingest-token': token },
    payload: JSON.stringify({ messages: messages }),
  });
  if (res.getResponseCode() !== 200) throw new Error('email-ingest respondeu ' + res.getResponseCode() + ': ' + res.getContentText());

  var feitos = JSON.parse(res.getContentText()).processedIds || [];
  feitos.forEach(function (id) { if (porId[id]) porId[id].addLabel(label); });
}
