# Comandas · Bar da Barbearia

Aplicação web para controlar as comandas de consumo do bar da barbearia, feita para ser usada no **iPhone (Safari)** durante a noite de trabalho.

- HTML + CSS + JavaScript puro, sem bibliotecas e sem etapa de build.
- Dados salvos na hora no **LocalStorage** do aparelho (rápido e funciona sem internet).
- **Cópia automática no Google Planilhas**: cada alteração vai sozinha para uma planilha sua, com fila que espera a internet voltar. Se o iPhone perder os dados, tudo volta da planilha.
- Funciona **offline** depois do primeiro acesso.
- Pronta para publicar no **GitHub Pages**.

---

## Estrutura de arquivos

```
Comanda-Consumo/
├── index.html              Página única do aplicativo
├── manifest.webmanifest    Nome/ícone para "Adicionar à Tela de Início"
├── sw.js                   Modo offline (guarda os arquivos do app no aparelho)
├── .nojekyll               Faz o GitHub Pages publicar os arquivos como estão
├── css/
│   └── styles.css          Visual escuro, mobile first, ajustes do iPhone
├── js/
│   ├── core.js             Regras de negócio (comandas, totais, validação, CSV, backup)
│   ├── storage.js          Gravação no LocalStorage com cópia reserva e recuperação
│   ├── ui.js               Janelas, avisos rápidos, teclado do iPhone, arquivos
│   ├── sync.js             Cópia automática para o Google Planilhas (fila offline)
│   └── app.js              Telas, navegação e interações
├── google-apps-script/
│   └── Codigo.gs           Script que vai DENTRO da sua planilha (recebe as comandas)
├── icons/                  Ícones do aplicativo (180, 192 e 512 px)
└── tests/
    ├── core.test.js                Testes das regras de negócio
    ├── apps-script.test.js         Testes do script da planilha
    ├── planilha-falsa.js           Imitação do Google Planilhas usada nos testes
    └── servidor-planilha-falsa.js  "Planilha de mentira" para testar no navegador
```

A regra de negócio fica isolada em `js/core.js` (não mexe na tela nem no armazenamento). Isso facilita evoluções futuras — por exemplo, trocar o LocalStorage por um servidor alterando só `storage.js`.

---

## Funcionalidades

**Painel (comandas abertas)**
- Quantidade de comandas abertas e total em aberto (fica âmbar e avisa quando há produtos sem preço).
- Botão **+ NOVA COMANDA** sempre no alcance do polegar.
- Cards com número, cliente, itens, valor parcial e horário de abertura.
- Busca por nome (ignora acentos e maiúsculas) ou por número (`12` ou `#12`).

**Nova comanda**
- Só o nome do cliente; número sequencial automático que **nunca é reutilizado**.
- Avisa se já existe comanda **aberta** com o mesmo nome (evita duplicidade), com opção de ir até ela ou criar outra.

**Detalhes da comanda**
- Tabela Produto | Qtd | Unit. | Subtotal, com total em destaque.
- **+ ADICIONAR CONSUMO**: produto (texto livre), valor (opcional, aceita `8`, `8,5`, `8,50`, `8.50`) e quantidade.
- Sugestões rápidas dos produtos mais lançados, com o último preço — 2 toques para lançar sem digitar.
- **Tocar em um produto** abre "Adicionar quantas unidades?" com `−  1  +` (ou digitando). A quantidade é **somada** à atual (1 + 3 = 4).
- Produtos com o mesmo nome são agrupados (`Coca-Cola`, `coca-cola` e ` COCA-COLA ` são o mesmo).
- Sem preço informado → preserva o preço existente. Preço diferente → pede confirmação (usar o novo ou manter o atual).
- Corrigir produto: alterar preço, remover unidades, excluir (com confirmação).
- **DESFAZER** em cada aviso após lançar, corrigir ou fechar (proteção contra toque errado).

**Totalizador**
- Subtotal = quantidade × valor; total = soma dos produtos com preço.
- Recalcula na hora ao adicionar, aumentar, diminuir, excluir ou alterar preço.
- Produto sem preço = **PENDENTE** (nunca é tratado como grátis): o total vira "TOTAL CONHECIDO" com o aviso **"EXISTEM PRODUTOS SEM PREÇO. TOTAL INCOMPLETO."**

