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

## Correção anti-lojinha (2026-12-14, noite — Fábio)
Diagnóstico do dia: 14 postadas, maioria R$10–40 de commodity
(saco de lixo R$11,29, faixas/laços de cabelo R$10–11,67,
percarbonato R$16,49, pistola de cola R$19,99). Causas: bônus de
impulso premiava o ticket mais barato (≤R$30 = máximo), vendas em
massa + desconto % alto de commodity estouravam o score, keywords
genéricas (faixa elástica, papelaria, decoração, cozinha...) e piso
baixo (R$10, nota 4,0, 50 vendas).
Correção sem baixar piso — pelo contrário:
- Ticket de achadinho R$25–90 vale o máximo; R$90–200 desejo;
  abaixo de R$25 só gadget diferenciado (termo uau) e com bônus baixo.
- Commodity de lojinha bloqueada no filtro + penalidade 25 no score.
- Pisos: preço mínimo R$15, nota ≥4,6, vendas ≥100.
- Keywords genéricas fora; entram gadgets diferenciados
  (mini aspirador, massageador elétrico, luminária LED, seladora
  a vácuo, escova elétrica de limpeza etc.).
- Fila herdada é limpa pelo critério atual a cada ciclo.

## Tetos/cooldown por categoria normalizada (Fábio, 2026-12-21)

Mecanismo normalizado (sinônimos/título, não keyword literal): máximo 1 postagem/dia e 3 em 7 dias. Categoria ampla: máximo 3/dia e 20% das últimas 40 postagens. Fila viva: máximo 2 por mecanismo e 8 por categoria ampla, excedente limpo a cada ciclo mantendo maior score/fidelidade. Pré-envio revalida contra posted+fila. Produto validado fura fila/intervalo, nunca teto/cooldown/anti-repetição: fica primeiro elegível do próximo slot permitido. Auditoria em `workspace/goals/automated-affiliate-offers-system/hidden_files/auditoria-categoria-robo-2026-12-21.md`. Implementado em 2026-12-21 após liberação de Fábio: fingerprint de mecanismo com sinônimos, dedup equivalente contra posted+fila inclusive validated/outro item/loja/título, repost sem isenção, pré-envio revalidando posted+fila e fila limpa a cada ciclo. Caso braços musculosos pet: 2 posts em 21/12 com itens/keywords diferentes; o segundo passa a ser bloqueado pelo teto de mecanismo 1/dia.

## Rotina lógica de escolha — camada de diferencial (Fábio, 2026-12-21)

Correção do Fábio: **não apagar critérios iniciais/inteligência
original; somente agregar** a camada de diferencial como etapa
adicional ordenada. Rotina completa, nesta ordem:

1. **Busca**: keywords de novidade demonstrável (mecanismo/problema/
   público específicos, ex. "descascador elétrico automático",
   "luminária solar sensor movimento"), não categoria genérica batida
   ("air fryer", "smartwatch", "jogo de panelas").
2. **Critérios originais (inalterados)**: faixa de preço, desconto
   mínimo, nota, vendas, URL de afiliado, anti-lojinha/commodity,
   ticket baixo só gadget diferenciado, score original (desconto +
   comissão + vendas + avaliação + bônus impulso) com limiar.
3. **Camada de diferencial (nova, adicional)**: sinais fortes em pelo
   menos 2 categorias — efeito uau, resolve problema cotidiano,
   vantagem comercial verificável (dados da API), demonstração
   (funcionamento vende a ideia), especializado (público específico).
   Mecanismo batido (panelas, frigideira, chaleira, air fryer,
   smartwatch, fone, caixa de som, liquidificador, garrafa térmica,
   organizador, escova elétrica/de dente, cosmético genérico etc.)
   exige 3 categorias. Score ganha bônus por sinal de título e
   penalidade de batido fraco. Manual e validado por perfil grande
   são isentos desta camada (validação externa/manual substitui),
   nunca das travas de anti-repetição/categoria.
4. **Anti-repetição/categoria (inalterados)**: dedup item/título,
   fingerprint de mecanismo, tetos 1/dia e 3/7d por mecanismo,
   categoria ampla 3/dia e 20% das últimas 40, fila 2/mecanismo.
5. **Fila herdada** é relida pela rotina completa a cada ciclo
   (filtro atual), não removida só pela camada nova isolada.
6. **Postagem**: janela, teto diário, intervalo e pré-envio
   revalidando posted+fila, como antes.

Sem regra inventada de ticket/desconto: preço/desconto só entram nos
critérios originais e como um sinal comercial entre outros.
