# Critério de seleção — impulso / efeito uau (2026-12-14)

Pedido do Fábio: produtos de compra por impulso, achadinhos efeito uau,
diferenciados que induzem compra instantânea, em alta com comissão,
muitas vendas e poucos divulgadores.

## O que já existia
Score 0–100 (desconto 35 + comissão 20 + vendas 30 + avaliação 15,
limiar 60), filtros de qualidade (desconto ≥20%, nota ≥4,0, vendas ≥50,
preço R$10–500), dedup 5 dias, diversidade por categoria, keywords
genéricas de categoria, busca ordenada por relevância.

## O que entrou
- **Bônus impulso/uau 0–12 no score** (`impulsePoints`): ticket de
  impulso (≤R$30 vale mais), desconto ≥40/50%, vendas ≥1.000/5.000,
  commissionRate ≥5/7/10% e termos diferenciados no título (mini,
  portátil, dobrável, magnético, LED, USB, recarregável, automático,
  inteligente, multifuncional, organizador, massageador, 3 em 1, sem
  fio, adesivo, giratório, retrátil). Piso de qualidade inalterado.
- **Busca ordenada por vendidos** (sortType 2) em vez de relevância.
- **Keywords de impulso/uau** no rodízio: mini portátil, magnético,
  massageador, led recarregável, organizador casa, utilidades cozinha,
  achadinhos casa, dobrável, automático usb, 3 em 1.

## Limites reais da API (não inventar)
A Shopee Affiliate Open API (productOfferV2) expõe preço, desconto
oficial, vendas, avaliação, comissão e taxa, loja. **Não expõe**
vídeos da Shopee, nº de divulgadores/afiliados por produto, cupom
(ver cupons-shopee.md) nem velocidade de vendas no tempo. "Poucos
divulgadores" e "em alta em vídeos" não são mensuráveis pela API —
proxy honesto usado: muitas vendas + comissão alta + ticket de
impulso + título diferenciado. Se um dia houver fonte oficial, entra.
