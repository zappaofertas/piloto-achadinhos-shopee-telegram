# Cupons Shopee — o que a API permite (e o que não permite)

Registrado em 2026-12-14, a partir do relatório de modelos grandes
(`~/workspace/ofertas/modelos-grupos-ofertas.md`): cupom é isca forte nos
grupos grandes, mas **nunca inventar cupom**.

## Fato verificado

A Shopee Affiliate Open API (GraphQL, Brasil) **não expõe cupom/voucher**:
não há campo de código de cupom, valor de voucher nem condição de uso nas
queries disponíveis (`productOfferV2`, `shopOfferV2`, `shopeeOfferV2`,
relatórios de conversão e feeds de itens). `shopeeOfferV2` devolve
campanhas oficiais de categoria (nome/link/período/comissão), não código
de cupom utilizável pelo comprador.

Consequência: o piloto **não posta cupom** hoje. Postar "use o cupom X"
sem código real verificável seria inventar dado — proibido.

## O que foi implementado

1. **Mapeamento defensivo** (`src/shopee.ts`, `mapNode`): se a API um dia
   devolver campo real (`couponCode`/`voucherCode` e rótulo), ele entra em
   `Offer.couponCode`/`couponLabel`. Sem campo, nada é preenchido.
2. **Template** (`src/templates.ts`): a linha `🎟️ Cupom: <code>…</code>`
   só aparece quando há código real na oferta. Sem código, nenhuma menção
   a cupom no post.
3. **Prova de preço honesta** no mesmo template: preço atual, desconto
   rotulado como *taxa oficial da Shopee* (`priceDiscountRate`), nota e
   vendidos só quando fortes e reais (≥4,9 e ≥1.000, decisão de
   2026-12-11) e nome da loja (`shopName`) quando a API devolve. Sem
   "de/por" de faixa de variantes e sem histórico inventado.

## Caminho futuro (se Fábio quiser pauta de cupons)

Cupom verificável fora da API só entra com fonte conferida manualmente
(ex.: página oficial de cupons da Shopee/afiliados), código, condição,
validade e link — registrado com data de verificação, e postado só dentro
da validade. Sem essa fonte, a pauta continua sendo oferta com desconto
oficial, que é o dado real que a API entrega.
