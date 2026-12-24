/*
 * sw.js — Permite abrir o aplicativo mesmo sem internet.
 *
 * Estratégia: responde na hora com a cópia guardada e, em paralelo, busca a
 * versão mais nova na internet para a próxima abertura.
 * Ao publicar uma nova versão, altere VERSAO abaixo.
 * (Os dados das comandas ficam no LocalStorage e o envio para a planilha do
 * Google é feito direto pelo app: nada disso passa por aqui.)
 */
var VERSAO = 'comandas-v1.1.0';
var ARQUIVOS = [
  './',
  './index.html',
  './css/styles.css',
  './js/core.js',
  './js/storage.js',
  './js/ui.js',
  './js/sync.js',
  './js/app.js',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (evento) {
  evento.waitUntil(
    caches.open(VERSAO).then(function (cache) { return cache.addAll(ARQUIVOS); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (evento) {
  evento.waitUntil(
    caches.keys().then(function (chaves) {
      return Promise.all(chaves.filter(function (k) { return k !== VERSAO; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (evento) {
  var req = evento.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  evento.respondWith(
    caches.open(VERSAO).then(function (cache) {
      return cache.match(req, { ignoreSearch: true }).then(function (guardado) {
        var daRede = fetch(req).then(function (resposta) {
          if (resposta && resposta.ok && resposta.type === 'basic') cache.put(req, resposta.clone());
          return resposta;
        }).catch(function () { return guardado; });
        return guardado || daRede;
      });
    })
  );
});
