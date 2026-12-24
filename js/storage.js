/*
 * storage.js — Persistência no LocalStorage do navegador.
 *
 * Segurança dos dados:
 *  - Toda gravação é conferida (lê de volta e compara).
 *  - Antes de gravar, a versão anterior é copiada para uma chave reserva.
 *    Se os dados principais forem corrompidos, o app recupera a versão reserva.
 *  - Dados recuperados passam pela validação de core.validarDados.
 *  - Se algo precisar ser corrigido, o conteúdo original é guardado antes.
 */
(function () {
  'use strict';

  var core = window.Comandas.core;

  var PREFIXO = 'comandas-barbearia:';
  var CHAVE = PREFIXO + 'dados:v1';
  var CHAVE_ANTERIOR = PREFIXO + 'dados:v1:anterior';
  var CHAVE_META = PREFIXO + 'meta:v1';

  function testarDisponibilidade() {
    try {
      var k = PREFIXO + '__teste__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (e) {
      return false;
    }
  }

  var disponivel = testarDisponibilidade();

  function guardarCopia(sufixo, texto) {
    try { window.localStorage.setItem(PREFIXO + sufixo + ':' + Date.now(), texto); } catch (e) { /* sem espaço: ignora */ }
  }

  function tentarLer(texto) {
    return core.validarDados(JSON.parse(texto));
  }

  /**
   * Carrega os dados salvos.
   * Retorna { dados, avisos, recuperado, erro, precisaSalvar }.
   */
  function carregar() {
    var resultado = { dados: core.dadosVazios(), avisos: [], recuperado: false, erro: null, precisaSalvar: false };

    if (!disponivel) {
      resultado.erro = 'O navegador está bloqueando o armazenamento local (modo privado?). ' +
        'As comandas NÃO ficarão salvas ao fechar a página. Use o Safari em modo normal.';
      return resultado;
    }

    var texto = window.localStorage.getItem(CHAVE);
    if (texto == null) {
      var reserva = window.localStorage.getItem(CHAVE_ANTERIOR);
      if (reserva == null) return resultado; // primeiro uso
      texto = reserva;
      resultado.recuperado = true;
      resultado.precisaSalvar = true;
    }

    try {
      var r = tentarLer(texto);
      resultado.dados = r.dados;
      resultado.avisos = r.avisos;
      if (r.avisos.length) {
        guardarCopia('original-antes-de-correcao', texto);
        resultado.precisaSalvar = true;
      }
      return resultado;
    } catch (e) {
      // Dados principais danificados: guarda o conteúdo e tenta a versão reserva.
      guardarCopia('corrompido', texto);
      var anterior = window.localStorage.getItem(CHAVE_ANTERIOR);
      if (anterior != null && anterior !== texto) {
        try {
          var r2 = tentarLer(anterior);
          resultado.dados = r2.dados;
          resultado.avisos = r2.avisos;
          resultado.recuperado = true;
          resultado.precisaSalvar = true;
          return resultado;
        } catch (e2) { /* reserva também danificada */ }
      }
      resultado.erro = 'Não foi possível ler os dados salvos (estavam danificados). ' +
        'Uma cópia foi preservada. Se tiver um backup, importe-o na aba Backup.';
      return resultado;
    }
  }

  /** Grava os dados. Lança erro se não conseguir. */
  function salvar(dados) {
    if (!disponivel) throw new Error('Armazenamento local indisponível neste navegador.');
    var texto = JSON.stringify(dados);
    var atual = window.localStorage.getItem(CHAVE);
    if (atual != null && atual !== texto) {
      try {
        window.localStorage.setItem(CHAVE_ANTERIOR, atual);
      } catch (e) {
        // Sem espaço para a reserva: libera e segue gravando o principal.
        try { window.localStorage.removeItem(CHAVE_ANTERIOR); } catch (e2) { /* ignora */ }
      }
    }
    try {
      window.localStorage.setItem(CHAVE, texto);
    } catch (e) {
      var cheio = e && (e.name === 'QuotaExceededError' || e.code === 22);
      throw new Error(cheio ? 'O espaço de armazenamento do navegador está cheio.' : 'Falha ao gravar (' + (e && e.message) + ').');
    }
    if (window.localStorage.getItem(CHAVE) !== texto) {
      throw new Error('A gravação não pôde ser confirmada.');
    }
    return true;
  }

  function lerMeta() {
    try {
      var m = JSON.parse(window.localStorage.getItem(CHAVE_META) || '{}');
      return m && typeof m === 'object' ? m : {};
    } catch (e) {
      return {};
    }
  }

  function salvarMeta(meta) {
    try { window.localStorage.setItem(CHAVE_META, JSON.stringify(meta || {})); } catch (e) { /* não crítico */ }
  }

  /** Pede ao navegador para não apagar os dados automaticamente (quando suportado). */
  function pedirPersistencia() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persisted().then(function (ja) {
          if (!ja) return navigator.storage.persist();
        }).catch(function () { /* ignora */ });
      }
    } catch (e) { /* ignora */ }
  }

  window.Comandas.storage = {
    CHAVE: CHAVE,
    disponivel: disponivel,
    carregar: carregar,
    salvar: salvar,
    lerMeta: lerMeta,
    salvarMeta: salvarMeta,
    pedirPersistencia: pedirPersistencia
  };
})();
