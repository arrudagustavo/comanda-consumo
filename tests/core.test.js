/*
 * Testes das regras de negócio (js/core.js).
 * Rodar com:  node --test tests/
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../js/core.js');

function novaBase() {
  return core.dadosVazios();
}

function comandaCom(itens) {
  const dados = novaBase();
  const c = core.abrirComanda(dados, 'Teste', 1000);
  (itens || []).forEach((i) => core.adicionarConsumo(c, i, 2000));
  return { dados, c };
}

/* ---------------- Dinheiro e quantidade ---------------- */

test('formata moeda no padrão brasileiro', () => {
  assert.equal(core.formatarMoeda(800), 'R$ 8,00');
  assert.equal(core.formatarMoeda(5), 'R$ 0,05');
  assert.equal(core.formatarMoeda(123456), 'R$ 1.234,56');
  assert.equal(core.formatarMoeda(100000000), 'R$ 1.000.000,00');
  assert.equal(core.formatarMoeda(null), '—');
});

test('interpreta preços digitados de várias formas', () => {
  const casos = {
    '8': 800, '8,5': 850, '8,50': 850, '8.50': 850, '8,': 800, ',5': 50,
    'R$ 1.234,56': 123456, '1.500': 150000, '12.345': 1234500, '0': 0, ' 10 ': 1000
  };
  for (const [texto, esperado] of Object.entries(casos)) {
    assert.deepEqual(core.interpretarPreco(texto), { valor: esperado }, texto);
  }
  assert.deepEqual(core.interpretarPreco(''), { vazio: true });
  assert.deepEqual(core.interpretarPreco('   '), { vazio: true });
  for (const ruim of ['abc', '8,505', '1,2,3', '.', '8.5.0', '-5', '1.23.4', '99999999', '1.234.567']) {
    assert.ok(core.interpretarPreco(ruim).erro, 'deveria recusar: ' + ruim);
  }
});

test('interpreta quantidades', () => {
  assert.deepEqual(core.interpretarQuantidade('3'), { valor: 3 });
  assert.ok(core.interpretarQuantidade('0').erro);
  assert.ok(core.interpretarQuantidade('').erro);
  assert.ok(core.interpretarQuantidade('2,5').erro);
  assert.ok(core.interpretarQuantidade('10000').erro);
});

test('formata data e hora no padrão DD/MM/AAAA às HH:mm (horário local)', () => {
  const ts = new Date(2026, 11, 24, 21, 5).getTime();
  assert.equal(core.formatarDataHora(ts), '24/12/2026 às 21:05');
  assert.equal(core.formatarDataHora(null), '—');
});

/* ---------------- Cenário 1: abertura e numeração ---------------- */

test('abre comanda com número sequencial, status ABERTA e horário', () => {
  const dados = novaBase();
  const a = core.abrirComanda(dados, '  João  ', 111);
  const b = core.abrirComanda(dados, 'Maria', 222);
  assert.equal(a.numero, 1);
  assert.equal(b.numero, 2);
  assert.equal(a.cliente, 'João');
  assert.equal(a.status, 'ABERTA');
  assert.equal(a.abertaEm, 111);
  assert.equal(a.fechadaEm, null);
  assert.equal(dados.proximoNumero, 3);
});

test('exige nome do cliente', () => {
  assert.throws(() => core.abrirComanda(novaBase(), '   '), /nome do cliente/);
});

test('nunca reutiliza números (nem após excluir comanda vazia ou contador corrompido)', () => {
  const dados = novaBase();
  core.abrirComanda(dados, 'A');
  const b = core.abrirComanda(dados, 'B');
  core.excluirComandaVazia(dados, b.id);
  assert.equal(core.abrirComanda(dados, 'C').numero, 3);
  dados.proximoNumero = 1; // contador corrompido
  assert.equal(core.abrirComanda(dados, 'D').numero, 4);
});

/* ---------------- Cenários 2, 3 e 4: consumo ---------------- */

test('cenário 2: primeiro consumo com subtotal', () => {
  const { c } = comandaCom([{ nome: 'Coca-Cola', quantidade: 1, precoCentavos: 800 }]);
  assert.equal(c.itens.length, 1);
  assert.equal(core.subtotalItem(c.itens[0]), 800);
});

test('cenário 3: unidades ADICIONAIS somam à quantidade atual', () => {
  const { c } = comandaCom([{ nome: 'Coca-Cola', quantidade: 1, precoCentavos: 800 }]);
  core.adicionarUnidades(c, c.itens[0].id, 1);
  assert.equal(c.itens[0].quantidade, 2);
  assert.equal(core.subtotalItem(c.itens[0]), 1600);
  core.adicionarUnidades(c, c.itens[0].id, 3);
  assert.equal(c.itens[0].quantidade, 5);
});

