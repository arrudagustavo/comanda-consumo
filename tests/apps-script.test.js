/*
 * Testes do google-apps-script/Codigo.gs usando uma planilha falsa.
 * Rodar: node --test
 */
'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var core = require('../js/core.js');
var falsa = require('./planilha-falsa.js');

var CHAVE = 'senha-de-teste-123';

function novoScript() { return falsa.carregarScript({ chave: CHAVE }); }

function enviar(s, comandas, extras) {
  var corpo = Object.assign({ chave: CHAVE, acao: 'sincronizar', comandas: comandas, excluidas: [], proximoNumero: 1 }, extras || {});
  return s.chamar(corpo);
}

/** Cria dados reais com as regras do aplicativo. */
function montarDados() {
  var dados = core.dadosVazios();
  var t = new Date(2026, 11, 20, 21, 0).getTime();
  var joao = core.abrirComanda(dados, 'João', t);
  core.adicionarConsumo(joao, { nome: 'Coca-Cola', quantidade: 2, precoCentavos: 800 }, t + 1000);
  core.adicionarConsumo(joao, { nome: 'Água', quantidade: 1, precoCentavos: null }, t + 2000);
  var maria = core.abrirComanda(dados, 'Maria', t + 3000);
  core.adicionarConsumo(maria, { nome: 'Cerveja', quantidade: 3, precoCentavos: 1250 }, t + 4000);
  core.fecharComanda(maria, t + 60000);
  return dados;
}

function linhasDe(s, nomeAba) {
  var aba = s.planilha.getSheetByName(nomeAba);
  return aba ? aba.dump().slice(1) : [];
}

test('GET responde que o script está ativo', function () {
  var s = novoScript();
  var r = s.get();
  assert.equal(r.ok, true);
  assert.equal(r.app, 'comandas-barbearia');
});

test('recusa enquanto a CHAVE padrão não for trocada', function () {
  var s = falsa.carregarScript({});
  var r = s.chamar({ chave: 'TROQUE-POR-UMA-SENHA', acao: 'status' });
  assert.equal(r.ok, false);
  assert.match(r.erro, /Troque a CHAVE/);
  assert.equal(s.planilha.getSheetByName('Comandas'), null, 'não deve criar abas');
});

test('recusa chave incorreta, ação desconhecida e corpo inválido', function () {
  var s = novoScript();
  assert.match(s.chamar({ chave: 'errada', acao: 'status' }).erro, /Chave incorreta/);
  assert.match(s.chamar({ chave: CHAVE, acao: 'apagar-tudo' }).erro, /Ação desconhecida/);
  assert.equal(s.chamar('isto não é json').ok, false);
  assert.equal(s.travas.ativas, 0, 'a trava sempre é liberada');
});

test('primeira sincronização cria as abas, remove a "Página1" vazia e grava comandas e itens', function () {
  var s = novoScript();
  var dados = montarDados();
  var r = enviar(s, dados.comandas, { proximoNumero: dados.proximoNumero });
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.comandas, 2);
  assert.equal(r.proximoNumero, 3);
  assert.deepEqual(s.planilha.getSheets().map(function (a) { return a.getName(); }), ['Comandas', 'Itens', 'Controle']);

  var cmd = linhasDe(s, 'Comandas');
  assert.equal(cmd.length, 2);
  var joao = cmd.filter(function (l) { return l[1] === 'João'; })[0];
  assert.equal(joao[0], 1);
  assert.equal(joao[2], 'ABERTA');
  assert.equal(joao[4], '', 'aberta não tem fechamento');
  assert.equal(joao[5], '2× Coca-Cola (R$ 8,00) · 1× Água (PENDENTE)');
  assert.equal(joao[6], 3, 'unidades');
  assert.equal(joao[7], 1, 'produtos sem preço');
  assert.equal(joao[8], 16, 'total conhecido em reais');
  assert.match(joao[9], /^NÃO/);
  var maria = cmd.filter(function (l) { return l[1] === 'Maria'; })[0];
  assert.equal(maria[2], 'FECHADA');
  assert.ok(maria[4] && typeof maria[4].getTime === 'function', 'fechamento é data');
  assert.equal(maria[8], 37.5);
  assert.equal(maria[9], 'SIM');

  var itens = linhasDe(s, 'Itens');
  assert.equal(itens.length, 3);
  var agua = itens.filter(function (l) { return l[3] === 'Água'; })[0];
  assert.deepEqual([agua[0], agua[4], agua[5], agua[6], agua[7]], [1, 1, '', '', 'PENDENTE']);
  var coca = itens.filter(function (l) { return l[3] === 'Coca-Cola'; })[0];
  assert.deepEqual([coca[4], coca[5], coca[6], coca[7]], [2, 8, 16, 'OK']);

  // Colunas de texto ficam como texto puro (nomes não viram número/data/fórmula).
  var aba = s.planilha.getSheetByName('Comandas');
  assert.equal(aba.formatos['1,1'], '@');
  assert.equal(aba.formatos['1,12'], '@');
  assert.ok(aba.colunasOcultas[12] && aba.colunasOcultas[13], 'ID e Dados ficam ocultos');

  var st = s.chamar({ chave: CHAVE, acao: 'status' });
  assert.equal(st.comandas, 2);
  assert.equal(st.proximoNumero, 3);
  assert.ok(st.ultimaSyncEm > 0);
  assert.match(st.planilhaUrl, /^https:\/\/docs\.google\.com\/spreadsheets\//);
});

