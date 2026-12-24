# Comandas · Bar da Barbearia

Aplicação web para controlar as comandas de consumo do bar da barbearia, feita para ser usada no **iPhone (Safari)** durante a noite de trabalho.

- HTML + CSS + JavaScript puro, sem bibliotecas e sem etapa de build.
- Dados salvos no **LocalStorage** do navegador (sem servidor, sem login).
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
│   └── app.js              Telas, navegação e interações
├── icons/                  Ícones do aplicativo (180, 192 e 512 px)
└── tests/
    └── core.test.js        Testes automáticos das regras de negócio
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

**Backup / configurações**
- Exportar backup **JSON** e planilha **CSV** (abre no Excel: `;`, vírgula decimal, acentos corretos). No iPhone abre o menu Compartilhar (Salvar em Arquivos, WhatsApp, AirDrop).
- Importar backup JSON com resumo e confirmação antes de substituir.
- Aviso de que os dados ficam no navegador do aparelho.
- "Apagar todos os dados" (exige digitar APAGAR) para começar do zero após os testes.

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

Para rodar os testes automáticos (precisa do [Node.js](https://nodejs.org)):

```powershell
node --test
```

---

## Publicar no GitHub Pages

### Opção A — pelo site do GitHub (sem instalar nada)

1. Entre em <https://github.com> e crie uma conta, se ainda não tiver.
2. Clique em **New repository** (botão verde). Dê um nome, por exemplo `comandas`, marque **Public** e clique em **Create repository**.
3. Na página do repositório, clique em **uploading an existing file**.
4. Arraste **todo o conteúdo** desta pasta (os arquivos `index.html`, `manifest.webmanifest`, `sw.js`, `.nojekyll` e as pastas `css`, `js`, `icons`). A pasta `tests` é opcional.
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

Envie os arquivos alterados para o repositório e, em `sw.js`, aumente a versão (ex.: `comandas-v1.0.0` → `comandas-v1.0.1`). No iPhone, a versão nova é usada a partir da segunda abertura do app.

---

## Usar no iPhone

1. Abra o endereço do GitHub Pages no **Safari**.
2. Toque em **Compartilhar** (quadrado com seta) → **Adicionar à Tela de Início** → **Adicionar**.
3. A partir daí, abra **sempre pelo ícone "Comandas"** na tela de início. Ele abre em tela cheia, como um aplicativo, e funciona mesmo sem internet.

**Importante sobre os dados**

- Os dados ficam **somente neste iPhone**, dentro do navegador. Não aparecem em outro aparelho.
- O ícone da Tela de Início e o Safari guardam dados **separados**. Se começou a usar pelo Safari e depois criou o ícone, exporte o backup no Safari e importe no ícone.
- Limpar os dados do Safari ("Limpar Histórico e Dados") pode **apagar as comandas**. O iPhone também pode apagar dados de sites que ficam muitos dias sem uso.
- **Ao final de cada noite**, vá em **Backup → EXPORTAR BACKUP (JSON)** e salve em Arquivos ou envie para você mesmo pelo WhatsApp.

**Antes da primeira noite de uso**, depois de testar à vontade, use **Backup → APAGAR TODOS OS DADOS** para começar com a numeração do #1.

---

## Testar no computador

Abra um terminal na pasta do projeto e rode:

```powershell
python -m http.server 8765
```

Depois acesse <http://localhost:8765> no navegador. (O modo offline fica desligado em `localhost` para facilitar o desenvolvimento; para testá-lo, acesse <http://localhost:8765/?sw=1>.)

---

## Possíveis evoluções

- Reabrir comanda fechada por engano (com senha ou registro do motivo).
- Lista de produtos com preços padrão.
- Relatório da noite (total por produto, por horário).
- Sincronização entre aparelhos (exigiria um servidor).
