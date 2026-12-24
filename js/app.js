/*
 * app.js — Telas, navegação e interações do controle de comandas.
 *
 * Telas (pelo endereço #):
 *   #/              Comandas abertas (painel)
 *   #/historico     Comandas fechadas
 *   #/backup        Backup e configurações
 *   #/comanda/ID    Detalhes de uma comanda
 *
 * Toda alteração passa por alterar(): aplica a regra em uma cópia dos dados,
 * salva imediatamente no LocalStorage e só então atualiza a tela.
 */
(function () {
  'use strict';

  var C = window.Comandas;
  var core = C.core;
  var storage = C.storage;
  var ui = C.ui;
  var sync = C.sync;
  var esc = ui.esc;
  var moeda = core.formatarMoeda;

  var VERSAO_APP = '1.2.0';
  var DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

  var ICONE_VOLTAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  var ICONE_BUSCA = '<svg class="busca-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>';
  var ICONE_INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>';

  var tela;
  var barra;

  var estado = {
    dados: core.dadosVazios(),
    revisao: 0,
    rota: { nome: 'painel' },
    busca: { painel: '', historico: '' },
    scroll: {},
    nav: null,          // { origem } quando a comanda foi aberta a partir de outra tela do app
    navPendente: null,
    itemCtx: null,      // { comandaId, itemId } da janela de produto aberta
    conflito: null,     // adição aguardando decisão sobre o preço
    importacao: null,   // backup lido aguardando confirmação
    restauracao: null,  // dados baixados da planilha aguardando confirmação
    conectando: false,
    aviso: null,        // { texto, tipo, fixo, salvamento }
    salvamentoFalhou: false,
    persistenciaPedida: false
  };

  /* ================================================================== */
  /* Utilitários                                                         */
  /* ================================================================== */

  function plural(n, um, varios) { return n === 1 ? um : varios; }

  function buscar(id) { return core.buscarComanda(estado.dados, id); }

  function abertas() {
    return estado.dados.comandas
      .filter(function (c) { return c.status === core.ABERTA; })
      .sort(function (a, b) { return b.numero - a.numero; });
  }

  function fechadas() {
    return estado.dados.comandas
      .filter(function (c) { return c.status === core.FECHADA; })
      .sort(function (a, b) { return (b.fechadaEm || 0) - (a.fechadaEm || 0) || b.numero - a.numero; });
  }

  function hojeTexto() {
    var d = new Date();
    return DIAS[d.getDay()] + ', ' + core.formatarData(d.getTime()).slice(0, 5);
  }

  function aberturaCurta(ts) {
    if (core.mesmoDia(ts, Date.now())) return 'às ' + core.formatarHora(ts);
    return 'em ' + core.formatarData(ts).slice(0, 5) + ' às ' + core.formatarHora(ts);
  }

  function infoConsumo(t) {
    if (!t.produtos) return 'Nenhum consumo registrado';
    return t.produtos + ' ' + plural(t.produtos, 'produto', 'produtos') + ' · ' +
      t.unidades + ' ' + plural(t.unidades, 'unidade', 'unidades');
  }

  function carimboArquivo(ts) {
    var d = new Date(ts);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + 'h' + p(d.getMinutes());
  }

  function campo(form, nome) { return form.elements.namedItem(nome); }

  function mostrarErro(form, id, mensagem, entrada) {
    var el = form.querySelector('#' + id);
    if (el) { el.textContent = mensagem; el.hidden = false; }
    if (entrada) {
      entrada.classList.add('invalida');
      try { entrada.focus({ preventScroll: true }); } catch (e) { entrada.focus(); }
    }
  }

  function limparErros(form) {
    Array.prototype.forEach.call(form.querySelectorAll('.erro-campo'), function (el) { el.hidden = true; el.textContent = ''; });
    Array.prototype.forEach.call(form.querySelectorAll('.invalida'), function (el) { el.classList.remove('invalida'); });
  }

  function acaoDesfazer(token, mensagem) {
    return { rotulo: 'DESFAZER', fn: function () { desfazer(token, mensagem); } };
  }

  /* ================================================================== */
  /* Dados: carregar, alterar, salvar, desfazer                          */
  /* ================================================================== */

  function definirAviso(texto, tipo, fixo, salvamento) {
    estado.aviso = { texto: texto, tipo: tipo || 'alerta', fixo: !!fixo, salvamento: !!salvamento };
  }

  function carregarDados() {
    var r = storage.carregar();
    estado.dados = r.dados;
    estado.revisao += 1;
    if (r.erro) {
      definirAviso(r.erro, 'erro', !storage.disponivel);
    } else if (r.recuperado) {
      definirAviso('Os dados salvos estavam danificados e a última versão válida foi recuperada. Confira as comandas e faça um backup.', 'alerta');
    } else if (r.avisos.length) {
      definirAviso('Alguns registros salvos foram corrigidos automaticamente (' + r.avisos.length + ' ' +
        plural(r.avisos.length, 'ajuste', 'ajustes') + '). Recomendamos exportar um backup.', 'alerta');
      if (window.console) console.warn('Ajustes aplicados aos dados:', r.avisos);
    }
    if (r.precisaSalvar) persistir();
  }

  function persistir() {
    try {
      storage.salvar(estado.dados);
      if (estado.salvamentoFalhou) {
        estado.salvamentoFalhou = false;
        if (estado.aviso && estado.aviso.salvamento) estado.aviso = null;
      }
      return true;
    } catch (e) {
      estado.salvamentoFalhou = true;
      definirAviso('ATENÇÃO: não foi possível salvar no aparelho. ' + e.message +
        ' Exporte um backup agora para não perder as comandas.', 'erro', true, true);
      return false;
    }
  }

  /**
   * Aplica uma alteração com segurança: a regra trabalha em uma cópia; se ela
   * recusar (ex.: comanda fechada), nada muda. Depois grava na hora.
   */
  function alterar(mutador) {
    var antes = JSON.stringify(estado.dados);
    var copia = JSON.parse(antes);
    var resultado = mutador(copia);
    estado.dados = copia;
    estado.revisao += 1;
    persistir();
    sync.registrarAlteracao(antes, estado.dados);
    if (!estado.persistenciaPedida) {
      estado.persistenciaPedida = true;
      storage.pedirPersistencia();
    }
    return { resultado: resultado, token: { antes: antes, revisao: estado.revisao } };
  }

  function desfazer(token, mensagem) {
    if (!token || token.revisao !== estado.revisao) {
      ui.toast('Não foi possível desfazer: houve outra alteração depois.', { tipo: 'erro' });
      return;
    }
    var anterior = JSON.parse(token.antes);
    // A numeração nunca volta atrás (números não são reaproveitados).
    anterior.proximoNumero = Math.max(anterior.proximoNumero, core.proximoNumeroSeguro(estado.dados));
    var atual = estado.dados;
    estado.dados = anterior;
    estado.revisao += 1;
    persistir();
    sync.registrarAlteracao(atual, estado.dados);
    ui.fecharModal();
    render();
    ui.toast(mensagem || 'Alteração desfeita.', { tipo: 'info' });
  }

  /** Executa uma ação mostrando mensagens amigáveis em caso de erro. */
  function executar(fn) {
    try {
      return fn();
    } catch (e) {
      if (e && e.name === 'ErroRegra') {
        ui.toast(e.message, { tipo: 'erro' });
      } else {
        if (window.console) console.error(e);
        ui.toast('Algo deu errado: ' + ((e && e.message) || e) + '. Seus dados salvos não foram alterados.', { tipo: 'erro', duracao: 6000 });
      }
      return undefined;
    }
  }

  /* ================================================================== */
  /* Navegação                                                           */
  /* ================================================================== */

  function hashAtual() {
    var h = location.hash || '';
    return (h === '' || h === '#') ? '#/' : h;
  }

  function lerRota() {
    var partes = hashAtual().replace(/^#\/?/, '').split('/');
    if (partes[0] === 'historico') return { nome: 'historico' };
    if (partes[0] === 'backup') return { nome: 'backup' };
    if (partes[0] === 'comanda' && partes[1]) return { nome: 'comanda', id: decodeURIComponent(partes[1]) };
    return { nome: 'painel' };
  }

  function chaveRota(r) { return r.nome + (r.id ? ':' + r.id : ''); }

  function irPara(hash, substituir) {
    if (hashAtual() === hash) {
      aoMudarRota();
      return;
    }
    if (substituir) location.replace(hash);
    else location.hash = hash;
  }

  function abrirTelaComanda(id) {
    estado.navPendente = { origem: hashAtual() };
    irPara('#/comanda/' + encodeURIComponent(id));
  }

  /** Volta para o destino usando o "voltar" do navegador quando possível. */
  function voltarPara(destino) {
    if (estado.nav && estado.nav.origem === destino) history.back();
    else irPara(destino, true);
  }

  function aoMudarRota() {
    estado.scroll[chaveRota(estado.rota)] = window.scrollY;
    var nova = lerRota();
    estado.nav = nova.nome === 'comanda' ? estado.navPendente : null;
    estado.navPendente = null;
    estado.rota = nova;
    ui.fecharModal();
    render();
    window.scrollTo(0, nova.nome === 'comanda' ? 0 : (estado.scroll[chaveRota(nova)] || 0));
  }

  /* ================================================================== */
  /* Renderização                                                        */
  /* ================================================================== */

  function render() {
    var r = estado.rota;
    document.body.setAttribute('data-tela', r.nome);
    atualizarAbas();
    if (r.nome === 'historico') renderHistorico();
    else if (r.nome === 'backup') renderBackup();
    else if (r.nome === 'comanda') renderComanda(r.id);
    else renderPainel();
  }

  function atualizarAbas() {
    var qtd = abertas().length;
    Array.prototype.forEach.call(document.querySelectorAll('.aba'), function (a) {
      if (a.getAttribute('data-aba') === estado.rota.nome) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    var badge = document.getElementById('badge-abertas');
    badge.textContent = qtd;
    badge.hidden = qtd === 0;
  }

  function definirBarra(html) {
    barra.innerHTML = html ? '<div class="barra-interna">' + html + '</div>' : '';
  }

  function htmlAviso() {
    var a = estado.aviso;
    if (!a) return '';
    return '<div class="aviso aviso-' + a.tipo + '" role="alert"><div style="flex:1"><p>' + esc(a.texto) + '</p>' +
      (a.salvamento ? '<button type="button" class="botao botao-secundario" data-acao="exportar-json">EXPORTAR BACKUP AGORA</button>' : '') +
      '</div>' +
      (a.fixo ? '' : '<button type="button" class="aviso-fechar" data-acao="fechar-aviso" aria-label="Dispensar aviso">✕</button>') +
      '</div>';
  }

  function htmlVazio(titulo, texto) {
    return '<div class="vazio"><p class="vazio-titulo">' + titulo + '</p><p>' + texto + '</p></div>';
  }

  function campoBusca(qual, placeholder) {
    var v = estado.busca[qual] || '';
    return '<div class="busca">' + ICONE_BUSCA +
      '<input class="entrada" type="search" data-busca="' + qual + '" placeholder="' + placeholder + '" value="' + esc(v) + '"' +
      ' enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="' + placeholder + '">' +
      '<button type="button" class="busca-limpar" data-acao="limpar-busca" data-busca="' + qual + '" aria-label="Limpar busca"' + (v ? '' : ' hidden') + '>✕</button>' +
      '</div>';
  }

  function atualizarBotaoLimpar(qual) {
    var b = tela.querySelector('.busca-limpar[data-busca="' + qual + '"]');
    if (b) b.hidden = !estado.busca[qual];
  }

  /** Bloco de total no resumo: verde só quando completo; âmbar se há produtos sem preço. */
  function htmlResumoTotal(rotulo, r) {
    var incompleto = r.produtosSemPreco > 0;
    return '<div class="resumo-bloco"><span class="resumo-rotulo">' + rotulo + (incompleto ? ' (conhecido)' : '') + '</span>' +
      '<strong class="resumo-valor ' + (incompleto ? 'valor-ambar' : 'valor-verde') + '" id="resumo-total">' + moeda(r.totalConhecido) + '</strong>' +
      (incompleto ? '<span class="resumo-alerta">+ ' + r.produtosSemPreco + ' ' + plural(r.produtosSemPreco, 'produto', 'produtos') + ' sem preço</span>' : '') +
    '</div>';
  }

  function htmlValorCard(t) {
    if (!t.produtos) return '<span class="card-valor card-valor-vazio">Sem consumo</span>';
    if (t.completo) return '<span class="card-valor valor-verde">' + moeda(t.totalConhecido) + '</span>';
    return '<span class="card-valor valor-ambar">' + moeda(t.totalConhecido) + '</span>' +
      '<span class="card-pendente">+ ' + t.produtosSemPreco + ' sem preço</span>';
  }

  /* ----------------------- Planilha do Google ---------------------- */

  function quandoCurto(ts) {
    return core.mesmoDia(ts, Date.now()) ? core.formatarHora(ts) : core.formatarData(ts).slice(0, 5);
  }

  function textoPlanilhaCurto(s) {
    if (s.nivel === 'desligado') return 'Sem planilha';
    if (s.nivel === 'erro') return 'Erro na planilha';
    if (s.nivel === 'pendente') return s.pendentes + ' sem enviar';
    if (s.nivel === 'enviando') return 'Salvando…';
    return s.ultimaSyncEm ? 'Salvo ' + quandoCurto(s.ultimaSyncEm) : 'Planilha ok';
  }

  function textoPlanilhaLongo(s) {
    if (s.nivel === 'desligado') return 'Planilha do Google não conectada. Toque para configurar.';
    if (s.nivel === 'erro') return 'A planilha recusou o envio: ' + s.erro.mensagem;
    if (s.nivel === 'pendente') return s.pendentes + ' ' + plural(s.pendentes, 'alteração aguardando', 'alterações aguardando') + ' internet para ir para a planilha.';
    if (s.nivel === 'enviando') return 'Enviando para a planilha.';
    return 'Tudo salvo na planilha' + (s.ultimaSyncEm ? ' às ' + core.formatarHora(s.ultimaSyncEm) : '') + '.';
  }

  /** Indicador pequeno (painel, histórico e comanda). Toque leva à tela de Backup. */
  function htmlPillPlanilha() {
    var s = sync.status();
    return '<button type="button" class="pill-planilha nivel-' + s.nivel + '" data-acao="ir-backup" aria-label="' + esc(textoPlanilhaLongo(s)) + '">' +
      '<span class="ponto" aria-hidden="true"></span><span class="pill-texto">' + esc(textoPlanilhaCurto(s)) + '</span></button>';
  }

  function htmlSituacaoPlanilha(s) {
    var titulo;
    var detalhe = '';
    if (s.nivel === 'erro') {
      titulo = 'A planilha recusou o envio';
      detalhe = s.erro.mensagem + ' As alterações continuam guardadas neste aparelho e serão reenviadas.';
    } else if (s.nivel === 'pendente') {
      titulo = 'Sem conexão: ' + s.pendentes + ' ' + plural(s.pendentes, 'alteração aguardando', 'alterações aguardando');
      detalhe = 'Estão guardadas neste aparelho e vão para a planilha sozinhas quando a internet voltar.';
    } else if (s.nivel === 'enviando') {
      titulo = 'Enviando para a planilha…';
      detalhe = s.pendentes ? s.pendentes + ' ' + plural(s.pendentes, 'alteração', 'alterações') + ' na fila.' : '';
    } else {
      titulo = 'Tudo salvo na planilha';
      detalhe = 'Cada alteração vai sozinha para a planilha em poucos segundos.';
    }
    return '<div class="situacao-planilha nivel-' + s.nivel + '"><span class="ponto" aria-hidden="true"></span><div>' +
        '<strong>' + esc(titulo) + '</strong>' + (detalhe ? '<span>' + esc(detalhe) + '</span>' : '') +
      '</div></div>' +
      '<p class="situacao-ultima">Última cópia na planilha: <b>' + (s.ultimaSyncEm ? core.formatarDataHora(s.ultimaSyncEm) : 'ainda não enviada') + '</b></p>';
  }

  /** Atualiza só os indicadores, sem redesenhar a tela (não atrapalha quem está digitando). */
  function atualizarIndicadores() {
    var s = sync.status();
    Array.prototype.forEach.call(document.querySelectorAll('.pill-planilha'), function (el) {
      el.className = 'pill-planilha nivel-' + s.nivel;
      el.setAttribute('aria-label', textoPlanilhaLongo(s));
      var t = el.querySelector('.pill-texto');
      if (t) t.textContent = textoPlanilhaCurto(s);
    });
    var sit = document.getElementById('planilha-situacao');
    if (sit) sit.innerHTML = htmlSituacaoPlanilha(s);
  }

  /** A planilha informou numeração maior (ex.: aparelho apagado): passa a usá-la. */
  function receberNumeroDaPlanilha(n) {
    if (n <= estado.dados.proximoNumero) return;
    estado.dados.proximoNumero = n;
    persistir(); // sem mudar a revisão: o DESFAZER continua valendo
    if (estado.rota.nome === 'backup' && !ui.modalAberto()) render();
  }

  /* ---------------------------- Painel ---------------------------- */

  function renderPainel() {
    var lista = abertas();
    var r = core.resumirComandas(lista);
    tela.innerHTML = htmlAviso() +
      '<header class="cabecalho">' +
        '<div class="cabecalho-linha"><p class="sobretitulo">Bar da Barbearia · ' + esc(hojeTexto()) + '</p>' + htmlPillPlanilha() + '</div>' +
        '<h1>Comandas abertas</h1>' +
      '</header>' +
      '<section class="resumo" aria-label="Resumo">' +
        '<div class="resumo-bloco"><span class="resumo-rotulo">Abertas</span><strong class="resumo-valor" id="resumo-qtd">' + r.quantidade + '</strong></div>' +
        htmlResumoTotal('Em aberto', r) +
      '</section>' +
      (lista.length ? campoBusca('painel', 'Buscar por nome ou número') : '') +
      '<div id="lista" class="lista"></div>';
    renderListaPainel();
    definirBarra('<button type="button" class="botao botao-primario botao-grande" data-acao="nova-comanda">+ NOVA COMANDA</button>');
  }

  function renderListaPainel() {
    var el = document.getElementById('lista');
    if (!el) return;
    var todas = abertas();
    var termo = estado.busca.painel;
    var lista = core.filtrarComandas(todas, termo);
    if (!todas.length) {
      el.innerHTML = htmlVazio('Nenhuma comanda aberta', 'Toque em <strong>+ NOVA COMANDA</strong> para começar.');
    } else if (!lista.length) {
      el.innerHTML = htmlVazio('Nada encontrado', 'Nenhuma comanda aberta com “' + esc(termo) + '”. Procure também no Histórico.');
    } else {
      el.innerHTML = lista.map(cardAberta).join('');
    }
    atualizarBotaoLimpar('painel');
  }

  function cardAberta(c) {
    var t = core.calcularTotais(c);
    return '<button type="button" class="card" data-acao="abrir-comanda" data-id="' + esc(c.id) + '">' +
      '<span class="card-numero">#' + c.numero + '</span>' +
      '<span class="card-corpo">' +
        '<span class="card-nome">' + esc(c.cliente) + '</span>' +
        '<span class="card-info">' + t.unidades + ' ' + plural(t.unidades, 'item', 'itens') + ' · aberta ' + aberturaCurta(c.abertaEm) + '</span>' +
      '</span>' +
      '<span class="card-direita">' + htmlValorCard(t) + '</span>' +
    '</button>';
  }

  /* --------------------------- Histórico --------------------------- */

  function renderHistorico() {
    var lista = fechadas();
    var r = core.resumirComandas(lista);
    tela.innerHTML = htmlAviso() +
      '<header class="cabecalho">' +
        '<div class="cabecalho-linha"><p class="sobretitulo">Comandas fechadas</p>' + htmlPillPlanilha() + '</div>' +
        '<h1>Histórico</h1>' +
      '</header>' +
      '<section class="resumo" aria-label="Resumo do histórico">' +
        '<div class="resumo-bloco"><span class="resumo-rotulo">Fechadas</span><strong class="resumo-valor">' + r.quantidade + '</strong></div>' +
        htmlResumoTotal('Total', r) +
      '</section>' +
      (lista.length ? campoBusca('historico', 'Buscar por nome ou número') : '') +
      '<div id="lista" class="lista"></div>';
    renderListaHistorico();
    definirBarra('');
  }

  function renderListaHistorico() {
    var el = document.getElementById('lista');
    if (!el) return;
    var todas = fechadas();
    var termo = estado.busca.historico;
    var lista = core.filtrarComandas(todas, termo);
    if (!todas.length) {
      el.innerHTML = htmlVazio('Nenhuma comanda fechada', 'Quando um cliente pagar e a comanda for fechada, ela aparece aqui.');
    } else if (!lista.length) {
      el.innerHTML = htmlVazio('Nada encontrado', 'Nenhuma comanda fechada com “' + esc(termo) + '”.');
    } else {
      // Agrupa pela data de fechamento.
      var html = '';
      var grupoAtual = null;
      var grupos = {};
      lista.forEach(function (c) {
        var chave = core.formatarData(c.fechadaEm);
        var g = grupos[chave] || (grupos[chave] = { qtd: 0, total: 0 });
        g.qtd += 1;
        g.total += core.calcularTotais(c).totalConhecido;
      });
      lista.forEach(function (c) {
        var chave = core.formatarData(c.fechadaEm);
        if (chave !== grupoAtual) {
          grupoAtual = chave;
          var g = grupos[chave];
          html += '<p class="grupo-data"><span>' + esc(chave) + '</span><span>' + g.qtd + ' ' + plural(g.qtd, 'comanda', 'comandas') + ' · ' + moeda(g.total) + '</span></p>';
        }
        html += cardFechada(c);
      });
      el.innerHTML = html;
    }
    atualizarBotaoLimpar('historico');
  }

  function cardFechada(c) {
    var t = core.calcularTotais(c);
    return '<button type="button" class="card card-fechada" data-acao="abrir-comanda" data-id="' + esc(c.id) + '">' +
      '<span class="card-numero">#' + c.numero + '</span>' +
      '<span class="card-corpo">' +
        '<span class="card-nome">' + esc(c.cliente) + '</span>' +
        '<span class="card-info">' + t.unidades + ' ' + plural(t.unidades, 'item', 'itens') + ' · ' + t.produtos + ' ' + plural(t.produtos, 'produto', 'produtos') + '</span>' +
      '</span>' +
      '<span class="card-direita">' + htmlValorCard(t) + '</span>' +
      '<span class="card-datas">' +
        '<span><b>Abertura:</b> ' + core.formatarDataHora(c.abertaEm) + '</span>' +
        '<span><b>Fechamento:</b> ' + core.formatarDataHora(c.fechadaEm) + '</span>' +
      '</span>' +
    '</button>';
  }

  /* ----------------------- Detalhes da comanda ---------------------- */

  function renderComanda(id) {
    var c = buscar(id);
    if (!c) {
      tela.innerHTML = htmlAviso() + htmlVazio('Comanda não encontrada', 'Ela pode ter sido removida ou o endereço está incorreto.');
      definirBarra('<button type="button" class="botao botao-secundario botao-grande" data-acao="ir-painel">VOLTAR AO PAINEL</button>');
      return;
    }
    var aberta = c.status === core.ABERTA;
    var t = core.calcularTotais(c);

    tela.innerHTML = htmlAviso() +
      '<header class="cabecalho-comanda' + (aberta ? '' : ' fechada') + '">' +
        '<div class="linha-topo">' +
          '<span class="numero-comanda">Comanda #' + c.numero + '</span>' +
          '<span class="status ' + (aberta ? 'status-aberta' : 'status-fechada') + '">' + c.status + '</span>' +
        '</div>' +
        '<h1 class="nome-cliente">' + esc(c.cliente) + '</h1>' +
        '<p class="horario">Abertura: <b>' + core.formatarDataHora(c.abertaEm) + '</b></p>' +
        (c.fechadaEm ? '<p class="horario">Fechamento: <b>' + core.formatarDataHora(c.fechadaEm) + '</b></p>' : '') +
        '<div class="linha-planilha">' + htmlPillPlanilha() + '</div>' +
      '</header>' +
      (aberta ? '' : '<div class="faixa-fechada">COMANDA FECHADA · SOMENTE LEITURA<small>Não pode receber novos consumos.</small></div>') +
      htmlTotal(t) +
      htmlTabela(c, aberta) +
      (aberta ? htmlAcoesAberta(c) : htmlAcoesFechada(c));

    if (aberta) {
      definirBarra(
        '<button type="button" class="botao botao-voltar" data-acao="voltar" aria-label="Voltar ao painel">' + ICONE_VOLTAR + '</button>' +
        '<button type="button" class="botao botao-primario botao-grande" data-acao="adicionar-consumo">+ ADICIONAR CONSUMO</button>'
      );
    } else {
      definirBarra('<button type="button" class="botao botao-secundario botao-grande" data-acao="voltar">‹ VOLTAR AO HISTÓRICO</button>');
    }
  }

  function htmlTotal(t) {
    if (t.completo) {
      return '<section class="total" aria-label="Total da comanda">' +
        '<span class="total-rotulo">TOTAL</span>' +
        '<strong class="total-valor valor-verde" id="total-valor">' + moeda(t.totalConhecido) + '</strong>' +
        '<span class="total-info">' + infoConsumo(t) + '</span>' +
      '</section>';
    }
    return '<section class="total total-incompleto" aria-label="Total da comanda">' +
      '<span class="total-rotulo">TOTAL CONHECIDO</span>' +
      '<strong class="total-valor valor-ambar" id="total-valor">' + moeda(t.totalConhecido) + '</strong>' +
      '<span class="total-info">' + infoConsumo(t) + '</span>' +
      '<div class="alerta-pendente" role="alert" id="alerta-pendente">⚠ EXISTEM PRODUTOS SEM PREÇO. TOTAL INCOMPLETO.' +
        '<span>Produtos sem preço: ' + t.produtosSemPreco + ' (' + t.unidadesSemPreco + ' ' + plural(t.unidadesSemPreco, 'unidade', 'unidades') + ')</span>' +
      '</div>' +
    '</section>';
  }

  function htmlTabela(c, editavel) {
    if (!c.itens.length) {
      return htmlVazio('Nenhum consumo ainda', editavel ? 'Toque em <strong>+ ADICIONAR CONSUMO</strong> lá embaixo.' : 'Esta comanda foi fechada sem consumos.');
    }
    var linhas = c.itens.map(function (it) {
      var sub = core.subtotalItem(it);
      var atributos = editavel
        ? ' class="linha-item" data-acao="item" role="button" tabindex="0" aria-label="' + esc(it.nome) + ': adicionar mais unidades"'
        : ' data-acao="item-bloqueado"';
      return '<tr data-id="' + esc(it.id) + '"' + atributos + '>' +
        '<td class="col-produto">' + esc(it.nome) + '</td>' +
        '<td class="col-qtd">' + it.quantidade + '</td>' +
        '<td class="col-unit">' + (it.precoCentavos == null ? '<span class="texto-ambar">—</span>' : moeda(it.precoCentavos)) + '</td>' +
        '<td class="col-sub">' + (sub == null ? '<span class="etiqueta-pendente">PENDENTE</span>' : moeda(sub)) + '</td>' +
      '</tr>';
    }).join('');
    return (editavel ? '<p class="dica">Toque em um produto para adicionar mais unidades.</p>' : '') +
      '<table class="tabela" id="tabela-itens">' +
        '<thead><tr><th class="col-produto">Produto</th><th class="col-qtd">Qtd</th><th class="col-unit">Unit.</th><th class="col-sub">Subtotal</th></tr></thead>' +
        '<tbody>' + linhas + '</tbody>' +
      '</table>';
  }

  function htmlAcoesAberta(c) {
    return '<div class="acoes-finais">' +
      '<button type="button" class="botao botao-perigo-contorno botao-grande" data-acao="fechar-comanda">FECHAR COMANDA / CLIENTE PAGOU</button>' +
      (c.itens.length ? '' : '<button type="button" class="botao-link" data-acao="excluir-comanda-vazia">Abriu por engano? Excluir esta comanda vazia</button>') +
    '</div>';
  }

  function htmlAcoesFechada(c) {
    return '<div class="acoes-finais">' +
      '<button type="button" class="botao botao-secundario botao-grande" data-acao="cliente-voltou" data-nome="' + esc(c.cliente) + '">CLIENTE VOLTOU? ABRIR NOVA COMANDA</button>' +
    '</div>';
  }

  function destacarItem(itemId) {
    var linha = tela.querySelector('tr[data-id="' + (window.CSS && CSS.escape ? CSS.escape(itemId) : itemId) + '"]');
    if (!linha) return;
    linha.classList.remove('destaque');
    void linha.offsetWidth;
    linha.classList.add('destaque');
    var r = linha.getBoundingClientRect();
    var limiteBaixo = window.innerHeight - 110;
    if (r.top < 0 || r.bottom > limiteBaixo) {
      try { linha.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { linha.scrollIntoView(); }
    }
  }

  /* ----------------------------- Backup ----------------------------- */

  function renderBackup() {
    var meta = storage.lerMeta();
    var qtdAbertas = abertas().length;
    var qtdFechadas = fechadas().length;
    var conectada = sync.configurado();
    tela.innerHTML = htmlAviso() +
      '<header class="cabecalho">' +
        '<p class="sobretitulo">Backup e configurações</p>' +
        '<h1>Backup</h1>' +
      '</header>' +
      (conectada
        ? '<section class="aviso-local aviso-ok">' + ICONE_INFO + '<div>' +
            '<p><strong>Os dados ficam neste aparelho e uma cópia vai sozinha para a sua planilha do Google.</strong></p>' +
            '<p>Se o aparelho perder os dados, eles voltam sozinhos da planilha ao abrir o app com internet.</p>' +
          '</div></section>'
        : '<section class="aviso-local">' + ICONE_INFO + '<div>' +
            '<p><strong>Os dados ficam salvos somente neste aparelho, dentro do navegador.</strong></p>' +
            '<p>Limpar os dados do Safari pode apagar todas as comandas. Conecte uma planilha do Google para ter uma cópia automática.</p>' +
          '</div></section>') +
      htmlCartaoPlanilha() +
      '<section class="cartao">' +
        '<p class="cartao-titulo">Situação</p>' +
        '<div class="estatisticas">' +
          '<div><span>Abertas</span><strong>' + qtdAbertas + '</strong></div>' +
          '<div><span>Fechadas</span><strong>' + qtdFechadas + '</strong></div>' +
          '<div><span>Próximo número</span><strong>#' + core.proximoNumeroSeguro(estado.dados) + '</strong></div>' +
          '<div><span>Total de comandas</span><strong>' + estado.dados.comandas.length + '</strong></div>' +
          '<div class="largo"><span>Último backup exportado</span><strong>' + (meta.ultimoBackupEm ? core.formatarDataHora(meta.ultimoBackupEm) : 'Nunca') + '</strong></div>' +
        '</div>' +
      '</section>' +
      '<section class="cartao">' +
        '<p class="cartao-titulo">Exportar</p>' +
        '<button type="button" class="botao botao-primario botao-grande botao-cheio" data-acao="exportar-json">EXPORTAR BACKUP (JSON)</button>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="exportar-csv">EXPORTAR PLANILHA (CSV / EXCEL)</button>' +
        '<p class="texto-suave" style="margin-top:10px">O backup JSON serve para restaurar tudo depois. A planilha CSV abre no Excel para consulta.</p>' +
      '</section>' +
      '<section class="cartao">' +
        '<p class="cartao-titulo">Restaurar</p>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="importar">IMPORTAR BACKUP (JSON)</button>' +
        '<input type="file" id="arquivo-importar" hidden>' +
        '<p class="texto-suave" style="margin-top:10px">Antes de substituir os dados atuais, será pedida uma confirmação.</p>' +
      '</section>' +
      '<section class="cartao">' +
        '<p class="cartao-titulo">Dicas para o iPhone</p>' +
        '<ul class="lista-dicas">' +
          '<li>No Safari, toque em <strong>Compartilhar → Adicionar à Tela de Início</strong> para abrir como aplicativo.</li>' +
          '<li>Depois disso, <strong>use sempre o ícone</strong>: os dados do ícone ficam separados dos dados do Safari.</li>' +
          '<li>O iPhone pode apagar dados de sites que ficam muitos dias sem uso. Por isso, <strong>exporte o backup</strong> (pode salvar em Arquivos ou enviar pelo WhatsApp).</li>' +
        '</ul>' +
      '</section>' +
      '<section class="cartao">' +
        '<p class="cartao-titulo">Zona de perigo</p>' +
        '<button type="button" class="botao botao-perigo-contorno botao-grande botao-cheio" data-acao="apagar-tudo">APAGAR TODOS OS DADOS</button>' +
        '<p class="texto-suave" style="margin-top:10px">Útil para começar do zero depois de testar. Pede confirmação.</p>' +
      '</section>' +
      '<p class="versao">Comandas · versão ' + VERSAO_APP + '</p>';
    definirBarra('');
  }

  function htmlCartaoPlanilha() {
    var cfg = sync.config();
    if (cfg) {
      return '<section class="cartao cartao-planilha">' +
        '<p class="cartao-titulo">Planilha do Google · cópia automática</p>' +
        '<div id="planilha-situacao">' + htmlSituacaoPlanilha(sync.status()) + '</div>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="sincronizar-agora">ENVIAR AGORA</button>' +
        (cfg.planilhaUrl ? '<a class="botao botao-secundario botao-grande botao-cheio" href="' + esc(cfg.planilhaUrl) + '" target="_blank" rel="noopener">ABRIR A PLANILHA</a>' : '') +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="restaurar-planilha">TRAZER DADOS DA PLANILHA</button>' +
        '<p class="texto-suave centro" style="margin-top:10px">Substitui as comandas deste aparelho pelas da planilha. Normalmente não é preciso: um aparelho vazio já recupera tudo sozinho.</p>' +
        (cfg.embutida ? '' : '<div class="centro"><button type="button" class="botao-link" data-acao="desconectar-planilha">Desconectar planilha</button></div>') +
      '</section>';
    }
    return '<section class="cartao cartao-planilha">' +
      '<p class="cartao-titulo">Planilha do Google · cópia automática</p>' +
      '<p class="texto-suave" style="margin-bottom:12px">Cada alteração vai sozinha para uma planilha sua. Sem internet, as alterações esperam aqui e são enviadas depois.</p>' +
      '<form class="form" data-form="conectar-planilha" novalidate autocomplete="off">' +
        '<label class="campo"><span class="campo-rotulo">Link do App da Web</span>' +
          '<input class="entrada" name="url" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go">' +
        '</label>' +
        '<p class="erro-campo" id="erro-planilha" hidden></p>' +
        '<button type="submit" class="botao botao-primario botao-grande botao-cheio" id="botao-conectar">CONECTAR PLANILHA</button>' +
      '</form>' +
      '<details class="passos">' +
        '<summary>Como criar a planilha (uma vez só, uns 5 minutos)</summary>' +
        '<ol>' +
          '<li>No computador, crie uma planilha nova no Google Planilhas (ex.: “Comandas do Bar”).</li>' +
          '<li>Menu <strong>Extensões → Apps Script</strong>. Apague o que estiver lá e cole o conteúdo do arquivo <strong>google-apps-script/Codigo.gs</strong> do projeto.</li>' +
          '<li><strong>Implantar → Nova implantação → App da Web</strong>. Executar como: <strong>Eu</strong>. Quem pode acessar: <strong>Qualquer pessoa</strong>. Implante e autorize (se aparecer “app não verificado”: Avançado → Acessar).</li>' +
          '<li>Copie o <strong>URL do app da Web</strong> (termina em /exec), mande para o iPhone e cole aqui.</li>' +
        '</ol>' +
      '</details>' +
    '</section>';
  }

  /* ================================================================== */
  /* Janelas (modais)                                                    */
  /* ================================================================== */

  function cabecalhoFolha(titulo, sub) {
    return '<div class="folha-alca" aria-hidden="true"></div>' +
      '<div class="folha-cabecalho">' +
        '<div class="folha-titulos"><h2 class="folha-titulo" id="modal-titulo">' + esc(titulo) + '</h2>' +
        (sub ? '<p class="folha-sub">' + esc(sub) + '</p>' : '') + '</div>' +
        '<button type="button" class="folha-fechar" data-acao="fechar-modal" aria-label="Fechar">✕</button>' +
      '</div>';
  }

  function htmlStepper(id, valor, min, max, grande) {
    return '<div class="stepper' + (grande ? ' stepper-grande' : '') + '" data-min="' + min + '" data-max="' + max + '">' +
      '<button type="button" class="stepper-botao" data-acao="stepper" data-delta="-1" aria-label="Diminuir">−</button>' +
      '<input class="entrada stepper-valor" id="' + id + '" name="qtd" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" value="' + valor + '" aria-label="Quantidade" autocomplete="off">' +
      '<button type="button" class="stepper-botao" data-acao="stepper" data-delta="1" aria-label="Aumentar">+</button>' +
    '</div>';
  }

  /* ------------------------- Nova comanda ------------------------- */

  function abrirNovaComanda(nomeInicial) {
    ui.abrirModal(
      '<form class="form" data-form="nova-comanda" novalidate autocomplete="off">' +
        cabecalhoFolha('Nova comanda', 'Número automático: #' + core.proximoNumeroSeguro(estado.dados)) +
        '<label class="campo"><span class="campo-rotulo">Nome do cliente *</span>' +
          '<input class="entrada" id="f-nome" name="cliente" type="text" maxlength="' + core.MAX_NOME + '" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="Ex.: João" value="' + esc(nomeInicial || '') + '">' +
        '</label>' +
        '<p class="erro-campo" id="erro-nome" hidden></p>' +
        '<div id="aviso-duplicado"></div>' +
        '<div class="folha-rodape">' +
          '<button type="submit" class="botao botao-primario botao-grande botao-cheio">ABRIR COMANDA</button>' +
        '</div>' +
      '</form>',
      { foco: '#f-nome' }
    );
  }

  function enviarNovaComanda(form, confirmado) {
    limparErros(form);
    var entrada = campo(form, 'cliente');
    var nome = core.limparTexto(entrada.value);
    if (!nome) {
      mostrarErro(form, 'erro-nome', 'Digite o nome do cliente.', entrada);
      return;
    }
    var repetidas = core.abertasComMesmoNome(estado.dados, nome);
    if (repetidas.length && !confirmado) {
      var d = repetidas[0];
      form.querySelector('#aviso-duplicado').innerHTML =
        '<div class="alerta alerta-ambar">Já existe comanda ABERTA para <strong>' + esc(d.cliente) + '</strong> (#' + d.numero + ').' +
          '<div class="botoes-linha">' +
            '<button type="button" class="botao botao-secundario" data-acao="abrir-comanda" data-id="' + esc(d.id) + '">IR PARA #' + d.numero + '</button>' +
            '<button type="button" class="botao botao-primario" data-acao="criar-mesmo-assim">CRIAR OUTRA</button>' +
          '</div>' +
        '</div>';
      return;
    }
    var r = alterar(function (dados) { return core.abrirComanda(dados, nome, Date.now()); });
    var c = r.resultado;
    ui.fecharModal();
    abrirTelaComanda(c.id);
    ui.toast('Comanda #' + c.numero + ' aberta para ' + c.cliente, { tipo: 'ok' });
  }

  /* ------------------------ Adicionar consumo ----------------------- */

  function abrirAdicionarConsumo(comandaId) {
    var c = buscar(comandaId);
    if (!c) return;
    if (c.status !== core.ABERTA) {
      ui.toast('Comanda fechada: não é possível adicionar consumos. Abra uma nova comanda.', { tipo: 'erro' });
      return;
    }
    var sugestoes = core.sugestoesProdutos(estado.dados, 12).map(function (s) {
      // Se o produto já está nesta comanda, sugere o preço desta comanda.
      var aqui = core.encontrarItemPorNome(c, s.nome);
      return aqui ? { nome: aqui.nome, precoCentavos: aqui.precoCentavos } : s;
    });
    var chips = sugestoes.map(function (s) {
      return '<button type="button" class="chip" data-acao="chip" data-nome="' + esc(s.nome) + '" data-preco="' + (s.precoCentavos == null ? '' : s.precoCentavos) + '">' +
        esc(s.nome) + (s.precoCentavos == null ? '' : '<small>' + moeda(s.precoCentavos) + '</small>') + '</button>';
    }).join('');

    ui.abrirModal(
      '<form class="form" data-form="consumo" data-comanda="' + esc(c.id) + '" novalidate autocomplete="off">' +
        cabecalhoFolha('Adicionar consumo', 'Comanda #' + c.numero + ' · ' + c.cliente) +
        '<label class="campo"><span class="campo-rotulo">Produto *</span>' +
          '<input class="entrada" id="f-produto" name="produto" type="text" maxlength="' + core.MAX_NOME + '" autocapitalize="sentences" autocorrect="off" spellcheck="false" enterkeyhint="next" placeholder="Ex.: Cerveja, Coca-Cola, Água">' +
        '</label>' +
        (chips ? '<div class="chips" aria-label="Produtos frequentes">' + chips + '</div>' : '') +
        '<p class="erro-campo" id="erro-produto" hidden></p>' +
        '<div class="dica-produto" id="dica-produto" hidden></div>' +
        '<div class="campos-linha">' +
          '<label class="campo"><span class="campo-rotulo">Valor unit. <em>(opcional)</em></span>' +
            '<span class="entrada-prefixo"><span>R$</span><input class="entrada" id="f-preco" name="preco" type="text" inputmode="decimal" enterkeyhint="done" maxlength="12" placeholder="0,00" autocomplete="off"></span>' +
          '</label>' +
          '<div class="campo"><span class="campo-rotulo">Quantidade</span>' + htmlStepper('f-qtd', 1, 1, core.MAX_QTD, false) + '</div>' +
        '</div>' +
        '<p class="erro-campo" id="erro-preco" hidden></p>' +
        '<p class="previa" id="previa-consumo"></p>' +
        '<div class="folha-rodape">' +
          '<button type="submit" class="botao botao-primario botao-grande botao-cheio">ADICIONAR À COMANDA</button>' +
        '</div>' +
      '</form>',
      { foco: '#f-produto' }
    );
  }

  function atualizarPreviaConsumo(form) {
    var c = buscar(form.getAttribute('data-comanda'));
    if (!c) return;
    var nome = core.limparTexto(campo(form, 'produto').value);
    var p = core.interpretarPreco(campo(form, 'preco').value);
    var q = core.interpretarQuantidade(campo(form, 'qtd').value);
    var dica = form.querySelector('#dica-produto');
    var previa = form.querySelector('#previa-consumo');
    var existente = nome ? core.encontrarItemPorNome(c, nome) : null;

    if (existente) {
      var html = 'Já está na comanda: <strong>' + existente.quantidade + ' ' + plural(existente.quantidade, 'unidade', 'unidades') + '</strong> · ' +
        (existente.precoCentavos == null ? '<span class="texto-ambar">sem preço</span>' : moeda(existente.precoCentavos) + ' cada') +
        '. A quantidade será somada.';
      if (p.valor != null && existente.precoCentavos != null && p.valor !== existente.precoCentavos) {
        html += '<br><span class="texto-ambar">Preço diferente do registrado: vamos pedir confirmação.</span>';
      }
      dica.innerHTML = html;
      dica.hidden = false;
    } else {
      dica.hidden = true;
    }

    if (!nome || q.erro || p.erro) {
      previa.innerHTML = '';
      return;
    }
    var preco = p.vazio ? (existente ? existente.precoCentavos : null) : p.valor;
    if (preco == null) previa.innerHTML = '<span class="texto-ambar">Sem preço: ficará PENDENTE (não é grátis).</span>';
    else previa.innerHTML = q.valor + ' × ' + moeda(preco) + ' = <strong>' + moeda(q.valor * preco) + '</strong>';
  }

  function enviarConsumo(form) {
    limparErros(form);
    var comandaId = form.getAttribute('data-comanda');
    var entradaNome = campo(form, 'produto');
    var entradaPreco = campo(form, 'preco');
    var entradaQtd = campo(form, 'qtd');
    var nome = core.limparTexto(entradaNome.value);
    if (!nome) {
      mostrarErro(form, 'erro-produto', 'Digite o nome do produto.', entradaNome);
      return;
    }
    var p = core.interpretarPreco(entradaPreco.value);
    if (p.erro) {
      mostrarErro(form, 'erro-preco', p.erro, entradaPreco);
      return;
    }
    var q = core.interpretarQuantidade(entradaQtd.value);
    if (q.erro) {
      mostrarErro(form, 'erro-preco', q.erro, entradaQtd);
      return;
    }
    var c = buscar(comandaId);
    var entrada = { nome: nome, quantidade: q.valor, precoCentavos: p.vazio ? null : p.valor };
    var analise = core.analisarAdicao(c, nome, entrada.precoCentavos);
    if (analise.tipo === 'conflito-preco') {
      abrirConflitoPreco(comandaId, entrada, analise.item);
      return;
    }
    efetivarConsumo(comandaId, entrada);
  }

  function efetivarConsumo(comandaId, entrada) {
    var r = alterar(function (dados) {
      return core.adicionarConsumo(core.buscarComanda(dados, comandaId), entrada, Date.now());
    });
    var item = r.resultado.item;
    ui.fecharModal();
    render();
    destacarItem(item.id);
    var msg = r.resultado.acao === 'somado'
      ? '+' + entrada.quantidade + ' ' + item.nome + ' → total ' + item.quantidade
      : entrada.quantidade + '× ' + item.nome + ' adicionado';
    ui.toast('✓ ' + msg, { tipo: 'ok', acao: acaoDesfazer(r.token, 'Consumo desfeito.') });
  }

  function abrirConflitoPreco(comandaId, entrada, item) {
    estado.conflito = { comandaId: comandaId, entrada: entrada };
    var totalUnidades = item.quantidade + entrada.quantidade;
    ui.abrirModal(
      cabecalhoFolha('Preço diferente', item.nome) +
      '<p class="texto"><strong>' + esc(item.nome) + '</strong> já está nesta comanda por <strong>' + moeda(item.precoCentavos) + '</strong> cada.</p>' +
      '<p class="texto">Você informou <strong>' + moeda(entrada.precoCentavos) + '</strong>. O preço vale para todas as unidades deste produto na comanda (' + totalUnidades + ' no total).</p>' +
      '<p class="texto-suave">Qual preço usar?</p>' +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-primario botao-grande botao-cheio" data-acao="conflito" data-politica="substituir">USAR O NOVO: ' + moeda(entrada.precoCentavos) + '</button>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="conflito" data-politica="manter">MANTER O ATUAL: ' + moeda(item.precoCentavos) + '</button>' +
        '<button type="button" class="botao botao-texto botao-cheio" data-acao="fechar-modal">Cancelar (não adicionar)</button>' +
      '</div>'
    );
  }

  /* --------------------- Produto (mais unidades) -------------------- */

  function abrirItem(comandaId, itemId, modo) {
    var c = buscar(comandaId);
    var it = c && core.buscarItem(c, itemId);
    if (!c || !it) {
      ui.fecharModal();
      render();
      return;
    }
    if (c.status !== core.ABERTA) {
      ui.fecharModal();
      ui.toast('Comanda fechada: não pode receber alterações.', { tipo: 'erro' });
      return;
    }
    estado.itemCtx = { comandaId: comandaId, itemId: itemId };
    if (modo === 'remover') {
      ui.abrirModal(htmlItemRemover(c, it));
      atualizarPreviaItem(ui.folha().querySelector('form'));
    } else if (modo === 'preco') {
      ui.abrirModal(htmlItemPreco(c, it), { foco: '#f-novo-preco', selecionar: true });
      atualizarPreviaPreco(ui.folha().querySelector('form'));
    } else if (modo === 'excluir') {
      ui.abrirModal(htmlItemExcluir(c, it));
    } else {
      ui.abrirModal(htmlItemAdicionar(c, it));
      atualizarPreviaItem(ui.folha().querySelector('form'));
    }
  }

  function itemAtual() {
    var ctx = estado.itemCtx;
    var c = ctx && buscar(ctx.comandaId);
    var it = c && core.buscarItem(c, ctx.itemId);
    return it ? { comanda: c, item: it } : null;
  }

  function htmlItemAdicionar(c, it) {
    var pendente = it.precoCentavos == null;
    return cabecalhoFolha(it.nome, 'Comanda #' + c.numero + ' · ' + c.cliente) +
      '<div class="item-resumo">' +
        '<div><span>Quantidade atual</span><strong id="qtd-atual">' + it.quantidade + '</strong></div>' +
        '<div><span>Valor unitário</span>' + (pendente ? '<strong class="texto-ambar">PENDENTE</strong>' : '<strong>' + moeda(it.precoCentavos) + '</strong>') + '</div>' +
      '</div>' +
      (pendente ? '<button type="button" class="botao botao-ambar botao-cheio" data-acao="item-modo" data-modo="preco">INFORMAR PREÇO AGORA</button>' : '') +
      '<form class="form" data-form="item-adicionar" novalidate autocomplete="off">' +
        '<span class="campo-rotulo rotulo-centro">Adicionar quantas unidades?</span>' +
        htmlStepper('f-add', 1, 1, Math.max(1, core.MAX_QTD - it.quantidade), true) +
        '<p class="previa previa-centro" id="previa-item"></p>' +
        '<p class="erro-campo" id="erro-add" hidden></p>' +
        '<button type="submit" class="botao botao-primario botao-grande botao-cheio">CONFIRMAR ADIÇÃO</button>' +
      '</form>' +
      '<div class="corrigir">' +
        '<p class="corrigir-titulo">Corrigir este produto</p>' +
        '<div class="botoes-linha3">' +
          '<button type="button" class="botao botao-secundario" data-acao="item-modo" data-modo="preco">Alterar preço</button>' +
          '<button type="button" class="botao botao-secundario" data-acao="item-modo" data-modo="remover">Remover unid.</button>' +
          '<button type="button" class="botao botao-perigo-contorno" data-acao="item-modo" data-modo="excluir">Excluir</button>' +
        '</div>' +
      '</div>' +
      '<div class="folha-fim"></div>';
  }

  function htmlItemRemover(c, it) {
    return cabecalhoFolha('Remover unidades', it.nome) +
      '<p class="texto">Quantidade atual: <strong>' + it.quantidade + '</strong>. Use para corrigir um lançamento errado.</p>' +
      '<form class="form" data-form="item-remover" novalidate autocomplete="off">' +
        '<span class="campo-rotulo rotulo-centro">Remover quantas unidades?</span>' +
        htmlStepper('f-rem', 1, 1, it.quantidade, true) +
        '<p class="previa previa-centro" id="previa-item"></p>' +
        '<p class="erro-campo" id="erro-rem" hidden></p>' +
        '<div class="folha-rodape">' +
          '<button type="submit" class="botao botao-perigo botao-grande botao-cheio">CONFIRMAR REMOÇÃO</button>' +
          '<button type="button" class="botao botao-texto botao-cheio" data-acao="item-modo" data-modo="adicionar">‹ Voltar</button>' +
        '</div>' +
      '</form>';
  }

  function htmlItemPreco(c, it) {
    var pendente = it.precoCentavos == null;
    return '<form class="form" data-form="item-preco" novalidate autocomplete="off">' +
      cabecalhoFolha(pendente ? 'Informar preço' : 'Alterar preço', it.nome) +
      '<label class="campo"><span class="campo-rotulo">Valor unitário</span>' +
        '<span class="entrada-prefixo"><span>R$</span><input class="entrada" id="f-novo-preco" name="preco" type="text" inputmode="decimal" enterkeyhint="done" maxlength="12" placeholder="0,00" autocomplete="off" value="' + (pendente ? '' : core.formatarNumero(it.precoCentavos)) + '"></span>' +
      '</label>' +
      '<p class="erro-campo" id="erro-novo-preco" hidden></p>' +
      '<p class="texto-suave">Vale para as ' + it.quantidade + ' ' + plural(it.quantidade, 'unidade', 'unidades') + ' deste produto nesta comanda.</p>' +
      '<p class="previa" id="previa-preco"></p>' +
      '<div class="folha-rodape">' +
        '<button type="submit" class="botao botao-primario botao-grande botao-cheio">SALVAR PREÇO</button>' +
        (pendente ? '' : '<button type="button" class="botao botao-texto botao-cheio" data-acao="preco-limpar">Deixar sem preço (pendente)</button>') +
        '<button type="button" class="botao botao-texto botao-cheio" data-acao="item-modo" data-modo="adicionar">‹ Voltar</button>' +
      '</div>' +
    '</form>';
  }

  function htmlItemExcluir(c, it) {
    var sub = core.subtotalItem(it);
    return cabecalhoFolha('Excluir produto?', 'Comanda #' + c.numero + ' · ' + c.cliente) +
      '<p class="texto">Tem certeza que deseja excluir <strong>' + esc(it.nome) + '</strong> desta comanda?</p>' +
      '<div class="confirma-box">' +
        '<div class="confirma-linha"><span>Quantidade</span><strong>' + it.quantidade + '</strong></div>' +
        '<div class="confirma-linha"><span>Subtotal</span><strong>' + (sub == null ? '<span class="texto-ambar">PENDENTE</span>' : moeda(sub)) + '</strong></div>' +
      '</div>' +
      '<div class="alerta alerta-vermelho">O produto e todas as suas unidades serão removidos da comanda.</div>' +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-perigo botao-grande botao-cheio" data-acao="confirmar-excluir-item" data-atraso="600">SIM, EXCLUIR PRODUTO</button>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="item-modo" data-modo="adicionar">CANCELAR</button>' +
      '</div>';
  }

  function atualizarPreviaItem(form) {
    if (!form) return;
    var atual = itemAtual();
    if (!atual) return;
    var it = atual.item;
    var previa = form.querySelector('#previa-item');
    var q = core.interpretarQuantidade(campo(form, 'qtd').value);
    if (q.erro) {
      previa.innerHTML = '<span class="texto-ambar">' + esc(q.erro) + '</span>';
      return;
    }
    if (form.getAttribute('data-form') === 'item-remover') {
      if (q.valor >= it.quantidade) previa.innerHTML = '<span class="texto-ambar">Todas as unidades: o produto será EXCLUÍDO (pedimos confirmação).</span>';
      else previa.innerHTML = 'Vai ficar com <strong>' + (it.quantidade - q.valor) + '</strong> ' + plural(it.quantidade - q.valor, 'unidade', 'unidades');
      return;
    }
    var final = it.quantidade + q.valor;
    previa.innerHTML = it.quantidade + ' + ' + q.valor + ' = <strong>' + final + ' ' + plural(final, 'unidade', 'unidades') + '</strong>' +
      (it.precoCentavos == null ? '' : ' · ' + moeda(final * it.precoCentavos));
  }

  function atualizarPreviaPreco(form) {
    if (!form) return;
    var atual = itemAtual();
    if (!atual) return;
    var previa = form.querySelector('#previa-preco');
    var p = core.interpretarPreco(campo(form, 'preco').value);
    if (p.valor == null) {
      previa.innerHTML = '';
      return;
    }
    previa.innerHTML = atual.item.quantidade + ' × ' + moeda(p.valor) + ' = <strong>' + moeda(atual.item.quantidade * p.valor) + '</strong>';
  }

  function enviarItemAdicionar(form) {
    limparErros(form);
    var entrada = campo(form, 'qtd');
    var q = core.interpretarQuantidade(entrada.value);
    if (q.erro) {
      mostrarErro(form, 'erro-add', q.erro, entrada);
      return;
    }
    var ctx = estado.itemCtx;
    var r = alterar(function (dados) {
      return core.adicionarUnidades(core.buscarComanda(dados, ctx.comandaId), ctx.itemId, q.valor, Date.now());
    });
    ui.fecharModal();
    render();
    destacarItem(ctx.itemId);
    ui.toast('✓ +' + q.valor + ' ' + r.resultado.nome + ' → total ' + r.resultado.quantidade, { tipo: 'ok', acao: acaoDesfazer(r.token, 'Adição desfeita.') });
  }

  function enviarItemRemover(form) {
    limparErros(form);
    var entrada = campo(form, 'qtd');
    var q = core.interpretarQuantidade(entrada.value);
    if (q.erro) {
      mostrarErro(form, 'erro-rem', q.erro, entrada);
      return;
    }
    var ctx = estado.itemCtx;
    var atual = itemAtual();
    if (!atual) return;
    if (q.valor >= atual.item.quantidade) {
      abrirItem(ctx.comandaId, ctx.itemId, 'excluir');
      return;
    }
    var r = alterar(function (dados) {
      return core.removerUnidades(core.buscarComanda(dados, ctx.comandaId), ctx.itemId, q.valor, Date.now());
    });
    ui.fecharModal();
    render();
    destacarItem(ctx.itemId);
    ui.toast('−' + q.valor + ' ' + r.resultado.nome + ' → total ' + r.resultado.quantidade, { tipo: 'ok', acao: acaoDesfazer(r.token, 'Remoção desfeita.') });
  }

  function enviarItemPreco(form) {
    limparErros(form);
    var entrada = campo(form, 'preco');
    var p = core.interpretarPreco(entrada.value);
    if (p.vazio) {
      mostrarErro(form, 'erro-novo-preco', 'Digite o valor unitário.', entrada);
      return;
    }
    if (p.erro) {
      mostrarErro(form, 'erro-novo-preco', p.erro, entrada);
      return;
    }
    salvarPrecoItem(p.valor);
  }

  function salvarPrecoItem(precoCentavos) {
    var ctx = estado.itemCtx;
    var r = alterar(function (dados) {
      return core.alterarPreco(core.buscarComanda(dados, ctx.comandaId), ctx.itemId, precoCentavos, Date.now());
    });
    ui.fecharModal();
    render();
    destacarItem(ctx.itemId);
    var msg = precoCentavos == null
      ? r.resultado.nome + ': preço removido (pendente)'
      : '✓ ' + r.resultado.nome + ': ' + moeda(precoCentavos) + ' cada';
    ui.toast(msg, { tipo: 'ok', acao: acaoDesfazer(r.token, 'Alteração de preço desfeita.') });
  }

  /* ------------------------- Fechar comanda ------------------------- */

  function abrirFecharComanda(id) {
    var c = buscar(id);
    if (!c || c.status !== core.ABERTA) return;
    var t = core.calcularTotais(c);
    ui.abrirModal(
      cabecalhoFolha('Fechar comanda?', null) +
      '<p class="texto-forte">Tem certeza que deseja fechar esta comanda?</p>' +
      '<div class="confirma-box">' +
        '<div class="confirma-linha"><span>Cliente</span><strong>' + esc(c.cliente) + '</strong></div>' +
        '<div class="confirma-linha"><span>Comanda</span><strong>#' + c.numero + '</strong></div>' +
        '<div class="confirma-linha"><span>Consumo</span><strong>' + infoConsumo(t) + '</strong></div>' +
        '<div class="confirma-linha"><span>' + (t.completo ? 'Total' : 'Total conhecido') + '</span>' +
          '<strong class="confirma-total ' + (t.completo ? 'valor-verde' : 'valor-ambar') + '">' + moeda(t.totalConhecido) + '</strong></div>' +
      '</div>' +
      (t.completo ? '' : '<div class="alerta alerta-ambar">⚠ EXISTEM PRODUTOS SEM PREÇO. TOTAL INCOMPLETO.<br>' +
        t.produtosSemPreco + ' ' + plural(t.produtosSemPreco, 'produto sem preço não está somado', 'produtos sem preço não estão somados') + ' no total. Combine o valor com o cliente.</div>') +
      (t.produtos ? '' : '<div class="alerta alerta-ambar">Esta comanda não tem nenhum consumo registrado.</div>') +
      '<div class="alerta alerta-vermelho">Depois de fechada, ela <strong>não poderá receber novos consumos</strong>.</div>' +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-perigo botao-grande botao-cheio" data-acao="confirmar-fechar" data-id="' + esc(c.id) + '" data-atraso="700">SIM, CLIENTE PAGOU · FECHAR</button>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="fechar-modal">CANCELAR</button>' +
      '</div>'
    );
  }

  function confirmarFechar(id) {
    var r = alterar(function (dados) { return core.fecharComanda(core.buscarComanda(dados, id), Date.now()); });
    var c = r.resultado;
    var t = core.calcularTotais(c);
    ui.fecharModal();
    voltarPara('#/');
    ui.toast('Comanda #' + c.numero + ' (' + c.cliente + ') fechada · ' + moeda(t.totalConhecido) + (t.completo ? '' : ' (incompleto)'), {
      tipo: 'ok',
      acao: acaoDesfazer(r.token, 'Fechamento desfeito: comanda #' + c.numero + ' voltou a ficar aberta.')
    });
  }

  function abrirExcluirComandaVazia(id) {
    var c = buscar(id);
    if (!c) return;
    ui.abrirModal(
      cabecalhoFolha('Excluir comanda vazia?', 'Comanda #' + c.numero + ' · ' + c.cliente) +
      '<p class="texto">Use apenas se a comanda foi aberta por engano. Ela não tem consumos.</p>' +
      '<p class="texto-suave">O número #' + c.numero + ' não será reutilizado.</p>' +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-perigo botao-grande botao-cheio" data-acao="confirmar-excluir-comanda" data-id="' + esc(c.id) + '" data-atraso="600">SIM, EXCLUIR COMANDA</button>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="fechar-modal">CANCELAR</button>' +
      '</div>'
    );
  }

  /* ----------------------------- Backup ----------------------------- */

  function exportarJson() {
    var agora = Date.now();
    var nome = 'comandas-backup_' + carimboArquivo(agora) + '.json';
    var conteudo = JSON.stringify(core.montarBackup(estado.dados, agora), null, 2);
    ui.salvarArquivo(nome, conteudo, 'application/json').then(function (resultado) {
      if (resultado === 'cancelado') return;
      var meta = storage.lerMeta();
      meta.ultimoBackupEm = agora;
      storage.salvarMeta(meta);
      if (estado.rota.nome === 'backup' && !ui.modalAberto()) render();
      ui.toast('✓ Backup gerado: ' + nome, { tipo: 'ok' });
    });
  }

  function exportarCsv() {
    var agora = Date.now();
    var nome = 'comandas_' + carimboArquivo(agora) + '.csv';
    ui.salvarArquivo(nome, core.gerarCsv(estado.dados.comandas), 'text/csv').then(function (resultado) {
      if (resultado !== 'cancelado') ui.toast('✓ Planilha gerada: ' + nome, { tipo: 'ok' });
    });
  }

  function lerArquivoImportacao(arquivo) {
    if (!arquivo) return;
    if (arquivo.size > 20 * 1024 * 1024) {
      ui.toast('Arquivo grande demais para ser um backup.', { tipo: 'erro' });
      return;
    }
    var leitor = new FileReader();
    leitor.onload = function () {
      executar(function () {
        var r;
        try {
          r = core.lerBackup(String(leitor.result));
        } catch (e) {
          abrirErroImportacao(e && e.name === 'ErroRegra' ? e.message : 'Não foi possível ler o arquivo.');
          return;
        }
        estado.importacao = { dados: r.dados, avisos: r.avisos, exportadoEm: r.exportadoEm, nomeArquivo: arquivo.name };
        abrirConfirmarImportacao();
      });
    };
    leitor.onerror = function () { ui.toast('Não foi possível ler o arquivo.', { tipo: 'erro' }); };
    leitor.readAsText(arquivo);
  }

  function abrirErroImportacao(mensagem) {
    ui.abrirModal(
      cabecalhoFolha('Backup inválido', null) +
      '<div class="alerta alerta-vermelho">' + esc(mensagem) + '</div>' +
      '<p class="texto-suave">Nenhum dado foi alterado. Escolha um arquivo de backup gerado por este aplicativo (.json).</p>' +
      '<div class="folha-rodape"><button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="fechar-modal">ENTENDI</button></div>'
    );
  }

  function abrirConfirmarImportacao() {
    var imp = estado.importacao;
    var qtdAbertas = imp.dados.comandas.filter(function (c) { return c.status === core.ABERTA; }).length;
    var qtdAtual = estado.dados.comandas.length;
    ui.abrirModal(
      cabecalhoFolha('Importar backup?', imp.nomeArquivo) +
      '<div class="confirma-box">' +
        '<div class="confirma-linha"><span>Exportado em</span><strong>' + (imp.exportadoEm ? core.formatarDataHora(imp.exportadoEm) : '—') + '</strong></div>' +
        '<div class="confirma-linha"><span>Comandas no arquivo</span><strong>' + imp.dados.comandas.length + ' (' + qtdAbertas + ' ' + plural(qtdAbertas, 'aberta', 'abertas') + ')</strong></div>' +
        '<div class="confirma-linha"><span>Comandas atuais no aparelho</span><strong>' + qtdAtual + '</strong></div>' +
      '</div>' +
      (imp.avisos.length ? '<div class="alerta alerta-ambar">' + imp.avisos.length + ' ' + plural(imp.avisos.length, 'registro foi corrigido', 'registros foram corrigidos') + ' automaticamente durante a leitura.</div>' : '') +
      '<div class="alerta alerta-vermelho">Isso vai <strong>SUBSTITUIR todos os dados atuais</strong> deste aparelho pelos dados do arquivo.</div>' +
      '<div class="folha-rodape">' +
        (qtdAtual ? '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="exportar-json">EXPORTAR DADOS ATUAIS ANTES</button>' : '') +
        '<button type="button" class="botao botao-perigo botao-grande botao-cheio" data-acao="confirmar-importar" data-atraso="700">SIM, SUBSTITUIR DADOS</button>' +
        '<button type="button" class="botao botao-texto botao-cheio" data-acao="fechar-modal">Cancelar</button>' +
      '</div>'
    );
  }

  function confirmarImportar() {
    var imp = estado.importacao;
    if (!imp) return;
    var novos = JSON.parse(JSON.stringify(imp.dados));
    // Mantém a numeração sempre crescente neste aparelho.
    novos.proximoNumero = Math.max(core.proximoNumeroSeguro(novos), core.proximoNumeroSeguro(estado.dados));
    estado.dados = novos;
    estado.revisao += 1;
    persistir();
    sync.marcarTudo(); // envia o que veio do arquivo (nada é apagado da planilha)
    estado.importacao = null;
    estado.busca = { painel: '', historico: '' };
    ui.fecharModal();
    irPara('#/', true);
    ui.toast('✓ Backup importado: ' + novos.comandas.length + ' ' + plural(novos.comandas.length, 'comanda', 'comandas') + '.', { tipo: 'ok' });
  }

  function abrirApagarTudo() {
    var conectada = sync.configurado();
    var pendentes = conectada ? sync.status().pendentes : 0;
    ui.abrirModal(
      '<form class="form" data-form="apagar-tudo" novalidate autocomplete="off">' +
        cabecalhoFolha('Apagar todos os dados?', null) +
        (conectada
          ? '<div class="alerta alerta-vermelho">Isso apaga <strong>TODAS as comandas</strong> (abertas e histórico) <strong>deste aparelho</strong>. Não pode ser desfeito.</div>' +
            '<label class="opcao"><input type="checkbox" name="limparPlanilha"><span><strong>Apagar também a planilha do Google</strong><small>Marque só para apagar testes. Sem marcar, a planilha continua com tudo e a numeração segue de onde parou.</small></span></label>' +
            (pendentes ? '<div class="alerta alerta-ambar">' + pendentes + ' ' + plural(pendentes, 'alteração ainda não foi enviada', 'alterações ainda não foram enviadas') + ' para a planilha e ' + plural(pendentes, 'será perdida', 'serão perdidas') + '.</div>' : '')
          : '<div class="alerta alerta-vermelho">Isso apaga <strong>TODAS as comandas</strong> (abertas e histórico) deste aparelho e recomeça a numeração do #1. Não pode ser desfeito.</div>') +
        (estado.dados.comandas.length ? '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="exportar-json" style="margin-bottom:14px">EXPORTAR BACKUP ANTES</button>' : '') +
        '<label class="campo"><span class="campo-rotulo">Para confirmar, digite APAGAR</span>' +
          '<input class="entrada" id="f-apagar" name="confirmacao" type="text" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="done" autocomplete="off">' +
        '</label>' +
        '<p class="erro-campo" id="erro-apagar" hidden></p>' +
        '<div class="folha-rodape">' +
          '<button type="submit" class="botao botao-perigo botao-grande botao-cheio" id="botao-apagar" disabled>APAGAR TUDO</button>' +
          '<button type="button" class="botao botao-texto botao-cheio" data-acao="fechar-modal">Cancelar</button>' +
        '</div>' +
      '</form>'
    );
  }

  function enviarApagarTudo(form) {
    var entrada = campo(form, 'confirmacao');
    if (core.limparTexto(entrada.value).toUpperCase() !== 'APAGAR') {
      mostrarErro(form, 'erro-apagar', 'Digite APAGAR para confirmar.', entrada);
      return;
    }
    var marcado = campo(form, 'limparPlanilha');
    var limparPlanilha = !!(marcado && marcado.checked);

    function efetivar() {
      var anterior = estado.dados;
      estado.dados = core.dadosVazios();
      // Se a planilha continua com as comandas, a numeração segue (números não se repetem).
      if (sync.configurado() && !limparPlanilha) estado.dados.proximoNumero = core.proximoNumeroSeguro(anterior);
      estado.revisao += 1;
      persistir();
      sync.limparFila();
      storage.salvarMeta({});
      estado.busca = { painel: '', historico: '' };
      ui.fecharModal();
      irPara('#/', true);
      ui.toast(limparPlanilha ? 'Dados do aparelho e da planilha apagados.' : 'Todos os dados deste aparelho foram apagados.', { tipo: 'info' });
    }

    if (!limparPlanilha) {
      efetivar();
      return;
    }
    var botao = form.querySelector('#botao-apagar');
    botao.disabled = true;
    botao.textContent = 'APAGANDO A PLANILHA…';
    sync.limparPlanilha().then(efetivar, function (e) {
      botao.disabled = false;
      botao.textContent = 'APAGAR TUDO';
      mostrarErro(form, 'erro-apagar', 'Não foi possível apagar a planilha: ' + e.message.replace(/\.$/, '') + '. Nada foi apagado.');
    });
  }

  /* ----------------------- Planilha: ações ------------------------ */

  function enviarConectar(form) {
    if (estado.conectando) return;
    limparErros(form);
    var entradaUrl = campo(form, 'url');
    try {
      sync.validarUrl(entradaUrl.value);
    } catch (e) {
      mostrarErro(form, 'erro-planilha', e.message, entradaUrl);
      return;
    }
    var botao = form.querySelector('#botao-conectar');
    estado.conectando = true;
    botao.disabled = true;
    botao.textContent = 'CONECTANDO…';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();

    sync.conectar(entradaUrl.value).then(function () {
      estado.conectando = false;
      if (estado.rota.nome === 'backup' && !ui.modalAberto()) render();
      ui.toast('✓ Planilha conectada. Enviando as comandas…', { tipo: 'ok' });
      return sync.sincronizar().then(function (resp) {
        var locais = estado.dados.comandas.length;
        if (resp && resp.comandas > locais) abrirOfertaRestaurar(resp.comandas, locais);
        else ui.toast('✓ Tudo enviado para a planilha.', { tipo: 'ok' });
      }, function (e) {
        ui.toast('Planilha conectada, mas o envio falhou: ' + e.message + ' Vamos tentar de novo sozinhos.', { tipo: 'erro', duracao: 7000 });
      });
    }, function (e) {
      estado.conectando = false;
      botao.disabled = false;
      botao.textContent = 'CONECTAR PLANILHA';
      mostrarErro(form, 'erro-planilha', e.message);
    });
  }

  function abrirOfertaRestaurar(naPlanilha, locais) {
    ui.abrirModal(
      cabecalhoFolha('A planilha já tem comandas', null) +
      '<div class="confirma-box">' +
        '<div class="confirma-linha"><span>Comandas na planilha</span><strong>' + naPlanilha + '</strong></div>' +
        '<div class="confirma-linha"><span>Comandas neste aparelho</span><strong>' + locais + '</strong></div>' +
      '</div>' +
      '<p class="texto">Quer trazer para este aparelho as comandas que estão na planilha?</p>' +
      '<p class="texto-suave">Tudo o que estava neste aparelho já foi enviado para a planilha, então nada se perde.</p>' +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-primario botao-grande botao-cheio" data-acao="restaurar-planilha">TRAZER DA PLANILHA</button>' +
        '<button type="button" class="botao botao-texto botao-cheio" data-acao="fechar-modal">Agora não</button>' +
      '</div>'
    );
  }

  function restaurarDaPlanilha() {
    ui.abrirModal(
      cabecalhoFolha('Trazer dados da planilha', null) +
      '<p class="texto" id="restaurar-carregando">Conferindo a planilha… Aguarde alguns segundos.</p>' +
      '<div class="folha-rodape"><button type="button" class="botao botao-texto botao-cheio" data-acao="fechar-modal">Cancelar</button></div>'
    );
    var aindaEsperando = function () { return ui.modalAberto() && document.getElementById('restaurar-carregando'); };
    // Primeiro envia o que estiver pendente, para nada deste aparelho se perder.
    var antes = sync.status().pendentes ? sync.sincronizar() : Promise.resolve();
    antes.then(function () { return sync.baixar(); }).then(function (resp) {
      if (!aindaEsperando()) return;
      var r = core.validarDados(resp.dados);
      estado.restauracao = { dados: r.dados, corrigido: r.avisos.length > 0, avisos: r.avisos.length + (resp.avisos || []).length };
      abrirConfirmarRestauracao();
    }).catch(function (e) {
      if (!aindaEsperando()) return;
      ui.abrirModal(
        cabecalhoFolha('Não foi possível trazer os dados', null) +
        '<div class="alerta alerta-vermelho">' + esc((e && e.message) || String(e)) + '</div>' +
        '<p class="texto-suave">Nada foi alterado neste aparelho. Confira a internet e tente de novo.</p>' +
        '<div class="folha-rodape"><button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="fechar-modal">ENTENDI</button></div>'
      );
    });
  }

  function abrirConfirmarRestauracao() {
    var rest = estado.restauracao;
    var qtdAbertas = rest.dados.comandas.filter(function (c) { return c.status === core.ABERTA; }).length;
    ui.abrirModal(
      cabecalhoFolha('Trazer dados da planilha?', null) +
      '<div class="confirma-box">' +
        '<div class="confirma-linha"><span>Comandas na planilha</span><strong>' + rest.dados.comandas.length + ' (' + qtdAbertas + ' ' + plural(qtdAbertas, 'aberta', 'abertas') + ')</strong></div>' +
        '<div class="confirma-linha"><span>Comandas neste aparelho</span><strong>' + estado.dados.comandas.length + '</strong></div>' +
        '<div class="confirma-linha"><span>Próximo número</span><strong>#' + Math.max(rest.dados.proximoNumero, core.proximoNumeroSeguro(estado.dados)) + '</strong></div>' +
      '</div>' +
      (rest.avisos ? '<div class="alerta alerta-ambar">' + rest.avisos + ' ' + plural(rest.avisos, 'registro precisou', 'registros precisaram') + ' de correção automática.</div>' : '') +
      '<div class="alerta alerta-vermelho">As comandas deste aparelho serão <strong>substituídas</strong> pelas da planilha (tudo daqui já foi enviado para lá).</div>' +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-primario botao-grande botao-cheio" data-acao="confirmar-restaurar" data-atraso="700">SIM, TRAZER DA PLANILHA</button>' +
        '<button type="button" class="botao botao-texto botao-cheio" data-acao="fechar-modal">Cancelar</button>' +
      '</div>'
    );
  }

  /** Troca as comandas do aparelho pelas da planilha (a numeração nunca volta atrás). */
  function aplicarRestauracao(dados, corrigido) {
    var novos = JSON.parse(JSON.stringify(dados));
    novos.proximoNumero = Math.max(core.proximoNumeroSeguro(novos), core.proximoNumeroSeguro(estado.dados));
    estado.dados = novos;
    estado.revisao += 1;
    persistir();
    // Se algo foi corrigido (ex.: número repetido), devolve a versão corrigida para a planilha.
    if (corrigido) sync.marcarTudo(); else sync.limparFila();
    estado.busca = { painel: '', historico: '' };
    return novos;
  }

  function confirmarRestaurar() {
    var rest = estado.restauracao;
    if (!rest) return;
    var novos = aplicarRestauracao(rest.dados, rest.corrigido);
    estado.restauracao = null;
    ui.fecharModal();
    irPara('#/', true);
    ui.toast('✓ Dados trazidos da planilha: ' + novos.comandas.length + ' ' + plural(novos.comandas.length, 'comanda', 'comandas') + '.', { tipo: 'ok' });
  }

  /**
   * Link da planilha embutido: na primeira abertura deste aparelho (ou depois
   * que ele perdeu os dados), conecta sozinho. Aparelho vazio + planilha com
   * comandas = recupera tudo automaticamente. Aparelho com comandas = envia.
   */
  var primeiraEmAndamento = false;

  function prepararPlanilhaAutomatica() {
    if (primeiraEmAndamento || !sync.precisaPrimeiraConexao()) return;
    primeiraEmAndamento = true;
    sync.primeiraConexao().then(function (info) {
      if (estado.dados.comandas.length || !info.comandasNaPlanilha) {
        if (estado.dados.comandas.length) sync.marcarTudo();
        return undefined;
      }
      return sync.baixar().then(function (resp) {
        if (estado.dados.comandas.length) {
          // Começou a usar enquanto baixava: não substitui nada, só envia.
          sync.marcarTudo();
          return;
        }
        var r = core.validarDados(resp.dados);
        var novos = aplicarRestauracao(r.dados, r.avisos.length > 0);
        render();
        ui.toast('✓ Comandas recuperadas da planilha: ' + novos.comandas.length + '.', { tipo: 'ok', duracao: 5000 });
      });
    }).then(function () {
      sync.concluirPrimeiraConexao();
    }).catch(function (e) {
      // Sem internet (ou planilha fora do ar): tenta de novo quando a conexão voltar ou na próxima abertura.
      if (window.console) console.warn('Planilha: primeira conexão não concluída.', e && e.message);
    }).then(function () {
      primeiraEmAndamento = false;
    });
  }

  function sincronizarAgora() {
    sync.sincronizar().then(function () {
      ui.toast('✓ Tudo salvo na planilha.', { tipo: 'ok' });
    }, function (e) {
      ui.toast('Não foi possível enviar: ' + e.message + ' As alterações continuam guardadas aqui.', { tipo: 'erro', duracao: 7000 });
    });
  }

  function abrirDesconectar() {
    var pendentes = sync.status().pendentes;
    ui.abrirModal(
      cabecalhoFolha('Desconectar a planilha?', null) +
      '<p class="texto">O aparelho para de enviar cópias para a planilha. <strong>Nada é apagado</strong>: nem a planilha, nem as comandas deste aparelho.</p>' +
      (pendentes ? '<div class="alerta alerta-ambar">' + pendentes + ' ' + plural(pendentes, 'alteração ainda não foi enviada', 'alterações ainda não foram enviadas') + ' e não ' + plural(pendentes, 'irá', 'irão') + ' para a planilha.</div>' : '') +
      '<div class="folha-rodape">' +
        '<button type="button" class="botao botao-perigo botao-grande botao-cheio" data-acao="confirmar-desconectar" data-atraso="600">SIM, DESCONECTAR</button>' +
        '<button type="button" class="botao botao-secundario botao-grande botao-cheio" data-acao="fechar-modal">CANCELAR</button>' +
      '</div>'
    );
  }

  /* ================================================================== */
  /* Ações (cliques)                                                     */
  /* ================================================================== */

  var ACOES = {
    'aba': function (el) { irPara(el.getAttribute('data-destino'), true); },
    'ir-painel': function () { irPara('#/', true); },
    'nova-comanda': function () { abrirNovaComanda(''); },
    'cliente-voltou': function (el) { abrirNovaComanda(el.getAttribute('data-nome')); },
    'criar-mesmo-assim': function (el) { enviarNovaComanda(el.closest('form'), true); },
    'abrir-comanda': function (el) {
      ui.fecharModal();
      abrirTelaComanda(el.getAttribute('data-id'));
    },
    'voltar': function () {
      var c = estado.rota.nome === 'comanda' && buscar(estado.rota.id);
      voltarPara(c && c.status === core.FECHADA ? '#/historico' : '#/');
    },
    'adicionar-consumo': function () { abrirAdicionarConsumo(estado.rota.id); },
    'item': function (el) { abrirItem(estado.rota.id, el.getAttribute('data-id'), 'adicionar'); },
    'item-bloqueado': function () {
      ui.toast('Comanda FECHADA: não é possível adicionar ou alterar consumos.', { tipo: 'erro' });
    },
    'item-modo': function (el) {
      var ctx = estado.itemCtx;
      if (ctx) abrirItem(ctx.comandaId, ctx.itemId, el.getAttribute('data-modo'));
    },
    'stepper': function (el) {
      var caixa = el.closest('.stepper');
      var entrada = caixa.querySelector('input');
      var min = Number(caixa.getAttribute('data-min')) || 1;
      var max = Number(caixa.getAttribute('data-max')) || core.MAX_QTD;
      var atual = parseInt(entrada.value, 10);
      if (!isFinite(atual)) atual = min;
      entrada.value = Math.min(max, Math.max(min, atual + Number(el.getAttribute('data-delta'))));
      entrada.classList.remove('invalida');
      entrada.dispatchEvent(new Event('input', { bubbles: true }));
    },
    'chip': function (el) {
      var form = el.closest('form');
      campo(form, 'produto').value = el.getAttribute('data-nome');
      var preco = el.getAttribute('data-preco');
      campo(form, 'preco').value = preco === '' ? '' : core.formatarNumero(Number(preco));
      Array.prototype.forEach.call(form.querySelectorAll('.chip'), function (ch) { ch.classList.toggle('selecionado', ch === el); });
      limparErros(form);
      atualizarPreviaConsumo(form);
    },
    'conflito': function (el) {
      var cf = estado.conflito;
      if (!cf) return;
      estado.conflito = null;
      var entrada = {
        nome: cf.entrada.nome,
        quantidade: cf.entrada.quantidade,
        precoCentavos: cf.entrada.precoCentavos,
        politicaPreco: el.getAttribute('data-politica')
      };
      efetivarConsumo(cf.comandaId, entrada);
    },
    'preco-limpar': function () { salvarPrecoItem(null); },
    'confirmar-excluir-item': function () {
      var ctx = estado.itemCtx;
      var r = alterar(function (dados) { return core.excluirItem(core.buscarComanda(dados, ctx.comandaId), ctx.itemId); });
      ui.fecharModal();
      render();
      ui.toast(r.resultado.nome + ' excluído da comanda.', { tipo: 'info', acao: acaoDesfazer(r.token, 'Exclusão desfeita.') });
    },
    'fechar-comanda': function () { abrirFecharComanda(estado.rota.id); },
    'confirmar-fechar': function (el) { confirmarFechar(el.getAttribute('data-id')); },
    'excluir-comanda-vazia': function () { abrirExcluirComandaVazia(estado.rota.id); },
    'confirmar-excluir-comanda': function (el) {
      var id = el.getAttribute('data-id');
      var r = alterar(function (dados) { return core.excluirComandaVazia(dados, id); });
      ui.fecharModal();
      voltarPara('#/');
      ui.toast('Comanda #' + r.resultado.numero + ' excluída.', { tipo: 'info' });
    },
    'fechar-modal': function () { ui.fecharModal(); },
    'fechar-aviso': function () {
      estado.aviso = null;
      render();
    },
    'limpar-busca': function (el) {
      var qual = el.getAttribute('data-busca');
      estado.busca[qual] = '';
      var entrada = tela.querySelector('input[data-busca="' + qual + '"]');
      if (entrada) entrada.value = '';
      if (qual === 'painel') renderListaPainel(); else renderListaHistorico();
    },
    'exportar-json': exportarJson,
    'exportar-csv': exportarCsv,
    'importar': function () {
      var entrada = document.getElementById('arquivo-importar');
      if (!entrada) return;
      entrada.value = '';
      entrada.click();
    },
    'confirmar-importar': confirmarImportar,
    'apagar-tudo': abrirApagarTudo,
    'ir-backup': function () {
      if (estado.rota.nome !== 'backup') irPara('#/backup', estado.rota.nome !== 'comanda');
    },
    'sincronizar-agora': sincronizarAgora,
    'restaurar-planilha': restaurarDaPlanilha,
    'confirmar-restaurar': confirmarRestaurar,
    'desconectar-planilha': abrirDesconectar,
    'confirmar-desconectar': function () {
      sync.desconectar();
      ui.fecharModal();
      render();
      ui.toast('Planilha desconectada. Nada foi apagado.', { tipo: 'info' });
    }
  };

  var FORMULARIOS = {
    'nova-comanda': function (form) { enviarNovaComanda(form, false); },
    'consumo': enviarConsumo,
    'item-adicionar': enviarItemAdicionar,
    'item-remover': enviarItemRemover,
    'item-preco': enviarItemPreco,
    'apagar-tudo': enviarApagarTudo,
    'conectar-planilha': enviarConectar
  };

  /* ================================================================== */
  /* Eventos                                                             */
  /* ================================================================== */

  function ligarEventos() {
    document.addEventListener('click', function (ev) {
      var alvo = ev.target.closest ? ev.target.closest('[data-acao]') : null;
      if (!alvo) return;
      if (ui.cliquesBloqueados()) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (alvo.disabled) return;
      var fn = ACOES[alvo.getAttribute('data-acao')];
      if (!fn) return;
      ev.preventDefault();
      executar(function () { fn(alvo, ev); });
    });

    document.addEventListener('submit', function (ev) {
      var form = ev.target;
      ev.preventDefault();
      // Toque duplo no botão é ignorado; a tecla Enter/"Ir" do teclado sempre vale.
      if (ev.submitter && ui.cliquesBloqueados()) return;
      var fn = FORMULARIOS[form.getAttribute('data-form')];
      if (fn) executar(function () { fn(form); });
    });

    document.addEventListener('input', function (ev) {
      var t = ev.target;
      if (t.classList && t.classList.contains('invalida')) {
        t.classList.remove('invalida');
      }
      var qualBusca = t.getAttribute && t.getAttribute('data-busca');
      if (qualBusca) {
        estado.busca[qualBusca] = t.value;
        if (qualBusca === 'painel') renderListaPainel(); else renderListaHistorico();
        return;
      }
      var form = t.form;
      if (!form) return;
      var tipo = form.getAttribute('data-form');
      if (tipo === 'consumo') atualizarPreviaConsumo(form);
      else if (tipo === 'item-adicionar' || tipo === 'item-remover') atualizarPreviaItem(form);
      else if (tipo === 'item-preco') atualizarPreviaPreco(form);
      else if (tipo === 'apagar-tudo') {
        form.querySelector('#botao-apagar').disabled = core.limparTexto(t.value).toUpperCase() !== 'APAGAR';
      }
    });

    document.addEventListener('keydown', function (ev) {
      var t = ev.target;
      if (ev.key === 'Enter') {
        if (t.id === 'f-produto') {
          // "Próximo": do produto vai para o preço.
          ev.preventDefault();
          var preco = campo(t.form, 'preco');
          if (preco) preco.focus();
          return;
        }
        if (t.getAttribute && t.getAttribute('data-busca')) {
          ev.preventDefault();
          t.blur();
          return;
        }
        if (t.getAttribute && t.getAttribute('role') === 'button' && t.getAttribute('data-acao')) {
          ev.preventDefault();
          t.click();
          return;
        }
      }
      if (ev.key === 'Escape' && ui.modalAberto()) ui.fecharModal();
    });

    document.addEventListener('focusin', function (ev) {
      var t = ev.target;
      if (t.classList && (t.classList.contains('stepper-valor') || t.name === 'preco')) {
        setTimeout(function () {
          try { t.setSelectionRange(0, t.value.length); } catch (e) { /* ignora */ }
        }, 0);
      }
    });

    document.addEventListener('focusout', function (ev) {
      var t = ev.target;
      if (t.name === 'preco' && t.value.trim()) {
        var p = core.interpretarPreco(t.value);
        if (p.valor != null) t.value = core.formatarNumero(p.valor);
      }
    });

    document.addEventListener('change', function (ev) {
      if (ev.target.id === 'arquivo-importar') {
        lerArquivoImportacao(ev.target.files && ev.target.files[0]);
      }
    });

    window.addEventListener('hashchange', function () { executar(aoMudarRota); });

    // Alteração feita em outra aba do navegador: recarrega para não sobrescrever.
    window.addEventListener('storage', function (ev) {
      if (ev.key === sync.CHAVE_FILA || ev.key === sync.CHAVE_CONFIG) {
        atualizarIndicadores();
        return;
      }
      if (ev.key !== storage.CHAVE && ev.key !== null) return;
      executar(function () {
        carregarDados();
        ui.fecharModal();
        render();
        ui.toast('Dados atualizados a partir de outra aba.', { tipo: 'info' });
      });
    });

    window.addEventListener('pageshow', function (ev) {
      if (ev.persisted) executar(function () { carregarDados(); render(); });
    });

    window.addEventListener('error', function (ev) {
      if (window.console) console.error(ev.error || ev.message);
    });
  }

  function registrarServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (location.protocol !== 'https:' && !local) return;
    if (local && !/[?&]sw=1/.test(location.search)) return; // desativado em desenvolvimento
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function (e) {
        if (window.console) console.warn('Modo offline indisponível:', e);
      });
    });
  }

  /* ================================================================== */
  /* Início                                                              */
  /* ================================================================== */

  function iniciar() {
    tela = document.getElementById('tela');
    barra = document.getElementById('barra-acao');
    ui.iniciar();
    ligarEventos();
    executar(carregarDados);
    sync.iniciar({
      obterDados: function () { return estado.dados; },
      aoMudar: atualizarIndicadores,
      aoReceberNumero: receberNumeroDaPlanilha
    });
    estado.rota = lerRota();
    executar(render);
    prepararPlanilhaAutomatica();
    window.addEventListener('online', prepararPlanilhaAutomatica);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') prepararPlanilhaAutomatica();
    });
    registrarServiceWorker();
  }

  // Exposto apenas para diagnóstico/testes no navegador.
  C.app = {
    versao: VERSAO_APP,
    estado: function () { return estado; }
  };

  iniciar();
})();