**Fechar comanda**
- Botão **FECHAR COMANDA / CLIENTE PAGOU** no fim da comanda (longe do botão de adicionar).
- Confirmação com cliente, número, total e alerta de preços pendentes; o botão de confirmar fica desativado por um instante para evitar toque acidental.
- Registra data/hora de fechamento; comanda fechada fica **somente leitura** e não aceita consumos (bloqueado na tela e na regra de negócio).
- Cliente voltou? Botão para abrir **nova** comanda já com o nome preenchido.

**Histórico**
- Comandas fechadas agrupadas por data, com abertura, fechamento, quantidade de produtos e total.
- Busca por nome ou número; detalhes em modo somente leitura.

**Planilha do Google (cópia automática)**
- Indicador no topo das telas: **Salvo 21:34** (verde), **Salvando…**, **3 sem enviar** (âmbar, sem internet), **Erro na planilha** (vermelho) ou **Sem planilha**. Tocar nele abre a tela de Backup.
- Sem internet, as alterações ficam numa fila guardada no aparelho (sobrevive a fechar o app) e são enviadas sozinhas quando a conexão volta.
- **ENVIAR AGORA**, **ABRIR A PLANILHA** e **TRAZER DADOS DA PLANILHA** (recupera tudo em um aparelho apagado ou novo).
- A numeração nunca se repete: se a planilha estiver à frente (ex.: aparelho apagado), o app continua dela.

**Backup / configurações**
- Exportar backup **JSON** e planilha **CSV** (abre no Excel: `;`, vírgula decimal, acentos corretos). No iPhone abre o menu Compartilhar (Salvar em Arquivos, WhatsApp, AirDrop).
- Importar backup JSON com resumo e confirmação antes de substituir.
- "Apagar todos os dados" (exige digitar APAGAR). Com planilha conectada, há a opção de apagar também a planilha (para limpar testes); sem marcar, só o aparelho é limpo, a planilha guarda tudo e a numeração continua.

**Segurança dos dados**
- Cada alteração é salva imediatamente e conferida.
- Uma cópia reserva da versão anterior é mantida; se os dados forem corrompidos, o app recupera sozinho e avisa.
- Dados lidos do armazenamento ou de um backup passam por validação (números repetidos, valores inválidos, campos faltando).
- Se o armazenamento falhar, aparece um alerta fixo com botão para exportar o backup na hora.
- Mudanças feitas em outra aba são detectadas (evita sobrescrever dados).

---

## Cenários testados

Testados no navegador com tela de iPhone Pro Max (430 × 932) e com testes automáticos:

| # | Cenário | Resultado |
|---|---------|-----------|
| 1 | Abrir comanda para João: número #1 automático, aparece nas abertas | ✅ |
| 2 | Coca-Cola, 1 un., R$ 8,00 → subtotal R$ 8,00 | ✅ |
| 3 | +1 Coca-Cola pela interface do produto → 2 un., R$ 16,00 (também 2 + 3 = 5) | ✅ |
| 4 | Água, 2 un., sem preço → PENDENTE e aviso de total incompleto | ✅ |
| 5 | Recarregar a página → comanda e produtos continuam | ✅ |
| 6 | Fechar a comanda do João → some das abertas e aparece no histórico | ✅ |
| 7 | Nova comanda para João → recebe #2; a #1 continua no histórico | ✅ |
| 8 | Tentar adicionar em comanda fechada → bloqueado (tela e regra) | ✅ |
| 9 | Exportar, apagar tudo, importar → dados idênticos aos originais | ✅ |

Também verificados: preço diferente com confirmação, agrupamento por nome, desfazer, preencher preço pendente, remover/excluir produto, busca, alerta de nome duplicado, recuperação de dados corrompidos, layout com o teclado aberto e modo offline.

**Planilha do Google** (testado no navegador com o script real rodando sobre uma planilha simulada, e com testes automáticos):

