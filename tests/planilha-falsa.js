/*
 * planilha-falsa.js — Imitação mínima do Google Planilhas para testar o
 * google-apps-script/Codigo.gs no computador (sem conta Google).
 *
 * Reproduz as regras que importam para o script: linhas máximas da aba,
 * getLastRow ignorando células vazias, proibição de apagar todas as linhas
 * abaixo do cabeçalho congelado e erro ao gravar fora dos limites.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARQUIVO_SCRIPT = path.join(__dirname, '..', 'google-apps-script', 'Codigo.gs');

function vazio(v) { return v === '' || v === null || v === undefined; }

function Aba(nome) {
  this.nome = nome;
  this.linhas = [];          // linhas[i][j] = valor da célula (i, j), base 0
  this.formatos = {};        // "i,j" => formato
  this.maxLinhas = 1000;
  this.congeladas = 0;
  this.colunasOcultas = {};
}

Aba.prototype.getName = function () { return this.nome; };
Aba.prototype.getMaxRows = function () { return this.maxLinhas; };

Aba.prototype.getLastRow = function () {
  for (var i = this.linhas.length - 1; i >= 0; i--) {
    var l = this.linhas[i];
    if (l && l.some(function (v) { return !vazio(v); })) return i + 1;
  }
  return 0;
};

Aba.prototype.getLastColumn = function () {
  var max = 0;
  this.linhas.forEach(function (l) {
    if (!l) return;
    for (var j = l.length - 1; j >= 0; j--) {
      if (!vazio(l[j])) { max = Math.max(max, j + 1); break; }
    }
  });
  return max;
};

Aba.prototype.insertRowsAfter = function (depoisDe, qtd) {
  var novas = [];
  for (var k = 0; k < qtd; k++) novas.push([]);
  Array.prototype.splice.apply(this.linhas, [depoisDe, 0].concat(novas));
  this.maxLinhas += qtd;
};

Aba.prototype.deleteRows = function (inicio, qtd) {
  if (inicio < 1 || inicio + qtd - 1 > this.maxLinhas) throw new Error('Linhas fora dos limites.');
  if (this.maxLinhas - qtd <= this.congeladas) {
    throw new Error('Não é possível excluir todas as linhas não congeladas.');
  }
  this.linhas.splice(inicio - 1, qtd);
  this.maxLinhas -= qtd;
};

Aba.prototype.setFrozenRows = function (n) { this.congeladas = n; };
Aba.prototype.setColumnWidth = function () { return this; };
Aba.prototype.hideColumns = function (col, qtd) {
  for (var k = 0; k < (qtd || 1); k++) this.colunasOcultas[col + k] = true;
};

Aba.prototype.getRange = function (a, b, c, d) {
  if (typeof a === 'string') {
    var m = /^([A-Z]+)(\d+)$/.exec(a);
    if (!m) throw new Error('Notação A1 não suportada pela planilha falsa: ' + a);
    var col = 0;
    for (var k = 0; k < m[1].length; k++) col = col * 26 + (m[1].charCodeAt(k) - 64);
    return new Faixa(this, Number(m[2]), col, 1, 1);
  }
  return new Faixa(this, a, b, c === undefined ? 1 : c, d === undefined ? 1 : d);
};

/** Conteúdo visível (sem linhas vazias no fim), para conferência nos testes. */
Aba.prototype.dump = function () {
  var ultima = this.getLastRow();
  var ncol = this.getLastColumn();
  var saida = [];
  for (var i = 0; i < ultima; i++) {
    var l = this.linhas[i] || [];
    var linha = [];
    for (var j = 0; j < ncol; j++) linha.push(vazio(l[j]) ? '' : l[j]);
    saida.push(linha);
  }
  return saida;
};

function Faixa(aba, linha, coluna, nLinhas, nColunas) {
  if (linha < 1 || coluna < 1 || nLinhas < 1 || nColunas < 1) {
    throw new Error('Faixa inválida: ' + [linha, coluna, nLinhas, nColunas].join(','));
  }
  this.aba = aba;
  this.linha = linha;
  this.coluna = coluna;
  this.nLinhas = nLinhas;
  this.nColunas = nColunas;
}

Faixa.prototype.conferirLimites = function () {
  if (this.linha + this.nLinhas - 1 > this.aba.maxLinhas) {
    throw new Error('Os limites da faixa estão fora da planilha (linha ' + (this.linha + this.nLinhas - 1) + ' > ' + this.aba.maxLinhas + ').');
  }
};

Faixa.prototype.getValues = function () {
  this.conferirLimites();
  var saida = [];
  for (var i = 0; i < this.nLinhas; i++) {
    var l = this.aba.linhas[this.linha - 1 + i] || [];
    var linha = [];
    for (var j = 0; j < this.nColunas; j++) {
      var v = l[this.coluna - 1 + j];
      linha.push(vazio(v) ? '' : (v instanceof Date ? new Date(v.getTime()) : v));
    }
    saida.push(linha);
  }
  return saida;
};