test('alterar uma comanda atualiza a mesma linha e substitui os itens sem duplicar', function () {
  var s = novoScript();
  var dados = montarDados();
  enviar(s, dados.comandas);
  var joao = dados.comandas[0];
  core.adicionarConsumo(joao, { nome: 'coca-cola', quantidade: 1, precoCentavos: null }, Date.now());
  core.alterarPreco(joao, joao.itens[1].id, 500, Date.now());
  var r = enviar(s, [joao]);
  assert.equal(r.ok, true, r.erro);
  var cmd = linhasDe(s, 'Comandas');
  assert.equal(cmd.length, 2, 'continua com 2 comandas');
  var linha = cmd.filter(function (l) { return l[1] === 'João'; })[0];
  assert.equal(linha[8], 29, '3 × 8 + 1 × 5');
  assert.equal(linha[9], 'SIM');
  var itensJoao = linhasDe(s, 'Itens').filter(function (l) { return l[1] === 'João'; });
  assert.equal(itensJoao.length, 2, 'Coca-Cola agrupada, sem linha repetida');
  assert.equal(linhasDe(s, 'Itens').length, 3);
});

test('comanda excluída sai das abas Comandas e Itens', function () {
  var s = novoScript();
  var dados = montarDados();
  enviar(s, dados.comandas);
  var r = enviar(s, [], { excluidas: [dados.comandas[1].id] });
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.comandas, 1);
  assert.deepEqual(linhasDe(s, 'Comandas').map(function (l) { return l[1]; }), ['João']);
  assert.equal(linhasDe(s, 'Itens').filter(function (l) { return l[1] === 'Maria'; }).length, 0);
});

test('baixar devolve exatamente as comandas enviadas (restauração)', function () {
  var s = novoScript();
  var dados = montarDados();
  enviar(s, dados.comandas, { proximoNumero: dados.proximoNumero });
  var r = s.chamar({ chave: CHAVE, acao: 'baixar' });
  assert.equal(r.ok, true, r.erro);
  assert.deepEqual(r.avisos, []);
  var porId = function (lista) { return lista.slice().sort(function (a, b) { return a.numero - b.numero; }); };
  assert.deepEqual(porId(r.dados.comandas), porId(dados.comandas));
  assert.equal(r.dados.proximoNumero, 3);
  var validado = core.validarDados(r.dados);
  assert.deepEqual(validado.avisos, []);
  assert.deepEqual(validado.dados, JSON.parse(JSON.stringify(dados)));
});

test('nomes que parecem fórmula ou número voltam iguais', function () {
  var s = novoScript();
  var dados = core.dadosVazios();
  var c = core.abrirComanda(dados, '=SOMA(1;2)', 1);
  core.adicionarConsumo(c, { nome: '001', quantidade: 1, precoCentavos: 100 }, 2);
  core.adicionarConsumo(c, { nome: '+1 dose', quantidade: 1, precoCentavos: null }, 3);
  enviar(s, dados.comandas);
  assert.equal(linhasDe(s, 'Comandas')[0][1], '=SOMA(1;2)');
  var r = s.chamar({ chave: CHAVE, acao: 'baixar' });
  assert.deepEqual(r.dados.comandas[0], JSON.parse(JSON.stringify(c)));
});