test('cenário 4: produto sem preço fica PENDENTE e o total fica incompleto', () => {
  const { c } = comandaCom([
    { nome: 'Coca-Cola', quantidade: 2, precoCentavos: 800 },
    { nome: 'Água', quantidade: 2, precoCentavos: null }
  ]);
  const t = core.calcularTotais(c);
  assert.equal(core.subtotalItem(c.itens[1]), null);
  assert.equal(t.totalConhecido, 1600);
  assert.equal(t.produtosSemPreco, 1);
  assert.equal(t.unidadesSemPreco, 2);
  assert.equal(t.unidades, 4);
  assert.equal(t.completo, false);
});

test('totalizador do exemplo: 2×8 + 3×10 + 1×5 = R$ 51,00', () => {
  const { c } = comandaCom([
    { nome: 'Coca-Cola', quantidade: 2, precoCentavos: 800 },
    { nome: 'Cerveja', quantidade: 3, precoCentavos: 1000 },
    { nome: 'Água', quantidade: 1, precoCentavos: 500 }
  ]);
  const t = core.calcularTotais(c);
  assert.equal(t.totalConhecido, 5100);
  assert.equal(t.completo, true);
});

test('total recalcula ao diminuir, excluir e alterar preço', () => {
  const { c } = comandaCom([
    { nome: 'Cerveja', quantidade: 3, precoCentavos: 1000 },
    { nome: 'Água', quantidade: 1, precoCentavos: null }
  ]);
  const cerveja = c.itens[0];
  const agua = c.itens[1];
  core.removerUnidades(c, cerveja.id, 1);
  assert.equal(core.calcularTotais(c).totalConhecido, 2000);
  core.alterarPreco(c, agua.id, 500);
  assert.equal(core.calcularTotais(c).totalConhecido, 2500);
  assert.equal(core.calcularTotais(c).completo, true);
  core.excluirItem(c, cerveja.id);
  assert.equal(core.calcularTotais(c).totalConhecido, 500);
  assert.throws(() => core.removerUnidades(c, agua.id, 1), /exclua o produto/);
});

test('agrupa produtos ignorando maiúsculas, espaços extras e acentos', () => {
  const { c } = comandaCom([
    { nome: 'Coca-Cola', quantidade: 1, precoCentavos: 800 },
    { nome: 'coca-cola', quantidade: 1, precoCentavos: null },
    { nome: '  COCA-COLA  ', quantidade: 2, precoCentavos: null },
    { nome: 'Água', quantidade: 1, precoCentavos: null },
    { nome: 'agua', quantidade: 1, precoCentavos: null }
  ]);
  assert.equal(c.itens.length, 2);
  assert.equal(c.itens[0].nome, 'Coca-Cola');
  assert.equal(c.itens[0].quantidade, 4);
  assert.equal(c.itens[0].precoCentavos, 800, 'preço existente preservado quando não informado');
  assert.equal(c.itens[1].quantidade, 2);
});

test('preço informado para produto existente sem preço é registrado', () => {
  const { c } = comandaCom([{ nome: 'Água', quantidade: 1, precoCentavos: null }]);
  assert.equal(core.analisarAdicao(c, 'água', 500).tipo, 'somar-definir-preco');
  core.adicionarConsumo(c, { nome: 'água', quantidade: 1, precoCentavos: 500 });
  assert.equal(c.itens[0].precoCentavos, 500);
  assert.equal(c.itens[0].quantidade, 2);
});

test('preço diferente exige confirmação (manter ou substituir)', () => {
  const { c } = comandaCom([{ nome: 'Cerveja', quantidade: 1, precoCentavos: 1000 }]);
  assert.equal(core.analisarAdicao(c, 'cerveja', 1200).tipo, 'conflito-preco');
  assert.throws(() => core.adicionarConsumo(c, { nome: 'cerveja', quantidade: 1, precoCentavos: 1200 }), /Confirme/);
  assert.equal(c.itens[0].quantidade, 1, 'nada muda sem confirmação');

  core.adicionarConsumo(c, { nome: 'cerveja', quantidade: 1, precoCentavos: 1200, politicaPreco: 'manter' });
  assert.equal(c.itens[0].precoCentavos, 1000);
  assert.equal(c.itens[0].quantidade, 2);

  core.adicionarConsumo(c, { nome: 'cerveja', quantidade: 1, precoCentavos: 1200, politicaPreco: 'substituir' });
  assert.equal(c.itens[0].precoCentavos, 1200);
  assert.equal(c.itens[0].quantidade, 3);
});

