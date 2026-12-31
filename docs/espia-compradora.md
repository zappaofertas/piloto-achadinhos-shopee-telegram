# Espiã Compradora — leitura direta × indireta das conversões

A Espiã Compradora enxerga o que a vitrine não mostra: **o que o
comprador realmente comprou depois do clique**, não só o que foi
anunciado. Ela lê as conversões oficiais importadas no estado do robô
(`state.conversionResults`) e classifica cada pedido:

| Classe | Significado |
|---|---|
| **DIRETA** | Item comprado = item do post/link de origem (atribuição `direct-item` do Radar: o item casa com um post da Zappa na janela de 7 dias). É a venda do produto anunciado. |
| **INDIRETA** | A origem é comprovada pela cadeia de Sub ID (`fabio|canal|produto|cliquepremiado` desde 2026-12-31; legada `zappa|canal|mecanismo|fonte` nos dados anteriores — atribuição `subid-chain`), mas o item comprado é **outro**. O clique no post X rendeu a compra do produto Y. Credita canal/fonte; o mecanismo contado é o do item comprado, nunca o do anunciado. |
| **SEM ATRIBUIÇÃO** | Sem Sub ID e sem item de origem conhecido (`aggregate-only`) — o caso legado. Entra no total da conta, mas não prova origem nenhuma. |

Regras honestas da leitura:

- O campo **Canal** do Relatório de Comissão (ex.: `Shopeevideo-Shopee`)
  é o rótulo da própria Shopee. Ele é registrado e agregado à parte,
  mas **não** transforma um pedido sem Sub ID em origem Zappa.
- O **Tipo de atribuição** da Shopee (ex.: "Pedido na mesma loja")
  descreve a relação da compra com a **loja**, não com a Zappa — não
  muda a classe.
- Comissão da leitura: **líquida do afiliado** quando o relatório a
  traz; senão a estimada; senão a aprovada.

## Fonte dos dados: Relatório de Comissão (Affiliate Commission Report)

É o CSV que a Affiliate Open API não substitui nesse formato: traz,
por pedido+item, `Sub_id1..Sub_id5`, `Canal`, `Tipo de Conteúdo`,
`Tipo de atribuição` e a **Comissão líquida do afiliado(R$)**.

### Onde baixar

Portal do Afiliado Shopee (`affiliate.shopee.com.br`) → área de
relatórios de desempenho → **Relatório de Comissão / Conversão**
(Affiliate Commission Report) → período desejado → Exportar → baixar o
CSV na Gestão de exportação. O export de 2026-12-30 cobriu 01/10–29/12
(90 dias) num único arquivo.

### Periodicidade sugerida

Junto de **cada importação de cliques** (o CSV de cliques é manual,
limite de 7 dias por export) e **pelo menos 1×/mês** para fechar o mês:
a rotina automática das **08:40** (`import-results.yml`) importa o
conversionReport da API todos os dias, mas a API não traz Canal,
Tipo de Conteúdo nem a comissão líquida no layout do portal — o CSV
complementa e **converge** com o registro da API pela deduplicação
por ID do pedido + ID do item (atualiza e enriquece; não duplica).

## Como importar e gerar a leitura

```bash
npm run build
# Importa (deduplica por pedido+item; fonte shopee-csv-commission)
node dist/import-results.js --csv <AffiliateCommissionReport.csv> --type commission
# Gera a leitura (stdout ou arquivo)
npm run espia
node dist/espia.js --out leitura-espia.md
```

O `--type auto` também reconhece o relatório pelas colunas de
comissão (`detectCsvKind` → `commission`).

## Estado de nascimento (2026-12-30)

Primeira importação: **1 pedido** no período 01/10–29/12/2026 — o
legado inteiro sem Sub ID (o mesmo pedido que a API já trouxera em
21/12; o CSV convergiu com ele). Resultado: **0 diretas, 0 indiretas,
1 sem atribuição** (canal Shopee `Shopeevideo-Shopee`). É o resultado
válido esperado: enquanto os cliques e compras não carregarem a
cadeia de Sub ID, a Espiã só enxerga o agregado — a leitura direta ×
indireta passa a existir quando a cadeia começar a voltar preenchida
nos relatórios.