test('a numeração da planilha nunca diminui', function () {
  var s = novoScript();
  enviar(s, [], { proximoNumero: 57 });
  var r = enviar(s, [], { proximoNumero: 1 });
  assert.equal(r.proximoNumero, 57);
  assert.equal(s.chamar({ chave: CHAVE, acao: 'baixar' }).dados.proximoNumero, 57);
});

test('comanda inválida é recusada sem gravar nada', function () {
  var s = novoScript();
  var dados = montarDados();
  var ruim = JSON.parse(JSON.stringify(dados.comandas[0]));
  ruim.status = 'PERDIDA';
  var r = enviar(s, [dados.comandas[1], ruim]);
  assert.equal(r.ok, false);
  assert.match(r.erro, /inválida/);
  assert.equal(linhasDe(s, 'Comandas').length, 0);
});

test('lote grande (envio inicial) grava tudo de uma vez e preserva o que já estava', function () {
  var s = novoScript();
  var dados = core.dadosVazios();
  for (var i = 0; i < 120; i++) {
    var c = core.abrirComanda(dados, 'Cliente ' + (i + 1), 1000 + i);
    core.adicionarConsumo(c, { nome: 'Cerveja', quantidade: 1 + (i % 3), precoCentavos: 1000 }, 2000 + i);
    if (i % 2) core.fecharComanda(c, 5000 + i);
  }
  enviar(s, dados.comandas.slice(0, 10), { proximoNumero: 11 });
  // Envia tudo (inclui as 10 já existentes, alteradas) + exclui a #3.
  dados.comandas[0].cliente = 'Cliente 1 (editado)';
  var r = enviar(s, dados.comandas.filter(function (c) { return c.numero !== 3; }), { excluidas: [dados.comandas[2].id], proximoNumero: dados.proximoNumero });
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.comandas, 119);
  var cmd = linhasDe(s, 'Comandas');
  assert.equal(cmd.length, 119);
  assert.equal(cmd.filter(function (l) { return l[0] === 1; })[0][1], 'Cliente 1 (editado)');
  assert.equal(cmd.filter(function (l) { return l[0] === 3; }).length, 0);
  assert.equal(linhasDe(s, 'Itens').length, 119);
  var ids = {};
  cmd.forEach(function (l) { assert.ok(!ids[l[11]], 'sem IDs repetidos'); ids[l[11]] = true; });
  // Restaurar traz as 119.
  assert.equal(s.chamar({ chave: CHAVE, acao: 'baixar' }).dados.comandas.length, 119);
});

test('aba pequena: cresce ao gravar e limpa (sem erro) ao excluir a última linha', function () {
  var planilha = new falsa.Planilha();
  var s = falsa.carregarScript({ chave: CHAVE, planilha: planilha });
  s.chamar({ chave: CHAVE, acao: 'status' }); // cria as abas
  planilha.getSheetByName('Comandas').maxLinhas = 2;
  planilha.getSheetByName('Itens').maxLinhas = 2;
  var dados = montarDados();
  assert.equal(enviar(s, dados.comandas).ok, true);
  assert.equal(linhasDe(s, 'Comandas').length, 2);
  var r = enviar(s, [], { excluidas: dados.comandas.map(function (c) { return c.id; }) });
  assert.equal(r.ok, true, r.erro);
  assert.equal(r.comandas, 0);
  assert.equal(linhasDe(s, 'Itens').length, 0);
});

test('coluna Dados danificada gera aviso e não impede a restauração das outras', function () {
  var s = novoScript();
  var dados = montarDados();
  enviar(s, dados.comandas);
  var aba = s.planilha.getSheetByName('Comandas');
  aba.getRange(2, 13, 1, 1).setValues([['{quebrado']]);
  var r = s.chamar({ chave: CHAVE, acao: 'baixar' });
  assert.equal(r.ok, true);
  assert.equal(r.dados.comandas.length, 1);
  assert.equal(r.avisos.length, 1);
});

test('limpar apaga as comandas da planilha e reinicia a numeração', function () {
  var s = novoScript();
  var dados = montarDados();
  enviar(s, dados.comandas, { proximoNumero: 3 });
  var r = s.chamar({ chave: CHAVE, acao: 'limpar' });
  assert.equal(r.ok, true, r.erro);
  var st = s.chamar({ chave: CHAVE, acao: 'status' });
  assert.equal(st.comandas, 0);
  assert.equal(st.proximoNumero, 1);
  assert.equal(linhasDe(s, 'Itens').length, 0);
});
