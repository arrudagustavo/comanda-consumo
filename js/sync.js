/*
 * sync.js — Cópia automática das comandas para o Google Planilhas.
 *
 * O aparelho continua sendo o "caixa": tudo é gravado primeiro no LocalStorage
 * (instantâneo, funciona sem internet). Este módulo envia em segundo plano as
 * comandas alteradas para a planilha, por meio do Apps Script do usuário.
 *
 *  - Fila persistente: cada comanda alterada fica marcada até a planilha
 *    confirmar o recebimento. Se a internet cair, nada se perde: a fila é
 *    reenviada sozinha (ao voltar a conexão, ao reabrir o app ou de tempos em tempos).
 *  - Envio idempotente: a planilha substitui a comanda pelo ID; reenviar não duplica.
 *  - A numeração da planilha nunca volta atrás; se for maior que a do aparelho
 *    (ex.: aparelho apagado), o aparelho passa a usar a da planilha.
 */
(function () {
  'use strict';

  /*
   * Link do "App da Web" da planilha (Apps Script). Já vem embutido: quem abre o
   * site já está conectado, sem configurar nada.
   * Se um dia o link mudar, troque aqui e publique de novo no GitHub Pages.
   */
  var URL_PLANILHA = 'https://script.google.com/macros/s/AKfycbziOGPctgaHis2GZlHgNMKxHPDEtjDdHasbRCeeifxsxbvUwA2IcA4GlCr7wc0ioY9Nrg/exec';

  var PREFIXO = 'comandas-barbearia:';
  var CHAVE_CONFIG = PREFIXO + 'planilha:v1';
  var CHAVE_FILA = PREFIXO + 'fila:v1';
  // No computador de desenvolvimento (localhost) o link embutido NÃO é usado, para
  // testes nunca gravarem na planilha de verdade. Para testar, defina esta chave
  // com o link da planilha simulada (tests/servidor-planilha-falsa.js).
  var CHAVE_TESTE = PREFIXO + 'planilha-teste';
  var EM_DESENVOLVIMENTO = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  var ESPERA_ALTERACAO = 1200;   // agrupa toques rápidos em um só envio
  var TEMPO_LIMITE = 30000;
  var ESPERAS_ERRO = [4000, 10000, 30000, 60000, 120000];
  var LOTE = 150;                // comandas por requisição
  var LIMITE_KEEPALIVE = 60000;  // bytes (envio ao sair do app)

  var cb = { obterDados: null, aoMudar: null, aoReceberNumero: null };
  var enviando = false;
  var timer = null;
  var tentativas = 0;
  var promessaAtual = null;

  /* ------------------------------------------------------------------ */
  /* Persistência da configuração e da fila                              */
  /* ------------------------------------------------------------------ */

  function lerJson(chave) {
    try {
      var v = JSON.parse(window.localStorage.getItem(chave) || 'null');
      return v && typeof v === 'object' ? v : null;
    } catch (e) {
      return null;
    }
  }

  function gravarJson(chave, valor) {
    try {
      if (valor == null) window.localStorage.removeItem(chave);
      else window.localStorage.setItem(chave, JSON.stringify(valor));
      return true;
    } catch (e) {
      return false;
    }
  }

  function urlEmbutida() {
    if (!EM_DESENVOLVIMENTO) return URL_PLANILHA;
    try { return window.localStorage.getItem(CHAVE_TESTE) || ''; } catch (e) { return ''; }
  }

  /** { url, embutida, planilhaUrl, conectadaEm } ou null se não houver planilha. */
  function config() {
    var salvo = lerJson(CHAVE_CONFIG) || {};
    var url = urlEmbutida();
    if (url) return { url: url, embutida: true, planilhaUrl: salvo.planilhaUrl || '', conectadaEm: salvo.conectadaEm || null };
    return typeof salvo.url === 'string' && salvo.url ? salvo : null;
  }

  function salvarConfig(extra) {
    var salvo = lerJson(CHAVE_CONFIG) || {};
    Object.keys(extra).forEach(function (k) { salvo[k] = extra[k]; });
    return gravarJson(CHAVE_CONFIG, salvo);
  }

  function filaVazia() {
    return { pendentes: {}, excluidas: {}, seq: 0, ultimaSyncEm: null, erro: null };
  }

  function lerFila() {
    var f = lerJson(CHAVE_FILA) || filaVazia();
    if (!f.pendentes || typeof f.pendentes !== 'object') f.pendentes = {};
    if (!f.excluidas || typeof f.excluidas !== 'object') f.excluidas = {};
    if (typeof f.seq !== 'number') f.seq = 0;
    return f;
  }

  function gravarFila(f) { gravarJson(CHAVE_FILA, f); }

  function avisar() {
    if (cb.aoMudar) {
      try { cb.aoMudar(status()); } catch (e) { if (window.console) console.error(e); }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Marcação de alterações                                              */
  /* ------------------------------------------------------------------ */

  function marcarEm(f, id) {
    f.seq += 1;
    f.pendentes[id] = f.seq;
    delete f.excluidas[id];
  }

  function excluirEm(f, id) {
    f.seq += 1;
    f.excluidas[id] = f.seq;
    delete f.pendentes[id];
  }

  /**
   * Compara os dados antes/depois de uma alteração e marca o que mudou.
   * antes pode ser o objeto ou o texto JSON. Comandas que sumiram são excluídas
   * da planilha (ex.: comanda vazia aberta por engano, ou "desfazer" da abertura).
   */
  function registrarAlteracao(antes, depois) {
    if (!config()) return;
    var a = typeof antes === 'string' ? JSON.parse(antes) : antes;
    var mapa = {};
    (a && a.comandas || []).forEach(function (c) { mapa[c.id] = JSON.stringify(c); });
    var f = lerFila();
    var mudou = false;
    depois.comandas.forEach(function (c) {
      if (mapa[c.id] !== JSON.stringify(c)) { marcarEm(f, c.id); mudou = true; }
      delete mapa[c.id];
    });
    Object.keys(mapa).forEach(function (id) { excluirEm(f, id); mudou = true; });
    if (!mudou) return;
    gravarFila(f);
    agendar(ESPERA_ALTERACAO);
    avisar();
  }

  /** Marca todas as comandas atuais para envio (conexão nova, importação, restauração corrigida). */
  function marcarTudo() {
    if (!config()) return;
    var f = lerFila();
    cb.obterDados().comandas.forEach(function (c) { marcarEm(f, c.id); });
    f.numeroPendente = true;
    gravarFila(f);
    agendar(ESPERA_ALTERACAO);
    avisar();
  }

  /** Esquece o que estava na fila (após apagar tudo ou restaurar da planilha). */
  function limparFila() {
    var f = lerFila();
    f.pendentes = {};
    f.excluidas = {};
    f.numeroPendente = false;
    f.erro = null;
    gravarFila(f);
    tentativas = 0;
    avisar();
  }

  function quantidadePendente(f) {
    f = f || lerFila();
    return Object.keys(f.pendentes).length + Object.keys(f.excluidas).length;
  }

  /* ------------------------------------------------------------------ */
  /* Comunicação com o Apps Script                                       */
  /* ------------------------------------------------------------------ */

  function ErroSync(tipo, mensagem) {
    var e = new Error(mensagem);
    e.name = 'ErroSync';
    e.tipo = tipo; // 'rede' | 'servidor' | 'config'
    return e;
  }

  /** Confere o link colado pelo usuário. Retorna o link limpo ou lança erro. */
  function validarUrl(url) {
    var u = String(url || '').trim();
    if (!u) throw ErroSync('config', 'Cole o link do App da Web (termina em /exec).');
    var local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(u);
    if (!local && !/^https:\/\/script\.google\.com\//.test(u)) {
      throw ErroSync('config', 'O link precisa começar com https://script.google.com/');
    }
    if (/\/dev(\?|$)/.test(u)) {
      throw ErroSync('config', 'Este é o link de teste (/dev). Use o link da implantação, que termina em /exec.');
    }
    if (!local && !/\/exec(\?|$)/.test(u)) {
      throw ErroSync('config', 'O link precisa terminar em /exec. Copie o "URL do app da Web" da implantação.');
    }
    return u;
  }

  function requisitar(cfg, corpo, opcoes) {
    opcoes = opcoes || {};
    var texto = JSON.stringify(corpo);
    var controle = typeof AbortController === 'function' ? new AbortController() : null;
    var limite = setTimeout(function () { if (controle) controle.abort(); }, opcoes.tempoLimite || TEMPO_LIMITE);
    var init = {
      method: 'POST',
      // text/plain evita a consulta prévia (CORS) que o Apps Script não aceita.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: texto,
      redirect: 'follow',
      credentials: 'omit',
      cache: 'no-store'
    };
    if (controle) init.signal = controle.signal;
    if (opcoes.keepalive && texto.length < LIMITE_KEEPALIVE) init.keepalive = true;

    return fetch(cfg.url, init).then(function (resp) {
      return resp.text().then(function (corpoResp) {
        var json = null;
        try { json = JSON.parse(corpoResp); } catch (e) { /* tratado abaixo */ }
        if (!json || typeof json !== 'object') {
          throw ErroSync('servidor', 'A planilha respondeu algo inesperado (código ' + resp.status + '). Confira se o link é o do App da Web e se o acesso está como "Qualquer pessoa".');
        }
        if (!json.ok) throw ErroSync('servidor', json.erro || 'A planilha recusou o envio.');
        return json;
      });
    }, function (e) {
      if (e && e.name === 'AbortError') throw ErroSync('rede', 'A planilha demorou demais para responder.');
      throw ErroSync('rede', 'Sem conexão com a planilha.');
    }).then(function (json) {
      clearTimeout(limite);
      return json;
    }, function (e) {
      clearTimeout(limite);
      throw e;
    });
  }

  function aplicarNumero(proximo) {
    var n = Math.floor(Number(proximo));
    if (n >= 1 && cb.aoReceberNumero) cb.aoReceberNumero(n);
  }

  /* ------------------------------------------------------------------ */
  /* Envio da fila                                                       */
  /* ------------------------------------------------------------------ */

  function agendar(ms) {
    if (!config()) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () {
      timer = null;
      sincronizar().catch(function () { /* status já mostra o erro */ });
    }, ms);
  }

  function montarLote(f, dados) {
    var porId = {};
    dados.comandas.forEach(function (c) { porId[c.id] = c; });
    var enviadas = {};
    var excluidas = {};
    var comandas = [];
    var ids = Object.keys(f.pendentes);
    for (var i = 0; i < ids.length && comandas.length < LOTE; i++) {
      var id = ids[i];
      if (porId[id]) {
        comandas.push(porId[id]);
        enviadas[id] = f.pendentes[id];
      } else {
        // Marcada como alterada mas não existe mais: vira exclusão.
        excluidas[id] = f.pendentes[id];
      }
    }
    Object.keys(f.excluidas).forEach(function (id) { excluidas[id] = f.excluidas[id]; });
    return { comandas: comandas, enviadas: enviadas, excluidas: excluidas };
  }

  /**
   * Envia tudo o que está pendente, em lotes. Resolve com a última resposta da
   * planilha; rejeita com ErroSync. Chamadas simultâneas compartilham o mesmo envio.
   */
  function sincronizar(opcoes) {
    opcoes = opcoes || {};
    var cfg = config();
    if (!cfg) return Promise.reject(ErroSync('config', 'Planilha não conectada.'));
    if (promessaAtual) return promessaAtual;
    if (timer) { clearTimeout(timer); timer = null; }

    enviando = true;
    avisar();

    function rodada(ultima) {
      var f = lerFila();
      if (!quantidadePendente(f) && !f.numeroPendente && ultima) return Promise.resolve(ultima);
      var dados = cb.obterDados();
      var lote = montarLote(f, dados);
      var corpo = {
        acao: 'sincronizar',
        comandas: lote.comandas,
        excluidas: Object.keys(lote.excluidas),
        proximoNumero: dados.proximoNumero
      };
      return requisitar(cfg, corpo, { keepalive: opcoes.keepalive }).then(function (resp) {
        // Retira da fila só o que foi enviado e não mudou de novo durante o envio.
        var g = lerFila();
        Object.keys(lote.enviadas).forEach(function (id) {
          if (g.pendentes[id] === lote.enviadas[id]) delete g.pendentes[id];
        });
        Object.keys(lote.excluidas).forEach(function (id) {
          if (g.excluidas[id] === lote.excluidas[id]) delete g.excluidas[id];
          if (g.pendentes[id] === lote.excluidas[id]) delete g.pendentes[id];
        });
        g.numeroPendente = false;
        g.ultimaSyncEm = Date.now();
        g.erro = null;
        gravarFila(g);
        aplicarNumero(resp.proximoNumero);
        tentativas = 0;
        avisar();
        // Ainda há lotes (ou alterações feitas durante o envio)?
        if (quantidadePendente(g)) return rodada(resp);
        return resp;
      });
    }

    promessaAtual = rodada(null).then(function (resp) {
      enviando = false;
      promessaAtual = null;
      // Alteração feita no finalzinho do envio: manda na próxima rodada.
      if (quantidadePendente()) agendar(ESPERA_ALTERACAO);
      avisar();
      return resp;
    }, function (e) {
      enviando = false;
      promessaAtual = null;
      var f = lerFila();
      f.erro = { tipo: e.tipo || 'servidor', mensagem: e.message, em: Date.now() };
      gravarFila(f);
      var espera = ESPERAS_ERRO[Math.min(tentativas, ESPERAS_ERRO.length - 1)];
      tentativas += 1;
      agendar(espera);
      avisar();
      throw e;
    });
    return promessaAtual;
  }

  /* ------------------------------------------------------------------ */
  /* Ações da tela de Backup                                             */
  /* ------------------------------------------------------------------ */

  /**
   * Primeira conversa deste aparelho com a planilha embutida: confere se ela
   * responde, guarda o endereço da planilha e acerta a numeração.
   * Resolve com { comandasNaPlanilha, proximoNumero, planilhaUrl }.
   */
  function primeiraConexao() {
    var cfg = config();
    if (!cfg) return Promise.reject(ErroSync('config', 'Planilha não configurada.'));
    return requisitar(cfg, { acao: 'status' }).then(function (resp) {
      salvarConfig({ planilhaUrl: typeof resp.planilhaUrl === 'string' ? resp.planilhaUrl : '' });
      aplicarNumero(resp.proximoNumero);
      return { comandasNaPlanilha: resp.comandas || 0, proximoNumero: resp.proximoNumero, planilhaUrl: resp.planilhaUrl || '' };
    });
  }

  /** Marca que este aparelho já fez a primeira conexão (não restaura sozinho de novo). */
  function concluirPrimeiraConexao() {
    salvarConfig({ conectadaEm: Date.now() });
    avisar();
  }

  function precisaPrimeiraConexao() {
    var cfg = config();
    return !!(cfg && cfg.embutida && !cfg.conectadaEm);
  }

  /**
   * (Sem link embutido) Testa o link colado. Se a planilha responder, salva a
   * configuração e marca todas as comandas do aparelho para envio.
   * Resolve com { comandasNaPlanilha, proximoNumero, planilhaUrl }.
   */
  function conectar(url) {
    var cfg;
    try {
      cfg = { url: validarUrl(url) };
    } catch (e) {
      return Promise.reject(e);
    }
    return requisitar(cfg, { acao: 'status' }).then(function (resp) {
      cfg.planilhaUrl = typeof resp.planilhaUrl === 'string' ? resp.planilhaUrl : '';
      cfg.conectadaEm = Date.now();
      if (!gravarJson(CHAVE_CONFIG, cfg)) throw ErroSync('config', 'Não foi possível salvar a configuração no aparelho.');
      var f = filaVazia();
      gravarFila(f);
      tentativas = 0;
      aplicarNumero(resp.proximoNumero);
      marcarTudo();
      return { comandasNaPlanilha: resp.comandas || 0, proximoNumero: resp.proximoNumero, planilhaUrl: cfg.planilhaUrl };
    }, function (e) {
      if (e.tipo === 'rede') {
        throw ErroSync('rede', 'Não foi possível falar com a planilha. Confira a internet, o link (termina em /exec) e se a implantação está com acesso "Qualquer pessoa".');
      }
      throw e;
    });
  }

  function desconectar() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!(config() || {}).embutida) gravarJson(CHAVE_CONFIG, null);
    gravarJson(CHAVE_FILA, null);
    tentativas = 0;
    avisar();
  }

  /** Baixa as comandas da planilha (restauração). Resolve com { dados, avisos }. */
  function baixar() {
    var cfg = config();
    if (!cfg) return Promise.reject(ErroSync('config', 'Planilha não conectada.'));
    return requisitar(cfg, { acao: 'baixar' }, { tempoLimite: 60000 }).then(function (resp) {
      if (!resp.dados || !Array.isArray(resp.dados.comandas)) throw ErroSync('servidor', 'A planilha não enviou as comandas.');
      return resp;
    });
  }

  /** Apaga as comandas da planilha (usado só em "Apagar todos os dados", se pedido). */
  function limparPlanilha() {
    var cfg = config();
    if (!cfg) return Promise.reject(ErroSync('config', 'Planilha não conectada.'));
    return requisitar(cfg, { acao: 'limpar' });
  }

  /* ------------------------------------------------------------------ */
  /* Situação para a tela                                                */
  /* ------------------------------------------------------------------ */

  function status() {
    var cfg = config();
    var f = lerFila();
    var pendentes = quantidadePendente(f);
    var s = {
      configurado: !!cfg,
      planilhaUrl: cfg ? cfg.planilhaUrl || '' : '',
      enviando: enviando,
      pendentes: pendentes,
      ultimaSyncEm: f.ultimaSyncEm || null,
      erro: f.erro || null,
      online: navigator.onLine !== false
    };
    if (!cfg) s.nivel = 'desligado';
    else if (s.erro && s.erro.tipo !== 'rede') s.nivel = 'erro';
    else if (pendentes && s.erro) s.nivel = 'pendente';
    else if (pendentes || enviando) s.nivel = 'enviando';
    else s.nivel = 'ok';
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Início                                                              */
  /* ------------------------------------------------------------------ */

  function iniciar(opcoes) {
    cb.obterDados = opcoes.obterDados;
    cb.aoMudar = opcoes.aoMudar || null;
    cb.aoReceberNumero = opcoes.aoReceberNumero || null;

    window.addEventListener('online', function () {
      tentativas = 0;
      if (quantidadePendente()) agendar(500);
      avisar();
    });
    window.addEventListener('offline', avisar);
    document.addEventListener('visibilitychange', function () {
      if (!config() || !quantidadePendente()) return;
      if (document.visibilityState === 'hidden') {
        // Saindo do app: tenta enviar já (keepalive deixa o envio terminar em segundo plano).
        sincronizar({ keepalive: true }).catch(function () { /* fica na fila */ });
      } else {
        tentativas = 0;
        agendar(300);
      }
    });

    if (config() && (quantidadePendente() || lerFila().numeroPendente)) agendar(800);
  }

  window.Comandas.sync = {
    iniciar: iniciar,
    config: config,
    configurado: function () { return !!config(); },
    embutida: function () { return !!(config() || {}).embutida; },
    primeiraConexao: primeiraConexao,
    concluirPrimeiraConexao: concluirPrimeiraConexao,
    precisaPrimeiraConexao: precisaPrimeiraConexao,
    registrarAlteracao: registrarAlteracao,
    marcarTudo: marcarTudo,
    limparFila: limparFila,
    sincronizar: sincronizar,
    conectar: conectar,
    desconectar: desconectar,
    baixar: baixar,
    limparPlanilha: limparPlanilha,
    status: status,
    validarUrl: validarUrl,
    CHAVE_CONFIG: CHAVE_CONFIG,
    CHAVE_FILA: CHAVE_FILA,
    CHAVE_TESTE: CHAVE_TESTE
  };
})();