test('recusa produto vazio, quantidade inválida e preço inválido', () => {
  const { c } = comandaCom();
  assert.throws(() => core.adicionarConsumo(c, { nome: ' ', quantidade: 1, precoCentavos: null }), /produto/);
  assert.throws(() => core.adicionarConsumo(c, { nome: 'X', quantidade: 0, precoCentavos: null }), /Quantidade/);
  assert.throws(() => core.adicionarConsumo(c, { nome: 'X', quantidade: 1.5, precoCentavos: null }), /Quantidade/);
  assert.throws(() => core.adicionarConsumo(c, { nome: 'X', quantidade: 1, precoCentavos: -1 }), /Valor/);
  assert.equal(c.itens.length, 0);
});

/* ---------------- Cenários 6, 7 e 8: fechamento ---------------- */

test('cenário 6: fechar registra horário e preserva produtos', () => {
  const { c } = comandaCom([{ nome: 'Coca-Cola', quantidade: 2, precoCentavos: 800 }]);
  core.fecharComanda(c, 9999);
  assert.equal(c.status, 'FECHADA');
  assert.equal(c.fechadaEm, 9999);
  assert.equal(c.itens[0].quantidade, 2);
});

test('cenário 7: cliente que volta recebe NOVA comanda com outro número', () => {
  const dados = novaBase();
  const antiga = core.abrirComanda(dados, 'João');
  core.fecharComanda(antiga);
  assert.equal(core.abertasComMesmoNome(dados, 'joão').length, 0);
  const nova = core.abrirComanda(dados, 'João');
  assert.notEqual(nova.numero, antiga.numero);
  assert.equal(antiga.status, 'FECHADA');
  assert.equal(dados.comandas.length, 2);
});

test('cenário 8: comanda fechada não aceita nenhuma alteração', () => {
  const dados = novaBase();
  const c = core.abrirComanda(dados, 'João');
  core.adicionarConsumo(c, { nome: 'Coca-Cola', quantidade: 1, precoCentavos: 800 });
  const itemId = c.itens[0].id;
  core.fecharComanda(c);
  const bloqueio = /FECHADA/;
  assert.throws(() => core.adicionarConsumo(c, { nome: 'Água', quantidade: 1, precoCentavos: null }), bloqueio);
  assert.throws(() => core.adicionarUnidades(c, itemId, 1), bloqueio);
  assert.throws(() => core.removerUnidades(c, itemId, 1), bloqueio);
  assert.throws(() => core.alterarPreco(c, itemId, 100), bloqueio);
  assert.throws(() => core.excluirItem(c, itemId), bloqueio);
  assert.throws(() => core.fecharComanda(c), bloqueio);
  assert.throws(() => core.excluirComandaVazia(dados, c.id), bloqueio);
  assert.equal(c.itens.length, 1);
  assert.equal(c.itens[0].quantidade, 1);
});

test('só exclui comanda se estiver aberta e vazia', () => {
  const { dados, c } = comandaCom([{ nome: 'X', quantidade: 1, precoCentavos: null }]);
  assert.throws(() => core.excluirComandaVazia(dados, c.id), /sem nenhum consumo/);
});

/* ---------------- Busca e sugestões ---------------- */

test('busca por número ou parte do nome', () => {
  const dados = novaBase();
  ['João Silva', 'Maria', 'Joana'].forEach((n) => core.abrirComanda(dados, n));
  for (let i = 0; i < 9; i++) core.abrirComanda(dados, 'Cliente ' + i);
  const nomes = (lista) => lista.map((c) => c.cliente);
  assert.deepEqual(nomes(core.filtrarComandas(dados.comandas, 'jo')), ['João Silva', 'Joana']);
  assert.deepEqual(nomes(core.filtrarComandas(dados.comandas, 'JOAO')), ['João Silva']);
  assert.deepEqual(core.filtrarComandas(dados.comandas, '#2').map((c) => c.numero), [2]);
  assert.deepEqual(core.filtrarComandas(dados.comandas, '1').map((c) => c.numero), [1, 10, 11, 12]);
  assert.deepEqual(nomes(core.filtrarComandas(dados.comandas, 'cliente 1')), ['Cliente 1']);
  assert.equal(core.filtrarComandas(dados.comandas, '').length, 12);
});

