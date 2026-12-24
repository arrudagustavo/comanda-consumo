/*
 * ui.js — Utilitários de interface: escape de HTML, aviso rápido (toast),
 * janela inferior (modal), proteção contra toque duplo, ajuste ao teclado
 * do iPhone e salvamento/compartilhamento de arquivos.
 */
(function () {
  'use strict';

  var ui = {};

  /* ---------- HTML ---------- */

  var MAPA_ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  ui.esc = function (valor) {
    return String(valor == null ? '' : valor).replace(/[&<>"']/g, function (ch) { return MAPA_ESCAPE[ch]; });
  };

  /* ---------- Proteção contra toque duplo / clique fantasma ---------- */

  var bloqueadoAte = 0;
  ui.bloquearCliques = function (ms) { bloqueadoAte = Math.max(bloqueadoAte, Date.now() + ms); };
  ui.cliquesBloqueados = function () { return Date.now() < bloqueadoAte; };

  /* ---------- Toast ---------- */

  var toastEl;
  var toastTimer;

  ui.ocultarToast = function () {
    clearTimeout(toastTimer);
    if (toastEl) {
      toastEl.hidden = true;
      toastEl.innerHTML = '';
    }
  };

  /**
   * Mostra um aviso rápido.
   * opcoes: { tipo: 'ok' | 'erro' | 'info', acao: { rotulo, fn }, duracao }
   */
  ui.toast = function (mensagem, opcoes) {
    opcoes = opcoes || {};
    clearTimeout(toastTimer);
    toastEl.className = 'toast toast-' + (opcoes.tipo || 'info');
    toastEl.innerHTML = '<span class="toast-msg">' + ui.esc(mensagem) + '</span>' +
      (opcoes.acao ? '<button type="button" class="toast-botao">' + ui.esc(opcoes.acao.rotulo) + '</button>' : '');
    toastEl.setAttribute('role', opcoes.tipo === 'erro' ? 'alert' : 'status');
    toastEl.hidden = false;
    if (opcoes.acao) {
      toastEl.querySelector('.toast-botao').addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        ui.ocultarToast();
        opcoes.acao.fn();
      });
    }
    var duracao = opcoes.duracao || (opcoes.acao ? 7000 : (opcoes.tipo === 'erro' ? 4500 : 2800));
    toastTimer = setTimeout(ui.ocultarToast, duracao);
  };

  /* ---------- Modal (janela que sobe da parte de baixo) ---------- */

  var modalEl;
  var folhaEl;

  /**
   * Abre (ou troca o conteúdo) da janela.
   * opcoes: { foco: seletor do campo que recebe o cursor, selecionar: bool }
   * O foco é aplicado na mesma hora (necessário para o iPhone abrir o teclado).
   */
  ui.abrirModal = function (html, opcoes) {
    opcoes = opcoes || {};
    var jaAberto = !modalEl.hidden;
    folhaEl.innerHTML = html;
    modalEl.hidden = false;
    document.body.classList.add('modal-aberto');
    if (!jaAberto) folhaEl.classList.add('folha-entrando');
    folhaEl.scrollTop = 0;
    ajustarViewport();
    ui.bloquearCliques(250);

    // Botões perigosos ficam desativados por um instante (evita confirmação acidental).
    Array.prototype.forEach.call(folhaEl.querySelectorAll('[data-atraso]'), function (botao) {
      botao.disabled = true;
      setTimeout(function () { botao.disabled = false; }, Number(botao.getAttribute('data-atraso')) || 600);
    });

    if (opcoes.foco) {
      var campo = folhaEl.querySelector(opcoes.foco);
      if (campo) {
        try { campo.focus({ preventScroll: true }); } catch (e) { campo.focus(); }
        if (opcoes.selecionar && campo.value) {
          try { campo.setSelectionRange(0, campo.value.length); } catch (e2) { /* ignora */ }
        }
      }
    }
  };

  ui.fecharModal = function () {
    if (!modalEl || modalEl.hidden) return;
    var ativo = document.activeElement;
    if (ativo && folhaEl.contains(ativo) && ativo.blur) ativo.blur();
    modalEl.hidden = true;
    folhaEl.innerHTML = '';
    folhaEl.classList.remove('folha-entrando');
    document.body.classList.remove('modal-aberto');
    ui.bloquearCliques(350);
  };

  ui.modalAberto = function () { return !!modalEl && !modalEl.hidden; };
  ui.folha = function () { return folhaEl; };

  /* ---------- Teclado virtual do iPhone ---------- */

  // A janela acompanha a área visível (visualViewport), assim os botões de
  // confirmação ficam logo acima do teclado em vez de escondidos atrás dele.
  function ajustarViewport() {
    var vv = window.visualViewport;
    var altura = vv ? vv.height : window.innerHeight;
    var topo = vv ? vv.offsetTop : 0;
    var raiz = document.documentElement;
    raiz.style.setProperty('--vv-altura', Math.round(altura) + 'px');
    raiz.style.setProperty('--vv-topo', Math.round(topo) + 'px');
    raiz.classList.toggle('teclado-aberto', window.innerHeight - altura > 120);
  }
  ui.ajustarViewport = ajustarViewport;

  /* ---------- Arquivos ---------- */

  function baixar(nome, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = nome;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 5000);
    return 'baixado';
  }

  /**
   * Salva um arquivo. No iPhone abre o menu Compartilhar (Salvar em Arquivos,
   * WhatsApp, AirDrop...). No computador faz o download normal.
   * Resolve com 'compartilhado' | 'baixado' | 'cancelado'.
   */
  ui.salvarArquivo = function (nome, conteudo, tipo) {
    var blob = new Blob([conteudo], { type: tipo });
    var toque = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (toque && navigator.share && navigator.canShare && typeof File === 'function') {
      try {
        var arquivo = new File([blob], nome, { type: tipo });
        if (navigator.canShare({ files: [arquivo] })) {
          return navigator.share({ files: [arquivo], title: nome }).then(function () {
            return 'compartilhado';
          }, function (erro) {
            if (erro && erro.name === 'AbortError') return 'cancelado';
            return baixar(nome, blob);
          });
        }
      } catch (e) { /* cai no download */ }
    }
    return Promise.resolve(baixar(nome, blob));
  };

  /* ---------- Inicialização ---------- */

  ui.iniciar = function () {
    toastEl = document.getElementById('toast');
    modalEl = document.getElementById('modal');
    folhaEl = document.getElementById('folha');
    folhaEl.addEventListener('animationend', function () { folhaEl.classList.remove('folha-entrando'); });
    ajustarViewport();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', ajustarViewport);
      window.visualViewport.addEventListener('scroll', ajustarViewport);
    }
    window.addEventListener('resize', ajustarViewport);
    window.addEventListener('orientationchange', ajustarViewport);
  };

  window.Comandas = window.Comandas || {};
  window.Comandas.ui = ui;
})();