Faixa.prototype.setValues = function (valores) {
  this.conferirLimites();
  if (!Array.isArray(valores) || valores.length !== this.nLinhas) {
    throw new Error('setValues: número de linhas (' + (valores && valores.length) + ') diferente da faixa (' + this.nLinhas + ').');
  }
  for (var i = 0; i < this.nLinhas; i++) {
    if (!Array.isArray(valores[i]) || valores[i].length !== this.nColunas) {
      throw new Error('setValues: número de colunas diferente da faixa na linha ' + i + '.');
    }
    var idx = this.linha - 1 + i;
    var l = this.aba.linhas[idx] || (this.aba.linhas[idx] = []);
    for (var j = 0; j < this.nColunas; j++) {
      var v = valores[i][j];
      if (v !== null && typeof v === 'object' && !(v instanceof Date) && Object.prototype.toString.call(v) !== '[object Date]') {
        throw new Error('setValues: valor não suportado (objeto).');
      }
      l[this.coluna - 1 + j] = v;
    }
  }
  return this;
};

Faixa.prototype.clearContent = function () {
  for (var i = 0; i < this.nLinhas; i++) {
    var l = this.aba.linhas[this.linha - 1 + i];
    if (!l) continue;
    for (var j = 0; j < this.nColunas; j++) l[this.coluna - 1 + j] = '';
  }
  return this;
};

Faixa.prototype.setNumberFormat = function (f) {
  for (var i = 0; i < this.nLinhas; i++) {
    for (var j = 0; j < this.nColunas; j++) this.aba.formatos[(this.linha - 1 + i) + ',' + (this.coluna - 1 + j)] = f;
  }
  return this;
};

Faixa.prototype.setNumberFormats = function (matriz) {
  if (matriz.length !== this.nLinhas) throw new Error('setNumberFormats: linhas diferentes da faixa.');
  for (var i = 0; i < this.nLinhas; i++) {
    if (matriz[i].length !== this.nColunas) throw new Error('setNumberFormats: colunas diferentes da faixa.');
    for (var j = 0; j < this.nColunas; j++) this.aba.formatos[(this.linha - 1 + i) + ',' + (this.coluna - 1 + j)] = matriz[i][j];
  }
  return this;
};

['setFontWeight', 'setBackground', 'setFontColor'].forEach(function (m) {
  Faixa.prototype[m] = function () { return this; };
});

function Planilha() {
  this.abas = [new Aba('Página1')];
}
Planilha.prototype.getSheetByName = function (nome) {
  return this.abas.filter(function (a) { return a.nome === nome; })[0] || null;
};
Planilha.prototype.insertSheet = function (nome) {
  if (this.getSheetByName(nome)) throw new Error('Já existe uma aba chamada ' + nome);
  var aba = new Aba(nome);
  this.abas.push(aba);
  return aba;
};
Planilha.prototype.getSheets = function () { return this.abas.slice(); };
Planilha.prototype.getUrl = function () { return 'https://docs.google.com/spreadsheets/d/PLANILHA-FALSA/edit'; };
Planilha.prototype.deleteSheet = function (aba) {
  if (this.abas.length < 2) throw new Error('Não é possível excluir a única aba.');
  this.abas = this.abas.filter(function (a) { return a !== aba; });
};

/**
 * Carrega o Codigo.gs com a planilha falsa.
 * Retorna { planilha, chamar(corpo), get(), script } — chamar() devolve o JSON de resposta.
 */
function carregarScript(opcoes) {
  opcoes = opcoes || {};
  var fonte = fs.readFileSync(ARQUIVO_SCRIPT, 'utf8');
  if (opcoes.chave !== undefined) {
    var trocado = fonte.replace(/^var CHAVE = '[^']*';/m, 'var CHAVE = ' + JSON.stringify(opcoes.chave) + ';');
    if (trocado === fonte && opcoes.chave !== 'TROQUE-POR-UMA-SENHA') throw new Error('Não achei a linha da CHAVE no Codigo.gs');
    fonte = trocado;
  }
  var planilha = opcoes.planilha || new Planilha();
  var travas = { ativas: 0 };
  var contexto = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: function () { return planilha; } },
    LockService: {
      getScriptLock: function () {
        return {
          waitLock: function () { travas.ativas += 1; },
          releaseLock: function () { travas.ativas -= 1; }
        };
      }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: function (texto) {
        return { conteudo: texto, tipo: null, setMimeType: function (t) { this.tipo = t; return this; } };
      }
    }
  });
  vm.runInContext(fonte, contexto, { filename: 'Codigo.gs' });

  function chamar(corpo) {
    var saida = contexto.doPost({ postData: { contents: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) } });
    return JSON.parse(saida.conteudo);
  }
  function get() { return JSON.parse(contexto.doGet({}).conteudo); }

  return { planilha: planilha, chamar: chamar, get: get, script: contexto, travas: travas };
}

module.exports = { Planilha: Planilha, Aba: Aba, carregarScript: carregarScript };