test('sugere produtos mais usados com o último preço conhecido', () => {
  const dados = novaBase();
  const a = core.abrirComanda(dados, 'A');
  const b = core.abrirComanda(dados, 'B');
  core.adicionarConsumo(a, { nome: 'Cerveja', quantidade: 1, precoCentavos: 1000 }, 10);
  core.adicionarConsumo(b, { nome: 'cerveja', quantidade: 1, precoCentavos: 1200 }, 20);
  core.adicionarConsumo(b, { nome: 'Água', quantidade: 1, precoCentavos: null }, 30);
  const s = core.sugestoesProdutos(dados, 5);
  assert.equal(s[0].nome, 'cerveja');
  assert.equal(s[0].precoCentavos, 1200);
  assert.equal(s[1].nome, 'Água');
  assert.equal(s[1].precoCentavos, null);
});

/* ---------------- Validação e backup ---------------- */

test('validação recusa conteúdo irreconhecível', () => {
  assert.throws(() => core.validarDados(null));
  assert.throws(() => core.validarDados([]));
  assert.throws(() => core.validarDados({ comandas: 'x' }));
});

test('validação corrige registros danificados sem perder os bons', () => {
  const { dados, avisos } = core.validarDados({
    proximoNumero: 2,
    comandas: [
      { id: 'a', numero: 5, cliente: 'Ok', status: 'ABERTA', abertaEm: 10, itens: [
        { id: 'i1', nome: 'Coca', quantidade: 2, precoCentavos: 800 },
        { id: 'i1', nome: 'Água', quantidade: '3', precoCentavos: 'abc' },
        { nome: '', quantidade: 1 },
        { nome: 'Zero', quantidade: 0 }
      ] },
      { id: 'a', numero: 5, cliente: '', status: 'XYZ', fechadaEm: 50, itens: null },
      'lixo'
    ]
  });
  assert.ok(avisos.length >= 5);
  assert.equal(dados.comandas.length, 2);
  const [ok, reparada] = dados.comandas;
  assert.equal(ok.numero, 5);
  assert.equal(ok.itens.length, 2);
  assert.notEqual(ok.itens[0].id, ok.itens[1].id);
  assert.equal(ok.itens[1].quantidade, 3);
  assert.equal(ok.itens[1].precoCentavos, null);
  assert.equal(reparada.numero, 6, 'número repetido recebe novo número');
  assert.notEqual(reparada.id, 'a');
  assert.equal(reparada.status, 'FECHADA');
  assert.equal(reparada.cliente, 'Cliente sem nome');
  assert.equal(dados.proximoNumero, 7);
});

test('cenário 9: backup exportado e importado mantém os dados íntegros', () => {
  const dados = novaBase();
  const joao = core.abrirComanda(dados, 'João', 1000);
  core.adicionarConsumo(joao, { nome: 'Coca-Cola', quantidade: 2, precoCentavos: 800 }, 1100);
  core.adicionarConsumo(joao, { nome: 'Água', quantidade: 2, precoCentavos: null }, 1200);
  core.fecharComanda(joao, 2000);
  const maria = core.abrirComanda(dados, 'Maria "Mari"; da Silva', 3000);
  core.adicionarConsumo(maria, { nome: '=Cerveja', quantidade: 3, precoCentavos: 1050 }, 3100);

  const texto = JSON.stringify(core.montarBackup(dados, 5000));
  const lido = core.lerBackup(texto);
  assert.deepEqual(lido.dados, dados);
  assert.deepEqual(lido.avisos, []);
  assert.equal(lido.exportadoEm, 5000);
  assert.throws(() => core.lerBackup('{ quebrado'), /JSON/);
});

test('CSV abre no Excel brasileiro: BOM, ponto e vírgula, vírgula decimal e proteção de fórmulas', () => {
  const dados = novaBase();
  const c = core.abrirComanda(dados, 'Maria; "Mari"', new Date(2026, 11, 24, 21, 30).getTime());
  core.adicionarConsumo(c, { nome: '=Cerveja', quantidade: 3, precoCentavos: 105000 });
  core.adicionarConsumo(c, { nome: 'Água', quantidade: 1, precoCentavos: null });
  core.abrirComanda(dados, 'Vazio');
  const csv = core.gerarCsv(dados.comandas);
  const linhas = csv.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(linhas.length, 4);
  assert.match(linhas[0], /^Comanda;Cliente;Status;Abertura;Fechamento;Produto;Quantidade/);
  assert.equal(linhas[1], '1;"Maria; ""Mari""";ABERTA;24/12/2026 21:30;;\'=Cerveja;3;1050,00;3150,00;OK;3150,00;1');
  assert.match(linhas[2], /;Água;1;;;PENDENTE;3150,00;1$/);
  assert.match(linhas[3], /^2;Vazio;ABERTA;.*;;;;;Sem consumo;0,00;0$/);
});