| Cenário | Resultado |
|---------|-----------|
| Link errado, link `/dev` e chave errada → mensagem clara, nada é salvo | ✅ |
| Conectar com 3 comandas no aparelho → as 3 aparecem nas abas Comandas e Itens | ✅ |
| Lançar consumo → indicador "Salvando…" e, em ~2 s, "Salvo" com a planilha atualizada | ✅ |
| DESFAZER depois do envio → a planilha volta ao valor anterior | ✅ |
| Sem internet: lançar, abrir comanda, fechar e reabrir o app → "2 sem enviar"; internet volta → enviado sozinho em 4 s | ✅ |
| iPhone apagado → conectar de novo → "TRAZER DA PLANILHA" → dados idênticos e numeração continua | ✅ |
| Excluir comanda vazia e fechar comanda → refletido na planilha | ✅ |
| Apagar tudo sem marcar a planilha → planilha intacta, próxima comanda continua a numeração | ✅ |
| Apagar tudo marcando a planilha → os dois zerados; sem internet → nada é apagado | ✅ |
| Chave trocada no script → indicador vermelho; corrigido → reenviado sozinho | ✅ |
| Nomes como `=SOMA(1;2)` ou `001` → gravados como texto, voltam iguais | ✅ |

Para rodar os testes automáticos (precisa do [Node.js](https://nodejs.org)):

```powershell
node --test
```

---

## Cópia automática no Google Planilhas

Recomendado. O aparelho continua sendo o "caixa" (rápido e funciona sem internet) e a planilha recebe uma cópia de cada alteração em poucos segundos.

### Configurar (uma vez só, ~5 minutos, no computador)

1. Crie uma planilha nova no Google Planilhas (<https://sheets.new>), com o nome que quiser, por exemplo **Comandas do Bar**.
2. Na planilha, vá em **Extensões → Apps Script**.
3. Apague o código que aparece e cole **todo** o conteúdo do arquivo [`google-apps-script/Codigo.gs`](google-apps-script/Codigo.gs).
4. Na linha `var CHAVE = 'TROQUE-POR-UMA-SENHA';`, troque o texto entre aspas por uma senha sua (ex.: `var CHAVE = 'barbearia-2027-xyz';`). Clique no ícone de salvar.
   - **Não** coloque a sua senha no arquivo do GitHub: troque só no Apps Script.
5. Clique em **Implantar → Nova implantação**. Na engrenagem ao lado de "Selecionar tipo", escolha **App da Web**.
   - **Executar como:** Eu
   - **Quem pode acessar:** Qualquer pessoa
6. Clique em **Implantar** e autorize o acesso à sua conta. Se aparecer "O Google não verificou este app", clique em **Avançado → Acessar (não seguro)**: o "app" é o seu próprio script, que só mexe nesta planilha.
7. Copie o **URL do app da Web** (termina em `/exec`). Mande para o iPhone (por exemplo pelo WhatsApp para você mesmo).
8. No iPhone, abra o app → **Backup** → cole o link e a chave → **CONECTAR PLANILHA**.

Pronto: as abas **Comandas**, **Itens** e **Controle** são criadas sozinhas na planilha.

> **Guarde o link e a chave** (por exemplo numa nota). São eles que trazem os dados de volta se o iPhone for apagado. O link pode ser visto de novo em **Implantar → Gerenciar implantações**.

> **Conta do Google de empresa (Google Workspace):** se a opção "Qualquer pessoa" não aparecer, o administrador bloqueou. Use uma conta Gmail pessoal para a planilha.

### O que vai para a planilha

- **Comandas:** uma linha por comanda: número, cliente, status, abertura, fechamento, resumo dos produtos, unidades, produtos sem preço, total conhecido e se o total está completo.
- **Itens:** uma linha por produto consumido (comanda, cliente, produto, quantidade, valor unitário, subtotal, `OK`/`PENDENTE`). Boa para filtros e tabelas dinâmicas.
- **Controle:** próximo número de comanda e horário da última cópia.

As colunas ocultas **ID** e **Dados** servem para restaurar o aplicativo: não edite nem apague. Para análises, crie **outras abas** (por exemplo com `=QUERY(Itens!A:H; ...)`). A planilha é uma **cópia**: correções devem ser feitas no aplicativo (alterações feitas direto na planilha não voltam para o app e são sobrescritas na próxima alteração daquela comanda).

### Se o iPhone perder os dados (ou trocar de aparelho)

1. Abra o app → **Backup** → cole o mesmo link e a mesma chave → **CONECTAR PLANILHA**.
2. O app avisa que a planilha já tem comandas → **TRAZER DA PLANILHA** → confirme.
3. Tudo volta, inclusive as comandas abertas, e a numeração continua de onde parou.

### Atualizar o script no futuro

Se um dia o `Codigo.gs` mudar: cole a nova versão no Apps Script, salve e use **Implantar → Gerenciar implantações → (lápis) → Versão: Nova versão → Implantar**. Assim o link continua o mesmo. (Uma "Nova implantação" geraria outro link.)

### Limites

- Pensado para **um aparelho** lançando. Se dois aparelhos alterarem a mesma comanda, vale a última alteração enviada.
- O Google limita o uso gratuito, mas o volume de um bar fica muito abaixo do limite.

---

## Publicar no GitHub Pages

### Opção A — pelo site do GitHub (sem instalar nada)

1. Entre em <https://github.com> e crie uma conta, se ainda não tiver.
2. Clique em **New repository** (botão verde). Dê um nome, por exemplo `comandas`, marque **Public** e clique em **Create repository**.
3. Na página do repositório, clique em **uploading an existing file**.
4. Arraste **todo o conteúdo** desta pasta (os arquivos `index.html`, `manifest.webmanifest`, `sw.js`, `.nojekyll`, `README.md` e as pastas `css`, `js`, `icons`, `google-apps-script`). A pasta `tests` é opcional; a pasta `.claude` não precisa.
   - Dica: o arquivo `.nojekyll` pode ficar oculto no Windows; ele é recomendado mas não obrigatório.
5. Clique em **Commit changes**.
6. Vá em **Settings → Pages**. Em **Branch**, escolha `main` e a pasta `/ (root)`. Clique em **Save**.
7. Aguarde 1–2 minutos. O endereço aparece no topo dessa página, no formato:
   `https://SEU-USUARIO.github.io/comandas/`

### Opção B — pelo terminal (com Git instalado)

```powershell
git init
```
```powershell
git add .
```
```powershell
git commit -m "Controle de comandas"
```
```powershell
git branch -M main
```
```powershell
git remote add origin https://github.com/SEU-USUARIO/comandas.git
```
```powershell
git push -u origin main
```

Depois ative em **Settings → Pages** (branch `main`, pasta `/ (root)`).

### Publicar uma nova versão

Envie os arquivos alterados para o repositório e, em `sw.js`, aumente a versão (ex.: `comandas-v1.1.0` → `comandas-v1.1.1`). No iPhone, a versão nova é usada a partir da segunda abertura do app.

---

## Usar no iPhone

1. Abra o endereço do GitHub Pages no **Safari**.
2. Toque em **Compartilhar** (quadrado com seta) → **Adicionar à Tela de Início** → **Adicionar**.
3. A partir daí, abra **sempre pelo ícone "Comandas"** na tela de início. Ele abre em tela cheia, como um aplicativo, e funciona mesmo sem internet.

**Importante sobre os dados**

- O app grava primeiro no iPhone, dentro do navegador. Com a planilha conectada, uma cópia vai sozinha para o Google: confira o indicador **Salvo HH:MM** no topo da tela.
- O ícone da Tela de Início e o Safari guardam dados **separados**. Conecte a planilha **no ícone** (que é onde você vai usar).
- Limpar os dados do Safari ou ficar muitos dias sem abrir o app pode apagar os dados do iPhone. Com a planilha, é só usar **TRAZER DADOS DA PLANILHA**.
- Sem planilha conectada, exporte o backup (**Backup → EXPORTAR BACKUP (JSON)**) ao final de cada noite.

**Antes da primeira noite de uso**, depois de testar à vontade, use **Backup → APAGAR TODOS OS DADOS** marcando **Apagar também a planilha do Google**, para começar com a numeração do #1 e a planilha limpa.

---

## Testar no computador

Abra um terminal na pasta do projeto e rode:

```powershell
python -m http.server 8765
```

Depois acesse <http://localhost:8765> no navegador. (O modo offline fica desligado em `localhost` para facilitar o desenvolvimento; para testá-lo, acesse <http://localhost:8765/?sw=1>.)

Para testar a cópia para a planilha sem conta Google, rode em outro terminal a planilha simulada (precisa do Node.js):

```powershell
node tests/servidor-planilha-falsa.js
```

No app, em **Backup**, use o link `http://127.0.0.1:8766/exec` e a chave `teste123`. O conteúdo das abas simuladas aparece em <http://127.0.0.1:8766/__planilha>.

---

## Possíveis evoluções

- Reabrir comanda fechada por engano (com senha ou registro do motivo).
- Lista de produtos com preços padrão.
- Relatório da noite (total por produto, por horário).
- Vários aparelhos lançando ao mesmo tempo (hoje vale a última alteração de cada comanda).
- Resumo da noite calculado direto numa aba da planilha.
