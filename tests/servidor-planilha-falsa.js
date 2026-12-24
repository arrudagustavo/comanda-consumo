/*
 * servidor-planilha-falsa.js — Faz o papel do "App da Web" do Google para
 * testar a sincronização no navegador, sem conta Google.
 *
 * Roda o google-apps-script/Codigo.gs de verdade sobre a planilha falsa.
 *   node tests/servidor-planilha-falsa.js [porta] [chave]
 *   Link para colar no app: http://127.0.0.1:8766/exec   Chave: teste123
 *
 * Como o Apps Script real, só aceita POST "simples" (sem consulta prévia de CORS).
 * Controles para simular problemas (somente teste):
 *   GET /__modo?falha=rede   derruba as conexões (como se a internet caísse)
 *   GET /__modo?falha=lento  responde depois de 4 segundos
 *   GET /__modo?falha=       volta ao normal
 *   GET /__planilha          mostra o conteúdo das abas
 */
'use strict';

var http = require('http');
var url = require('url');
var falsa = require('./planilha-falsa.js');

var porta = Number(process.argv[2]) || 8766;
var chave = process.argv[3] || 'teste123';
var s = falsa.carregarScript({ chave: chave });
var modo = { falha: '' };
var contagem = { post: 0 };

function json(res, codigo, obj) {
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(obj));
}

http.createServer(function (req, res) {
  var u = url.parse(req.url, true);

  if (u.pathname === '/__modo') {
    modo.falha = String(u.query.falha || '');
    return json(res, 200, { ok: true, modo: modo });
  }
  if (u.pathname === '/__planilha') {
    var abas = {};
    s.planilha.getSheets().forEach(function (a) { abas[a.getName()] = a.dump(); });
    return json(res, 200, { abas: abas, posts: contagem.post, modo: modo });
  }
  if (u.pathname !== '/exec') return json(res, 404, { erro: 'não encontrado' });

  if (req.method === 'OPTIONS') {
    // O Apps Script não responde à consulta prévia: o navegador bloquearia.
    res.writeHead(405);
    return res.end();
  }
  if (modo.falha === 'rede') {
    req.socket.destroy();
    return undefined;
  }
  if (req.method === 'GET') return json(res, 200, s.get());
  if (req.method !== 'POST') return json(res, 405, { erro: 'método' });

  var corpo = '';
  req.setEncoding('utf8');
  req.on('data', function (p) { corpo += p; });
  req.on('end', function () {
    contagem.post += 1;
    var tipo = req.headers['content-type'] || '';
    if (!/^text\/plain/.test(tipo)) {
      return json(res, 400, { ok: false, erro: 'Content-Type deveria ser text/plain, veio: ' + tipo });
    }
    var resposta = s.chamar(corpo);
    var atraso = modo.falha === 'lento' ? 4000 : 150 + Math.random() * 250;
    setTimeout(function () { json(res, 200, resposta); }, atraso);
  });
}).listen(porta, '127.0.0.1', function () {
  console.log('Planilha falsa em http://127.0.0.1:' + porta + '/exec  (chave: ' + chave + ')');
});
