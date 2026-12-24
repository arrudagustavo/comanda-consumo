/*
 * core.js — Regras de negócio das comandas.
 *
 * Este arquivo NÃO acessa a tela nem o armazenamento: só recebe dados,
 * valida, calcula e devolve resultados. Assim as regras podem ser testadas
 * isoladamente (ver tests/core.test.js) e reaproveitadas em evoluções futuras.
 *
 * Valores em dinheiro são guardados SEMPRE em centavos (números inteiros)
 * para evitar erros de arredondamento. Ex.: R$ 8,50 => 850.
 * Datas são guardadas como timestamp completo (milissegundos).
 */
(function (raiz, fabrica) {
  'use strict';
  var core = fabrica();
  if (typeof module === 'object' && module.exports) {
    module.exports = core;
  } else {
    raiz.Comandas = raiz.Comandas || {};
    raiz.Comandas.core = core;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSAO_DADOS = 1;
  var ABERTA = 'ABERTA';
  var FECHADA = 'FECHADA';
  var MAX_NOME = 60;
  var MAX_QTD = 9999;
  var MAX_PRECO = 9999999; // R$ 99.999,99 em centavos
  var ID_APP = 'comandas-barbearia';

  /* ------------------------------------------------------------------ */
  /* Erros de regra de negócio (mensagens já prontas para o usuário)     */
  /* ------------------------------------------------------------------ */

  function ErroRegra(mensagem) {
    var erro = new Error(mensagem);
    erro.name = 'ErroRegra';
    return erro;
  }

  /* ------------------------------------------------------------------ */
  /* Estrutura básica                                                    */
  /* ------------------------------------------------------------------ */

  function dadosVazios() {
    return { versao: VERSAO_DADOS, proximoNumero: 1, comandas: [] };
  }

  var contadorId = 0;
  function gerarId(prefixo) {
    contadorId = (contadorId + 1) % 1679616;
    return prefixo + Date.now().toString(36) + contadorId.toString(36) +
      Math.random().toString(36).slice(2, 7);
  }

  /* ------------------------------------------------------------------ */
  /* Texto                                                               */
  /* ------------------------------------------------------------------ */

  /** Remove espaços do início/fim e espaços repetidos. */
  function limparTexto(valor) {
    return String(valor == null ? '' : valor).replace(/\s+/g, ' ').trim();
  }

  /** Chave de comparação: ignora maiúsculas/minúsculas, espaços extras e acentos. */
  function normalizarNome(valor) {
    var s = limparTexto(valor).toLowerCase();
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Dinheiro                                                            */
  /* ------------------------------------------------------------------ */

  /** 123456 => "1.234,56" */
  function formatarNumero(centavos) {
    var abs = Math.round(Math.abs(centavos));
    var reais = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    var cent = abs % 100;
    return (centavos < 0 ? '-' : '') + reais + ',' + (cent < 10 ? '0' : '') + cent;
  }

  /** 123456 => "R$ 1.234,56"; null => "—" */
  function formatarMoeda(centavos) {
    if (typeof centavos !== 'number' || !isFinite(centavos)) return '—';
    return 'R$ ' + formatarNumero(centavos);
  }

  /**
   * Interpreta o que o usuário digitou no campo de preço.
   * Aceita: "8", "8,5", "8,50", "8.50", "R$ 1.234,56", "1.500".
   * Retorna { vazio: true } | { valor: centavos } | { erro: mensagem }.
   */
  function interpretarPreco(texto) {
    var exemplo = 'Valor inválido. Exemplo: 8,50';
    var s = String(texto == null ? '' : texto).replace(/R\$/gi, '').replace(/\s+/g, '');
    if (s === '') return { vazio: true };
    if (!/^[0-9.,]+$/.test(s) || !/\d/.test(s)) return { erro: 'Use apenas números. Exemplo: 8,50' };

    var inteiro;
    var decimal;
    var partesVirgula = s.split(',');
    if (partesVirgula.length > 2) return { erro: exemplo };

    if (partesVirgula.length === 2) {
      // Padrão brasileiro: vírgula separa os centavos; pontos separam milhares.
      inteiro = partesVirgula[0];
      decimal = partesVirgula[1];
      if (inteiro.indexOf('.') >= 0) {
        if (!/^\d{1,3}(\.\d{3})+$/.test(inteiro)) return { erro: exemplo };
        inteiro = inteiro.replace(/\./g, '');
      }
    } else {
      var partesPonto = s.split('.');
      if (partesPonto.length === 1) {
        inteiro = s;
        decimal = '';
      } else if (partesPonto.length === 2 && partesPonto[1].length !== 3) {
        // "8.50" => ponto usado como separador decimal
        inteiro = partesPonto[0];
        decimal = partesPonto[1];
      } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
        // "1.500" ou "1.234.567" => pontos de milhar
        inteiro = s.replace(/\./g, '');
        decimal = '';
      } else {
        return { erro: exemplo };
      }
    }

    if (inteiro === '') inteiro = '0';
    if (!/^\d+$/.test(inteiro) || !/^\d*$/.test(decimal)) return { erro: exemplo };
    if (decimal.length > 2) return { erro: 'Use no máximo 2 casas decimais (centavos).' };

    var centavos = parseInt(inteiro, 10) * 100 + parseInt((decimal + '00').slice(0, 2), 10);
    if (!isFinite(centavos) || centavos > MAX_PRECO) return { erro: 'Valor muito alto.' };
    return { valor: centavos };
  }

  /** Retorna { valor: inteiro } | { erro: mensagem } */
  function interpretarQuantidade(texto, maximo) {
    var s = String(texto == null ? '' : texto).trim();
    var max = maximo || MAX_QTD;
    if (s === '') return { erro: 'Informe a quantidade.' };
    if (!/^\d+$/.test(s)) return { erro: 'A quantidade deve ser um número inteiro.' };
    var n = parseInt(s, 10);
    if (n < 1) return { erro: 'A quantidade mínima é 1.' };
    if (n > max) return { erro: 'Quantidade máxima: ' + max + '.' };
    return { valor: n };
  }

  /* ------------------------------------------------------------------ */
  /* Datas (horário local do aparelho)                                   */
  /* ------------------------------------------------------------------ */

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function tsValido(ts) { return typeof ts === 'number' && isFinite(ts) && ts > 0; }

  /** "24/12/2026" */
  function formatarData(ts) {
    if (!tsValido(ts)) return '—';
    var d = new Date(ts);
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  /** "21:30" */
  function formatarHora(ts) {
    if (!tsValido(ts)) return '—';
    var d = new Date(ts);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /** "24/12/2026 às 21:30" */
  function formatarDataHora(ts) {
    if (!tsValido(ts)) return '—';
    return formatarData(ts) + ' às ' + formatarHora(ts);
  }

  function mesmoDia(a, b) {
    if (!tsValido(a) || !tsValido(b)) return false;
    var x = new Date(a);
    var y = new Date(b);
    return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
  }

  /* ------------------------------------------------------------------ */
  /* Consultas                                                           */
  /* ------------------------------------------------------------------ */

  function buscarComanda(dados, id) {
    for (var i = 0; i < dados.comandas.length; i++) {
      if (dados.comandas[i].id === id) return dados.comandas[i];
    }
    return null;
  }

  function buscarItem(comanda, itemId) {
    for (var i = 0; i < comanda.itens.length; i++) {
      if (comanda.itens[i].id === itemId) return comanda.itens[i];
    }
    return null;
  }

  function encontrarItemPorNome(comanda, nome) {
    var chave = normalizarNome(nome);
    if (!chave) return null;
    for (var i = 0; i < comanda.itens.length; i++) {
      if (normalizarNome(comanda.itens[i].nome) === chave) return comanda.itens[i];
    }
    return null;
  }

  function abertasComMesmoNome(dados, nome) {
    var chave = normalizarNome(nome);
    return dados.comandas.filter(function (c) {
      return c.status === ABERTA && normalizarNome(c.cliente) === chave;
    });
  }

  /** Próximo número livre. Nunca devolve um número já usado. */
  function proximoNumeroSeguro(dados) {
    var maior = 0;
    dados.comandas.forEach(function (c) { if (c.numero > maior) maior = c.numero; });
    var guardado = Number(dados.proximoNumero);
    if (!isFinite(guardado) || guardado < 1) guardado = 1;
    return Math.max(Math.floor(guardado), maior + 1);
  }

  /**
   * Busca por número (ex.: "12" ou "#12", pelo início do número)
   * ou por parte do nome (ignorando maiúsculas e acentos).
   */
  function filtrarComandas(lista, termo) {
    var t = normalizarNome(termo).replace(/^#\s*/, '');
    if (!t) return lista.slice();
    if (/^\d+$/.test(t)) {
      return lista.filter(function (c) { return String(c.numero).indexOf(t) === 0; });
    }
    return lista.filter(function (c) { return normalizarNome(c.cliente).indexOf(t) >= 0; });
  }

  /* ------------------------------------------------------------------ */
  /* Totalizador                                                         */
  /* ------------------------------------------------------------------ */

  /** Subtotal = quantidade × valor unitário. Sem preço => null (PENDENTE, não é grátis). */
  function subtotalItem(item) {
    return item.precoCentavos == null ? null : item.quantidade * item.precoCentavos;
  }

  /**
   * Totais de UMA comanda. Produtos sem preço não entram no total conhecido
   * e deixam o total marcado como incompleto.
   */
  function calcularTotais(comanda) {
    var t = {
      totalConhecido: 0,
      unidades: 0,
      produtos: 0,
      produtosSemPreco: 0,
      unidadesSemPreco: 0,
      completo: true
    };
    comanda.itens.forEach(function (item) {
      t.produtos += 1;
      t.unidades += item.quantidade;
      if (item.precoCentavos == null) {
        t.produtosSemPreco += 1;
        t.unidadesSemPreco += item.quantidade;
      } else {
        t.totalConhecido += item.quantidade * item.precoCentavos;
      }
    });
    t.completo = t.produtosSemPreco === 0;
    return t;
  }

  /** Soma os totais de várias comandas (ex.: todas as abertas). */
  function resumirComandas(lista) {
    var r = { quantidade: lista.length, totalConhecido: 0, produtosSemPreco: 0, unidades: 0 };
    lista.forEach(function (c) {
      var t = calcularTotais(c);
      r.totalConhecido += t.totalConhecido;
      r.produtosSemPreco += t.produtosSemPreco;
      r.unidades += t.unidades;
    });
    return r;
  }

  /* ------------------------------------------------------------------ */
  /* Operações (alteram o objeto de dados recebido)                      */
  /* ------------------------------------------------------------------ */

  function validarQuantidade(qtd) {
    if (typeof qtd !== 'number' || !isFinite(qtd) || Math.floor(qtd) !== qtd || qtd < 1) {
      throw ErroRegra('Quantidade inválida.');
    }
    if (qtd > MAX_QTD) throw ErroRegra('Quantidade máxima: ' + MAX_QTD + '.');
  }

  function validarPreco(preco) {
    if (preco === null) return;
    if (typeof preco !== 'number' || !isFinite(preco) || Math.floor(preco) !== preco || preco < 0 || preco > MAX_PRECO) {
      throw ErroRegra('Valor unitário inválido.');
    }
  }

  function garantirAberta(comanda) {
    if (!comanda) throw ErroRegra('Comanda não encontrada.');
    if (comanda.status !== ABERTA) {
      throw ErroRegra('Esta comanda está FECHADA e não pode receber alterações. Se o cliente voltou, abra uma nova comanda.');
    }
  }

  function exigirItem(comanda, itemId) {
    var item = buscarItem(comanda, itemId);
    if (!item) throw ErroRegra('Produto não encontrado nesta comanda.');
    return item;
  }

  /** Cria comanda ABERTA com o próximo número sequencial. */
  function abrirComanda(dados, nomeCliente, agora) {
    var nome = limparTexto(nomeCliente).slice(0, MAX_NOME);
    if (!nome) throw ErroRegra('Informe o nome do cliente.');
    var numero = proximoNumeroSeguro(dados);
    var comanda = {
      id: gerarId('c'),
      numero: numero,
      cliente: nome,
      status: ABERTA,
      abertaEm: agora || Date.now(),
      fechadaEm: null,
      itens: []
    };
    dados.comandas.push(comanda);
    dados.proximoNumero = numero + 1;
    return comanda;
  }

  /**
   * Diz o que vai acontecer ao adicionar um produto, antes de aplicar:
   *  - 'novo': produto ainda não existe na comanda
   *  - 'somar': já existe; soma a quantidade e mantém o preço
   *  - 'somar-definir-preco': já existe sem preço; o preço informado será registrado
   *  - 'conflito-preco': já existe com OUTRO preço; precisa confirmar
   */
  function analisarAdicao(comanda, nome, precoCentavos) {
    var existente = encontrarItemPorNome(comanda, nome);
    if (!existente) return { tipo: 'novo', item: null };
    if (precoCentavos == null || existente.precoCentavos === precoCentavos) return { tipo: 'somar', item: existente };
    if (existente.precoCentavos == null) return { tipo: 'somar-definir-preco', item: existente };
    return { tipo: 'conflito-preco', item: existente };
  }

  /**
   * Adiciona consumo. Se o produto já existir (mesmo nome), soma a quantidade
   * em vez de criar linha duplicada.
   * entrada = { nome, quantidade, precoCentavos (null = não informado),
   *             politicaPreco: 'manter' | 'substituir' (obrigatória em conflito) }
   */
  function adicionarConsumo(comanda, entrada, agora) {
    garantirAberta(comanda);
    var nome = limparTexto(entrada.nome).slice(0, MAX_NOME);
    if (!nome) throw ErroRegra('Informe o produto.');
    var qtd = entrada.quantidade;
    var preco = entrada.precoCentavos == null ? null : entrada.precoCentavos;
    validarQuantidade(qtd);
    validarPreco(preco);
    var ts = agora || Date.now();

    var analise = analisarAdicao(comanda, nome, preco);
    if (analise.tipo === 'novo') {
      var novo = { id: gerarId('i'), nome: nome, quantidade: qtd, precoCentavos: preco, criadoEm: ts, atualizadoEm: ts };
      comanda.itens.push(novo);
      return { item: novo, acao: 'criado', quantidadeAdicionada: qtd };
    }

    var item = analise.item;
    if (item.quantidade + qtd > MAX_QTD) throw ErroRegra('Quantidade máxima por produto: ' + MAX_QTD + '.');
    if (analise.tipo === 'conflito-preco') {
      if (entrada.politicaPreco === 'substituir') item.precoCentavos = preco;
      else if (entrada.politicaPreco !== 'manter') throw ErroRegra('Confirme qual preço usar para ' + item.nome + '.');
    } else if (analise.tipo === 'somar-definir-preco') {
      item.precoCentavos = preco;
    }
    item.quantidade += qtd;
    item.atualizadoEm = ts;
    return { item: item, acao: 'somado', quantidadeAdicionada: qtd };
  }

  /** Soma unidades ADICIONAIS a um produto existente (1 atual + 3 => 4). */
  function adicionarUnidades(comanda, itemId, qtd, agora) {
    garantirAberta(comanda);
    validarQuantidade(qtd);
    var item = exigirItem(comanda, itemId);
    if (item.quantidade + qtd > MAX_QTD) throw ErroRegra('Quantidade máxima por produto: ' + MAX_QTD + '.');
    item.quantidade += qtd;
    item.atualizadoEm = agora || Date.now();
    return item;
  }

  /** Remove algumas unidades. Para remover todas, use excluirItem. */
  function removerUnidades(comanda, itemId, qtd, agora) {
    garantirAberta(comanda);
    validarQuantidade(qtd);
    var item = exigirItem(comanda, itemId);
    if (qtd >= item.quantidade) throw ErroRegra('Para remover todas as unidades, exclua o produto.');
    item.quantidade -= qtd;
    item.atualizadoEm = agora || Date.now();
    return item;
  }

  /** Altera (ou limpa, com null) o valor unitário de um produto. */
  function alterarPreco(comanda, itemId, precoCentavos, agora) {
    garantirAberta(comanda);
    var preco = precoCentavos == null ? null : precoCentavos;
    validarPreco(preco);
    var item = exigirItem(comanda, itemId);
    item.precoCentavos = preco;
    item.atualizadoEm = agora || Date.now();
    return item;
  }

  function excluirItem(comanda, itemId) {
    garantirAberta(comanda);
    var item = exigirItem(comanda, itemId);
    comanda.itens = comanda.itens.filter(function (i) { return i.id !== itemId; });
    return item;
  }

  /** Fecha a comanda (cliente pagou). Registra data/hora de fechamento. */
  function fecharComanda(comanda, agora) {
    garantirAberta(comanda);
    comanda.status = FECHADA;
    comanda.fechadaEm = agora || Date.now();
    return comanda;
  }

  /**
   * Exclui uma comanda ABERTA e SEM consumo (aberta por engano).
   * O número dela não é reaproveitado.
   */
  function excluirComandaVazia(dados, id) {
    var comanda = buscarComanda(dados, id);
    garantirAberta(comanda);
    if (comanda.itens.length) throw ErroRegra('Só é possível excluir comandas sem nenhum consumo.');
    dados.proximoNumero = proximoNumeroSeguro(dados);
    dados.comandas = dados.comandas.filter(function (c) { return c.id !== id; });
    return comanda;
  }

  /* ------------------------------------------------------------------ */
  /* Sugestões de produtos (a partir do que já foi lançado)              */
  /* ------------------------------------------------------------------ */

  function sugestoesProdutos(dados, limite) {
    var mapa = {};
    dados.comandas.forEach(function (c) {
      c.itens.forEach(function (item) {
        var chave = normalizarNome(item.nome);
        if (!chave) return;
        var s = mapa[chave];
        if (!s) s = mapa[chave] = { nome: item.nome, usos: 0, precoCentavos: null, ts: 0, tsPreco: 0 };
        s.usos += 1;
        var ts = item.atualizadoEm || item.criadoEm || c.abertaEm || 0;
        if (ts >= s.ts) { s.ts = ts; s.nome = item.nome; }
        if (item.precoCentavos != null && ts >= s.tsPreco) { s.tsPreco = ts; s.precoCentavos = item.precoCentavos; }
      });
    });
    return Object.keys(mapa).map(function (k) { return mapa[k]; })
      .sort(function (a, b) { return (b.usos - a.usos) || (b.ts - a.ts); })
      .slice(0, limite || 10)
      .map(function (s) { return { nome: s.nome, precoCentavos: s.precoCentavos }; });
  }

  /* ------------------------------------------------------------------ */
  /* Validação dos dados recuperados (LocalStorage ou backup)            */
  /* ------------------------------------------------------------------ */

  function lerTimestamp(v) {
    if (typeof v === 'number' && isFinite(v) && v > 0) return Math.round(v);
    if (typeof v === 'string' && v) {
      var n = Date.parse(v);
      if (isFinite(n) && n > 0) return n;
    }
    return null;
  }

  /**
   * Confere e corrige os dados. Devolve { dados, avisos }.
   * Lança ErroRegra quando o conteúdo não é reconhecível.
   * Garante: números únicos, ids únicos, status válido, quantidades inteiras,
   * preços em centavos ou null, e proximoNumero maior que qualquer número usado.
   */
  function validarDados(bruto) {
    if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) {
      throw ErroRegra('Formato de dados não reconhecido.');
    }
    if (!Array.isArray(bruto.comandas)) throw ErroRegra('Os dados não contêm a lista de comandas.');

    var avisos = [];
    var dados = dadosVazios();
    var idsUsados = {};
    var numerosUsados = {};
    var semNumero = [];

    bruto.comandas.forEach(function (c, indice) {
      var ref = 'Registro ' + (indice + 1);
      if (!c || typeof c !== 'object' || Array.isArray(c)) {
        avisos.push(ref + ': inválido, ignorado.');
        return;
      }
      if (c.numero != null) ref = 'Comanda #' + c.numero;

      var cliente = limparTexto(c.cliente).slice(0, MAX_NOME);
      if (!cliente) {
        cliente = 'Cliente sem nome';
        avisos.push(ref + ': nome ausente.');
      }

      var abertaEm = lerTimestamp(c.abertaEm);
      if (abertaEm == null) avisos.push(ref + ': data de abertura inválida.');
      var fechadaEm = lerTimestamp(c.fechadaEm);

      var status = (c.status === ABERTA || c.status === FECHADA) ? c.status : (fechadaEm != null ? FECHADA : ABERTA);
      if (status !== c.status) avisos.push(ref + ': status inválido, considerado ' + status + '.');
      if (status === ABERTA) fechadaEm = null;
      else if (fechadaEm == null) avisos.push(ref + ': fechada sem data de fechamento.');

      var itens = [];
      var idsItens = {};
      if (c.itens != null && !Array.isArray(c.itens)) avisos.push(ref + ': lista de produtos inválida.');
      (Array.isArray(c.itens) ? c.itens : []).forEach(function (it, j) {
        var refItem = ref + ', produto ' + (j + 1);
        var nome = it && typeof it === 'object' ? limparTexto(it.nome).slice(0, MAX_NOME) : '';
        if (!nome) { avisos.push(refItem + ': sem nome, ignorado.'); return; }
        var qtd = Number(it.quantidade);
        if (!isFinite(qtd) || qtd < 1) { avisos.push(refItem + ' (' + nome + '): quantidade inválida, ignorado.'); return; }
        var qtdOk = Math.min(MAX_QTD, Math.round(qtd));
        if (qtdOk !== qtd) avisos.push(refItem + ' (' + nome + '): quantidade ajustada para ' + qtdOk + '.');

        var preco = it.precoCentavos;
        if (preco === undefined || preco === null || preco === '') {
          preco = null;
        } else {
          preco = Number(preco);
          if (!isFinite(preco) || preco < 0 || preco > MAX_PRECO) {
            avisos.push(refItem + ' (' + nome + '): preço inválido, marcado como pendente.');
            preco = null;
          } else {
            preco = Math.round(preco);
          }
        }

        var idItem = (typeof it.id === 'string' && it.id && !idsItens[it.id]) ? it.id : gerarId('i');
        idsItens[idItem] = true;
        itens.push({
          id: idItem,
          nome: nome,
          quantidade: qtdOk,
          precoCentavos: preco,
          criadoEm: lerTimestamp(it.criadoEm),
          atualizadoEm: lerTimestamp(it.atualizadoEm)
        });
      });

      var id = (typeof c.id === 'string' && c.id && !idsUsados[c.id]) ? c.id : null;
      if (!id) {
        if (c.id) avisos.push(ref + ': identificador repetido, foi gerado outro.');
        id = gerarId('c');
      }
      idsUsados[id] = true;

      var comanda = { id: id, numero: null, cliente: cliente, status: status, abertaEm: abertaEm, fechadaEm: fechadaEm, itens: itens };
      var numero = Number(c.numero);
      if (Number.isInteger(numero) && numero >= 1 && !numerosUsados[numero]) {
        comanda.numero = numero;
        numerosUsados[numero] = true;
      } else {
        semNumero.push(comanda);
        avisos.push(ref + ': número inválido ou repetido, recebeu um novo número.');
      }
      dados.comandas.push(comanda);
    });

    var maior = 0;
    dados.comandas.forEach(function (c) { if (c.numero > maior) maior = c.numero; });
    var prox = Number(bruto.proximoNumero);
    prox = Number.isInteger(prox) && prox >= 1 ? prox : 1;
    prox = Math.max(prox, maior + 1);
    semNumero.forEach(function (c) { c.numero = prox; prox += 1; });
    dados.proximoNumero = prox;
    dados.comandas.sort(function (a, b) { return a.numero - b.numero; });

    return { dados: dados, avisos: avisos };
  }

  /* ------------------------------------------------------------------ */
  /* Backup (JSON) e exportação (CSV)                                    */
  /* ------------------------------------------------------------------ */

  function montarBackup(dados, agora) {
    return {
      app: ID_APP,
      formato: 1,
      exportadoEm: new Date(agora || Date.now()).toISOString(),
      dados: dados
    };
  }

  /** Lê o texto de um arquivo de backup. Devolve { dados, avisos, exportadoEm }. */
  function lerBackup(texto) {
    var obj;
    try {
      obj = JSON.parse(String(texto).replace(/^\uFEFF/, ''));
    } catch (e) {
      throw ErroRegra('O arquivo não é um backup válido (JSON com erro).');
    }
    if (!obj || typeof obj !== 'object') throw ErroRegra('O arquivo não é um backup válido.');
    var bruto = (obj.dados && typeof obj.dados === 'object' && Array.isArray(obj.dados.comandas)) ? obj.dados : obj;
    var r = validarDados(bruto);
    r.exportadoEm = lerTimestamp(obj.exportadoEm);
    return r;
  }

  function dataHoraCsv(ts) {
    if (!tsValido(ts)) return '';
    return formatarData(ts) + ' ' + formatarHora(ts);
  }

  /** Número no padrão do Excel brasileiro, sem "R$": 123456 => "1234,56" */
  function numeroCsv(centavos) {
    return formatarNumero(centavos).replace(/\./g, '');
  }

  function campoCsv(valor) {
    var s = valor == null ? '' : String(valor);
    // Evita que nomes como "=SOMA(...)" sejam interpretados como fórmula no Excel.
    if (typeof valor === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[;"\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /** CSV com ";" e vírgula decimal (abre direto no Excel em português). Uma linha por produto. */
  function gerarCsv(comandas) {
    var SEP = ';';
    var cabecalho = ['Comanda', 'Cliente', 'Status', 'Abertura', 'Fechamento', 'Produto', 'Quantidade',
      'Valor unitário (R$)', 'Subtotal (R$)', 'Preço', 'Total conhecido da comanda (R$)', 'Produtos sem preço na comanda'];
    var linhas = [cabecalho.map(campoCsv).join(SEP)];

    comandas.slice().sort(function (a, b) { return a.numero - b.numero; }).forEach(function (c) {
      var t = calcularTotais(c);
      var inicio = [c.numero, c.cliente, c.status, dataHoraCsv(c.abertaEm), dataHoraCsv(c.fechadaEm)];
      var fim = [numeroCsv(t.totalConhecido), t.produtosSemPreco];
      if (!c.itens.length) {
        linhas.push(inicio.concat(['', '', '', '', 'Sem consumo']).concat(fim).map(campoCsv).join(SEP));
      }
      c.itens.forEach(function (item) {
        var sub = subtotalItem(item);
        linhas.push(inicio.concat([
          item.nome,
          item.quantidade,
          item.precoCentavos == null ? '' : numeroCsv(item.precoCentavos),
          sub == null ? '' : numeroCsv(sub),
          item.precoCentavos == null ? 'PENDENTE' : 'OK'
        ]).concat(fim).map(campoCsv).join(SEP));
      });
    });

    return '\uFEFF' + linhas.join('\r\n') + '\r\n';
  }

  /* ------------------------------------------------------------------ */

  return {
    VERSAO_DADOS: VERSAO_DADOS,
    ABERTA: ABERTA,
    FECHADA: FECHADA,
    MAX_NOME: MAX_NOME,
    MAX_QTD: MAX_QTD,
    MAX_PRECO: MAX_PRECO,
    ID_APP: ID_APP,

    dadosVazios: dadosVazios,
    gerarId: gerarId,
    limparTexto: limparTexto,
    normalizarNome: normalizarNome,

    formatarNumero: formatarNumero,
    formatarMoeda: formatarMoeda,
    interpretarPreco: interpretarPreco,
    interpretarQuantidade: interpretarQuantidade,

    formatarData: formatarData,
    formatarHora: formatarHora,
    formatarDataHora: formatarDataHora,
    mesmoDia: mesmoDia,

    buscarComanda: buscarComanda,
    buscarItem: buscarItem,
    encontrarItemPorNome: encontrarItemPorNome,
    abertasComMesmoNome: abertasComMesmoNome,
    proximoNumeroSeguro: proximoNumeroSeguro,
    filtrarComandas: filtrarComandas,

    subtotalItem: subtotalItem,
    calcularTotais: calcularTotais,
    resumirComandas: resumirComandas,

    abrirComanda: abrirComanda,
    analisarAdicao: analisarAdicao,
    adicionarConsumo: adicionarConsumo,
    adicionarUnidades: adicionarUnidades,
    removerUnidades: removerUnidades,
    alterarPreco: alterarPreco,
    excluirItem: excluirItem,
    fecharComanda: fecharComanda,
    excluirComandaVazia: excluirComandaVazia,

    sugestoesProdutos: sugestoesProdutos,

    validarDados: validarDados,
    montarBackup: montarBackup,
    lerBackup: lerBackup,
    gerarCsv: gerarCsv
  };
});
