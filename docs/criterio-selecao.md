# Critério de seleção — impulso / efeito uau (2026-12-14)

Pedido do Fábio: produtos de compra por impulso, achadinhos efeito uau,
diferenciados que induzem compra instantânea, em alta com comissão,
muitas vendas e poucos divulgadores.

## O que já existia
> ⚠️ **SUPERSEDIDO (auditoria 2026-12-23, §9.8):** esta seção é
> HISTÓRICO. O score antigo (desconto 35 + comissão 20 + vendas 30 +
> avaliação 15), os pisos antigos (nota ≥4,0, vendas ≥50, preço
> R$10–500), o dedup de 5 dias e o bônus `impulsePoints` NÃO são mais
> a regra vigente. Vigente: score separado desejo/prova/comercial
> (seção "Ajustes prioritários", 21/12) com as correções da auditoria
> de 23/12 no fim deste documento; pisos nota ≥4,6, vendas ≥100, preço
> R$15–500, dedup 7 dias. Preservar histórico ≠ manter contradição
> ativa: em conflito, vale a seção mais recente datada.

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
   categoria ampla 3/dia e 20% das últimas 40, fila 1/mecanismo.
5. **Fila herdada** é relida pela rotina completa a cada ciclo
   (filtro atual), não removida só pela camada nova isolada.
6. **Postagem**: janela, teto diário, intervalo e pré-envio
   revalidando posted+fila, como antes.

Sem regra inventada de ticket/desconto: preço/desconto só entram nos
critérios originais e como um sinal comercial entre outros.


## Ajustes prioritários agregados (Fábio, 2026-12-21)

Critérios originais preservados como pisos e sinais; a organização do
score mudou para não contar o mesmo sinal várias vezes:

1. **Score separado**: desejo/demonstração 35 (categorias independentes
   de diferencial + ticket de impulso), prova social 25 (vendas +
   avaliação + prova externa validada), comercial 25 (desconto
   verificável + comissão em reais), frescor/risco 15 (idade da
   descoberta), aprendizado próprio ±5. Desconto, vendas, comissão,
   taxa e adjetivo não são somados repetidamente; taxa de comissão não
   pontua junto com comissão em reais.
2. **Diferencial com evidência independente**: cada termo pertence a
   uma categoria. "Automático" não vira uau+demonstração; "magnético" e
   "ortopédico" não reclassificam travesseiro batido. Mecanismo batido
   exige 3 categorias + mecanismo funcional novo específico.
3. **Desconto verificável**: coerência preço/preço original e histórico
   próprio de preços. Sem histórico, desconto oficial é provisório no
   score e não conta como vantagem comercial; histórico nunca acima do
   preço atual derruba a alegação.
4. **Fila curta**: máximo 1 por mecanismo e 8 por categoria ampla.
   Taxonomia inclui travesseiro, suporte de celular em qualquer ordem,
   guarda-chuva, descascador, caneca, tesoura, drone e escova dental
   separada de escova de limpeza.
5. **TTL 48–72h**: item com mais de 72h sai da fila e volta para busca;
   entre 48–72h só posta após revalidar preço/desconto/disponibilidade
   na API. Item reencontrado na busca atualiza dados sem resetar TTL.
6. **Cota de descoberta 70/20/10**: 70% demonstrável/provado, 20%
   validado/outlier de referência, 10% ocasião/emoção/humor/presente,
   em janela rolante de postados recentes + fila. Keywords de ocasião
   rotacionam por calendário (mãe, namorados, pai, crianças/sem tela,
   professora, Natal, fé, pet, gamer, pescaria, aniversário).
7. **Validado em camadas**: outlier fiel = prioridade máxima, prova
   externa maior, isento de nota/vendas/desconto/diferencial, fura
   intervalo; recente fiel = prioridade média, isento de
   nota/vendas e do diferencial/uau (curadoria + reação substituem),
   desconto continua; adjacente = candidato
   comum, sem score artificial nem isenções. Limites: 2 caronas/dia e
   1 por tema amplo/dia, além de anti-repetição/tetos/janela/teto diário.
8. **Aprendizado próprio**: `mechanismResults` registra posts e, quando
   houver fonte real, cliques, entradas, vendas e comissão por
   mecanismo. Com 3+ posts, resultado calibra o score em ±5. Nada é
   estimado sem fonte.


## Referências: como entram na lógica (fluxo completo)

1. **Monitoramento diário ~09:10 SP** dos 12 perfis
   (@achadinhos_imperr, @samuraidosachadinhos, @elegancia_economica_,
   @topsdosachadoss, @achadinhos.imperdiveis, @achadinhoschef,
   @achadinhodeverdade, @achadinhos.excelentes, @shopirados,
   @achadinhos, @becodosachadinhos, @especialistautilitario), antes da
   rotina Instagram 09:30. Lê posts novos,
   plays/comentários/curtidas, formato/hook/CTA e mudança de funil.
   Nunca copia anúncio, texto, hook, capa ou criativo.
2. **Curadoria como sinal prévio (Fábio, 2026-12-21)**: os perfis
   grandes monitorados têm curadoria apurada — tamanho/curadoria abre a
   porta e é sinal prévio de que o produto foi escolhido por quem sabe
   o que funciona. Mas curadoria sozinha não decide camada nem entrada:
   **performance do post decide prioridade/camada e fidelidade decide a
   entrada**. Sem performance comprovada, nunca outlier: o teto da
   curadoria é recente fiel. Performance conhecida e fraca contradiz o
   prior e rebaixa para adjacente comum.
3. **Recência, velocidade e impulso (Fábio, 2026-12-21)**: tempo de
   postagem recente conta. Cada leitura registra timestamp do
   snapshot, publicação, plays/comentários e snapshot anterior.
   Janela de frescor: quente ≤24h, fresca ≤72h, velha >7 dias.
   Velocidade = plays/comentários por hora desde a publicação;
   impulso = velocidade entre snapshots ÷ velocidade anterior
   (>1 acelera, ≤0,5 esfria). Recente acelerando sobe de camada
   mesmo com total menor: ≤48h com ≥2.500 plays/h (ou ≥25
   comentários/h) e ≥10 mil plays = outlier; ≤72h com ≥500 plays/h
   (ou ≥5 comentários/h) e ≥3 mil plays = no mínimo recente fiel;
   impulso ≥2× com ≥1.000 plays/h em ≤72h = outlier. Outlier velho
   sem impulso perde prioridade: >7 dias com <500 plays/h e <5
   comentários/h cai para recente; >14 dias na mesma velocidade cai
   para adjacente comum. Curadoria sem performance só sustenta
   recente dentro da janela fresca. Vale igual para Shopee Vídeos
   (views/h). Dentro da mesma camada, a fila ordena por
   momentumScore (frescor + velocidade + comentários/h + impulso).
4. **Classificação da evidência**: outlier = plays ≥100 mil ou ≥3× a
   mediana do perfil com ≥300 comentários; recente fiel = post novo com
   plays ≥10 mil, ≥100 comentários, ≥1,5× a mediana ou — vindo de
   perfil curado — reação acima da média do perfil (plays > mediana).
   Produto comum, sem efeito uau, curado + reação acima da média pode
   ser recente fiel: curadoria + reação substituem o uau/diferencial.
   Evidência fraca rebaixa a camada no robô (`classifyValidatedTier`).
5. **Busca profunda no mesmo dia** (nunca pendente, nunca busca rasa):
   muitas keywords PT/EN, sinônimos, mecanismo, categoria, uso/ocasião,
   Shopee web além da API. Descarte só com evidência registrada.
6. **Portão de fidelidade**: forma + mecanismo + imagem/descrição do
   anúncio conferidos contra o produto da referência. Sem os três, o
   robô rebaixa para **adjacente comum**: sem score artificial, sem
   isenção de nota/vendas/desconto/diferencial, sem furar fila/intervalo.
   Termo de título precisa ser frase distintiva; palavra solta não valida.
7. **Camadas e prioridade**: outlier fiel fura fila e intervalo, prova
   externa maior no score, isento de nota/vendas/desconto/diferencial;
   recente fiel fura fila, isento de nota/vendas e do
   diferencial/uau (curadoria + reação substituem); desconto continua. Nenhuma camada fura anti-repetição, teto de
   mecanismo/categoria, janela ou teto diário.
8. **Cota e limites**: validado ocupa a cota de descoberta de **20%**
   (70% demonstrável/provado, 20% referência, 10% ocasião/emoção),
   máximo **2 caronas/dia** e **1 por tema amplo/dia**. Adjacente entra
   na cota comum e compete pelo score separado.
9. **Fila → post**: 1 por mecanismo, TTL 48–72h, pré-envio revalida
   preço/desconto/repetição contra postados+fila. Fonte da referência
   (perfil, URL do post, plays/comentários, fidelidade) fica gravada na
   oferta e no registro do post.
10. **Post → resultado → aprendizado**: `mechanismResults` agrega posts
   e, com fonte real via `/resultado mecanismo cliques= entradas=
   vendas= comissao=`, cliques/entradas/vendas/comissão por mecanismo;
   com 3+ posts calibra o score em ±5 e aparece em /status e painel.
11. **Keywords de ocasião derivadas dos outliers**: presente/amigo
   secreto engraçado (gatinho 958 mil), presente jogador/esporte
   interativo (projetor vôlei 863 mil), caneca que muda de cor
   (204 mil), kit gel sem tela (218 mil), presente pet (73 mil),
   luminária/fé, presente professora, tesoura de ceia (120 mil),
   além do calendário mãe/namorados/pai/Natal/aniversário.


## Shopee Vídeos — fonte de descoberta e validação

Shopee Vídeos entra como fonte de referência dentro da cota validada de
20%, não como cota extra. Limitação real: a Shopee Affiliate Open API
(productOfferV2) **não expõe** vídeos, views, comentários de vídeo,
vendas do vídeo nem número de divulgadores. Nada disso é inventado ou
estimado pelo robô; só entra o que for visível/verificável na coleta.

Coleta viável:
- **Diária, junto do monitoramento 09:10**: varredura curta de
  tendências/busca do Shopee Vídeos nos temas do dia (ocasião,
  demonstração, pet, casa, presente), registrando só candidatos com
  produto demonstrado em uso e evidência visível.
- **Semanal, leitura profunda**: categorias e keywords derivadas dos
  outliers, repetição de mecanismo, criadores recorrentes e produtos
  com muitas vendas/comentários visíveis. Serve para atualizar keywords
  de ocasião/demonstração e taxonomia.
- Cada candidato registra: URL/criador quando visível, views,
  comentários e vendas **somente quando visíveis**, número de
  divulgadores **somente se verificável** na busca do produto, e se o
  produto foi demonstrado funcionando.

Classificação no robô (`source:"shopee-videos"` no `validated_payload_json`):
- Demonstração em uso é obrigatória; sem demonstração, adjacente comum.
- Outlier: views ≥100 mil, comentários ≥500, vendas visíveis ≥1.000 ou velocidade/impulso da régua de recência (≤48h com ≥2.500 views/h etc.).
- Recente: views ≥10 mil, comentários ≥100, vendas visíveis ≥100 ou ≤72h com ≥500 views/h. Vídeo velho sem impulso rebaixa igual a perfil.
- Poucos divulgadores verificáveis (≤5) dão bônus pequeno de prova;
  desconhecido vale zero, nunca chute.
- Mesmo portão de fidelidade forma + mecanismo + imagem/descrição,
  busca profunda, anti-repetição/tetos e limites: máximo 1 carona
  Shopee Vídeos/dia, dentro de 2 validadas/dia, 1 por tema/dia e cota 20%.
- Anti-cópia: aproveitar mecanismo, dor e ocasião; nunca copiar vídeo,
  roteiro, hook, capa, legenda ou criador. Reel Zappa é review próprio
  de uso real.

## Correção fila fraca + ventilador repetido (Fábio, 2026-12-21)

Fábio questionou envelope natalino (66), papa-bolinhas (64) e comedouro
(62): passavam porque frescor dava 15 pontos só pela descoberta e a
busca de ocasião era genérica. Correção sem apagar critérios originais:
portão de qualidade sem frescor (desejo>=28 e núcleo>=45; ou desejo>=20
com núcleo desejo/prova/comercial>=56; ou uau demonstrável com desejo>=20
e núcleo>=53; manual/carona fiel isentos). Isso também barra outro
bebedouro/comedouro comum com desejo 23 e núcleo 54,9, sem uau/mecanismo
novo, sem barrar produto caro diferenciado com uau demonstrável.
Comedouro/bebedouro pet entrou na lista de mecanismo batido: título
recheado ("3 em 1" + "automático" + "pet") inflava desejo para 31 e
score para 81 sem novidade; só passa com mecanismo novo específico +
3 categorias, ou carona fiel/manual. Keywords de bebedouro saíram do
rodízio core e foram trocadas por mecanismos de demonstração do
Shopee Vídeos (espuma limpa-estofado, capa de colchão impermeável);
ocasião só com produto/mecanismo específico, keywords de referência/
demonstração na frente, 24 tentativas de keyword e variantes API por
página. `priceMax` deixou de virar `originalPrice`: é faixa de variantes,
não preço de lista; desconto oficial sem histórico é provisório.

Ventilador portátil repetido em 21/12 foi apagado do Telegram
(message_id 184), removido de state/vitrine/pacotes e bloqueado por item.
Causa: taxonomia separava ventilador de climatizador/mini ar e títulos
com umidificador/LED caíam em umidificador/iluminação. Agora
ventilador/climatizador/ar condicionado/mini ar colapsam em
`ventilador-climatizador-portatil` antes de umidificador/luminária;
os 4 posts de 15–18/12 já estouravam o cooldown de 3 em 7 dias.

## Gargalo de suprimento — descoberta expandida (21/12/2026)

Auditoria dos ciclos com fila vazia: keywords longas/específicas e
variantes por comissão/relevância traziam sobretudo nota, vendas ou
desconto abaixo dos pisos originais; página 2 mudava a variante em vez
de paginar a mesma busca; 3 erros transitórios intermitentes encerravam
o abastecimento. Correção só na descoberta, sem baixar qualidade:

- Feeds amplos `productOfferV2` com keyword vazia: top
  performance/vendidos, recomendados/vendidos, top
  performance/relevância, recomendados/relevância e maior
  comissão/comissão. Não é Shopee Vídeos e não inventa
  views/divulgadores; mesmos pisos/diferencial/anti-repetição para
  todo candidato. Auditoria do run 50874706871 (1.814 avaliadas, 4
  enfileiradas, todas dos feeds; keywords 0 por piso de
  desconto/vendas/nota): cada feed entra uma vez por ciclo, cedo
  (1 a cada 5 tentativas), paginando até 6 páginas; keyword no
  máximo 2 páginas e amostrada por stride primo sobre a lista
  inteira (rodízio sequencial cobria só uma fatia vizinha). Feed
  maior-comissão/vendidos saiu: 0 nós com keyword vazia.
- Keywords curtas de mecanismos demonstráveis/ocasião/referência
  (descascador de abacaxi espiral, espremedor de alho tambor, cortina
  de pia antimofo, porta-ovos em andares, raquete mosquito dobrável,
  varal de chão dobrável, capa celular impermeável, barraca praia
  automática, escova vapor pet, pipoqueira a ar, acendedor de
  churrasqueira, saca-rolhas elétrico, peneira de tapioca etc.),
  além de cozinha/casa/beleza/pet/infantil/auto/viagem.
- Variantes priorizam vendidos; páginas paginam a mesma variante.
  Sucesso zera a sequência de erros transitórios; só 6 consecutivos
  interrompem. Meta de fila postável 10, até 36 tentativas/ciclo.
- Taxonomia/sinais reconhecem os mecanismos novos e o título manda
  na classificação: keyword/feed adjacente não rotula outro produto
  nem dispara cooldown errado. Anti-repetição continua dura.
- Ritmo: teto continua 20/dia e intervalo da janela; fila forte é
  meta operacional, nunca promessa pública de quota.

- Persistência do estado: checkout parte do `main` mais novo e, se o
  push perder a corrida, `scripts/merge-state.mjs` une postado/fila
  dos dois lados — rebase puro já perdeu dedup de post real
  (run 50874706871, churrasqueira msg 187 registrada manualmente).

## Radar Shopee fase 1 — evidência e fontes (2026-12-21)
Agregado aos critérios originais, sem apagar pisos/diferencial/fidelidade/anti-repetição. Cadastro dos 12 perfis em `src/radar.ts` com papel (descobridora/especialista/demonstradora/amplificadora/distribuidora/observadora), categorias, atividade, seguidores/posts e priors transparentes. Score da fonte: antecedência 25, desempenho relativo 20, intenção nos comentários 15, originalidade 15, diversidade/qualidade 10, consistência 10, comunidades 5; prior é confiança baixa-média até observação acumulada substituir.
Comentários são classificados por intenção (pedido de link, intenção/relato de compra, interesse, curiosidade, dúvida funcionamento/qualidade, reclamação, experiência). Intenção forte em perfil curado pode sustentar recente fiel; nunca substitui fidelidade forma+mecanismo+imagem/descrição.
Observações registram productKey, fonte/rede, publicação, snapshot, plays/comentários, amostras e snapshot anterior. Análise calcula primeira ocorrência observada, fontes independentes (replicação da mesma rede conta uma), span, velocidade, impulso e saturação baixa/média/alta. Saturação alta sem velocidade rebaixa outlier para recente por espaço competitivo. Dispatch agrupa Radar fases 1–3 em `validated_payload_json` (GitHub limita `workflow_dispatch` a 25 inputs; pilot.yml tem 6): chaves `commentSamples` (array), `productKey` e `observations` (array/objeto); observações persistem em `state.radarObservations` e sobrevivem ao merge de estado. Envs individuais antigas seguem aceitas internamente.

## Radar Shopee fase 2 — identificação e anúncio superior (2026-12-21)
Agregado aos critérios originais e à fase 1, sem apagar pisos/diferencial/anti-repetição. `src/identification.ts` classifica correspondência em **categoria, provável, forte ou confirmado** por forma, mecanismo, imagem/descrição e características distintivas. Confirmado exige forma+mecanismo+imagem/descrição e 2+ distintivos; forte exige forma+mecanismo com imagem/descrição ou distintivo. Divergência explícita de forma/mecanismo/imagem ou característica conflitante limita a categoria. **Sem forte/confirmado, adjacente comum: não herda prioridade, isenção ou score de carona**, mesmo com outlier/curadoria/intenção. Casos travados em teste: broche anime, fantasma decorativo sem mecanismo provado e camiseta de gato não são o gatinho estátua que aperta a cabeça e levanta os dedos.

Entre anúncios fiéis do mesmo produto, o robô compara **anúncio superior** com score 0–100: preço final 30, avaliação 15, vendas 15, comissão em R$ 15, vendedor 5, frete/prazo 10 e estoque/variantes/apresentação 5. Preço final soma frete só quando `shippingFee` é dado real; comissão usa R$ por venda sem somar taxa de novo. API atual expõe preço/faixa de variantes, desconto, vendas, nota, comissão/taxas, shopId/shopName/shopType e período; frete, prazo, estoque, variantes contadas, nota do vendedor e apresentação só pontuam quando coleta/API devolver campo real. Ausência entra em `missingFields`, reduz completude e nunca vira frete grátis/estoque/prazo inventado. No mesmo `validated_payload_json`, referência vai em `reference{title,category,form,mechanism,imageDescription}`, distintivos em `distinctiveFeatures` (array) e evidência por item em `candidateEvidence` (checks, observedFeatures, conflictingFeatures, descrição). Identificação e comparação persistem na oferta/post.

## Radar Shopee fase 3 — motor de oportunidade (2026-12-21)
Agregado aos critérios originais e às fases 1–2, sem apagar pisos, diferencial, fidelidade, cota 70/20/10, anti-repetição, tetos/cooldown ou TTL. `src/opportunity.ts` avalia cada oferta enriquecida em quatro dimensões independentes: **demanda e interesse 30** (desejo/prova do score separado, velocidade e intenção de compra externas quando reais), **descoberta e oportunidade competitiva 25** (saturação/disseminação da fase 1, score/papel da fonte, momentum/recência, identificação/anúncio e novidade de lane; sem disseminação medida, só espaço interno do mecanismo como sinal parcial), **rentabilidade e qualidade comercial 25** (componente comercial existente + anúncio superior da fase 2; desconto verificado por histórico vale mais que oficial provisório) e **adequação editorial/distribuição 20** (categorias do diferencial com evidência independente, mecanismo novo, imagem e ocasião; batido sem mecanismo novo e commodity penalizam).

Classificação **A** prioridade máxima (≥78), **B** boa (≥62), **C** monitorar (≥48), **D** não priorizar (≥35) e **E** eliminada (<35 ou commodity), sempre com justificativa por dimensão, evidências presentes/ausentes e confiança alta/média/baixa/evidência insuficiente. Tetos por evidência: sem evidência externa/comercial adicional não vira A; evidência insuficiente no máximo C; batido sem mecanismo novo e desejo fraco no máximo D; adjacente no máximo C. E é rejeitada no ciclo (manual sem preço nunca posta, mas não é eliminado por esta camada); D fica atrás na fila, sem encher por ela. Fila ordena validado fiel primeiro (regra existente), depois classe/total de oportunidade e só então score bruto.

Tipos: **antecipada** (fonte descobridora, ≤24–72h, poucas fontes independentes, sem saturação alta), **aceleração** (impulso ≥1,5× com ≥500 plays/h ou ≥2.500 plays/h), **carona competitiva** (outlier/recente fiel), **oferta superior** (anúncio fiel rank 1 entre comparados, score ≥55) e **madura** (velha, saturada, muitas fontes ou core provado no marketplace). Todas as tags aplicáveis ficam em `types`; `type` é o primário.

Aprovações separadas, podendo divergir: **comercial**, **editorial** e **distribuição Telegram/Reel**, cada uma aprovado/monitorar/rejeitado com score e motivos. Reel só aprova com demonstração/uau filmável e editorial forte; produto bom para Telegram pode ser rejeitado para Reel e vice-versa. Aprovação é decisão registrada e ordenação/prioridade; elegibilidade continua nos pisos/cotas/anti-repetição existentes, sem nova trava que pare o canal.

Exploração inicial **75% confirmar/aprofundar e 25% explorar**, por cima da cota 70/20/10: confirmar = core provado no marketplace, carona fiel ou anúncio superior; explorar = ocasião/emoção, adjacente comum, Shopee Vídeos sem carona fiel ou descoberta antecipada de fonte descobridora. A trava de janela rolante só segura exploração fraca C/D acima de 25% (+1 slot de tolerância), nunca A/B nem carona fiel, e abre com fila postável curta (<3) para não estrangular suprimento. Oportunidade persiste na oferta e no post; dashboard mostra classe/total/tipo e o log de enfileiramento registra classe/tipo/modo.

Aplicação à fila real de 21/12 (snapshot em `workspace/ofertas/referencias/radar-fase3-fila-atual-2026-12-21.json`): 13 itens, todos **C/madura/confirmar** (53,7–60,4), nenhum A/B — fila abastecida pelos pisos, mas sem evidência externa de demanda, disseminação, intenção ou anúncio comparado para sustentar classe maior. Mini chapinha lidera a fila por oportunidade (60,4) e é a única com Reel aprovado; cama pet tem comercial aprovado e Reel rejeitado. O motor não infla: A/B exige referência, intenção, identificação/anúncio ou resultado próprio.

## Radar Shopee fase 4 — resultado real (2026-12-21)
Agregado aos critérios originais e às fases 1–3. Fonte oficial apenas:
`conversionReport` da Affiliate Open API (pedidos, status
UNPAID/PENDING/COMPLETED/CANCELLED, comissão estimada, utmContent/Sub IDs,
item/loja/atribuição), `validatedReport` por `validationId` (comissão final
e reembolso) e CSV oficial do Portal do Afiliado de vendas/cliques. A API
**não expõe feed de cliques**; clique só entra pelo Relatório de Cliques
exportado. Sem credencial/arquivo, importador falha limpo e nada é estimado.

Importação idempotente em `src/results.ts` + `src/import-results.ts`:
`node dist/import-results.js --api --days 90`,
`--validated <validationId>` ou `--csv <arquivo> [--type sales|clicks]`.
Workflow `import-results-shopee` roda diariamente 08:40 SP com GitHub
Secrets e persiste estado com merge; CSV é importação local/manual quando
exportado do portal. IDs de conversão/pedido/clique são gravados só como
hash SHA-256; reimportar atualiza status sem duplicar agregado.

Cadeia fonte → produto → anúncio → canal → resultado: posts novos geram
short link com Sub IDs da cadeia vigente (até 2026-12-31,
`zappa|telegram|mecanismo|fonte`; desde a migração de 2026-12-31,
`fabio|telegram|produto|cliquepremiado` — ver a seção da migração no
fim deste documento).
Atribuição: **direct-item** quando itemId casa com post anterior dentro da
janela de 7 dias; **subid-chain** quando Sub ID explícito prova
canal/mecanismo/fonte (compra indireta credita fonte/canal, mecanismo é do
item realmente comprado); **aggregate-only** sem item/Sub ID utilizável,
entra no total e não calibra mecanismo/fonte/categoria. Nada de atribuição
individual inventada a partir de agregado.

Agregados recalculados por mecanismo, categoria ampla, fonte, canal,
produto e anúncio/loja: posts, cliques, pedidos por status, cancelamentos,
quantidade, comissão estimada/aprovada, reembolso, conversão e taxa de
cancelamento. Recalibração com amostra mínima e shrinkage, teto ±5:
mecanismo/fonte exigem 3+ posts e 30+ cliques ou 3+ pedidos;
categoria/canal exigem 5+ posts e 50+ cliques ou 5+ pedidos. Sem amostra,
calibração zero. Score usa calibração do mecanismo e margem de
categoria/fonte; motor de oportunidade só cita resultado próprio como
evidência com amostra mínima. Pisos, diferencial, fidelidade,
anti-repetição e tetos continuam duros.

## Radar Shopee fase 5 — expansão controlada de fontes (2026-12-21)
Agregado aos critérios originais e às fases 1–4, sem apagar pisos, diferencial, fidelidade, anti-cópia, saturação, anti-repetição, tetos/cooldown, cota 70/20/10 ou exploração 75/25. `src/expansion.ts` cadastra 12 fontes **candidatas** com papel, categorias, necessidades, cadência, acesso, limitações, priors transparentes e confiança baixa: 4 TikTok demonstradoras/descobridoras, Shopee Vídeos feed BR, 4 Telegram públicos de disseminação/preço e 3 tendências por necessidade (Google Trends BR, Pinterest Predicts e TikTok Creative Center BR). Score usa os pesos da fase 1 (antecedência 25, desempenho relativo 20, intenção 15, originalidade 15, diversidade/qualidade 10, consistência 10, comunidades 5), com teto por status: candidate 69, probation 79, trusted 100, paused 0. Prior não é fato nem resultado.

Promoção só por prova acumulada: candidate → probation exige 3+ observações, 2+ candidatos fiéis, fidelidade ≥50%, intenção de compra ≥25% ou sinal forte, intenção negativa ≤15% e saturação alta em no máximo metade. Trusted exige ainda 8+ observações, 5+ fiéis, 2+ sinais fortes, intenção ≥30% e **resultado próprio com amostra mínima da fase 4** (3+ posts e 30+ cliques ou 3+ pedidos); sem resultado próprio, teto é probation. Falhas repetidas de fidelidade ou intenção negativa alta pausam a fonte. Desempenho persiste em `state.expansionSourcePerformance` e sobrevive ao merge.

Tetos de evidência: Google/Pinterest/TikTok Creative Center, tendência, busca ou formato **sempre adjacente comum**; Telegram público, disseminação ou preço **sempre adjacente comum**; TikTok/Shopee Vídeos sem demonstração em uso ou sem identificação forte/confirmada também adjacente. Fonte candidate demonstrada e fiel tem teto **recente fiel**, mesmo com performance forte; probation/trusted demonstrada, fiel e com performance/intenção reais pode outlier. Saturação alta sem velocidade e intenção negativa alta rebaixam. Fonte expansion nunca é perfil curado do Instagram e candidate nunca vira classe A de oportunidade; candidate/probation entra como exploração.

Cota pequena de exploração: máximo **1 candidato/dia por plataforma nova** e **2/dia no total** das plataformas novas, contando postados de hoje + fila viva e valendo também para adjacente/tendência. Shopee Vídeos mantém máximo 1/dia dentro da cota validada. Nenhuma cota fura anti-repetição, mecanismo/categoria, janela ou teto diário.

Tendências são agrupadas por necessidade, não só por nome de produto: limpeza sem esforço, cozinha compacta, casa pequena organizada, presente de última hora, pet/cuidado/emoção, autocuidado prático, decoração afetiva, volta às aulas, viagem compacta e preço/cupom. Necessidade sugere keywords para busca Shopee fiel; não valida produto, preço, comissão ou conversão.

Dispatch continua agrupado em `validated_payload_json`, sem aumentar inputs do workflow: `source` aceita `tiktok`, `shopee-videos`, `telegram-public`, `google-trends`, `pinterest` e `tiktok-creative-center`; campos novos `sourceId`, `sourceStatus`, `need`/`trendNeed` e `evidenceKind`. Status persistido no estado vence payload quando houver observação registrada; status `trusted` solto no payload não substitui promoção provada no cadastro/desempenho.

Coleta inicial real de 2026-12-21 está em `workspace/ofertas/referencias/radar-fase5-coleta-inicial-2026-12-21.json` (17 fontes/sínteses, com rótulo oficial/terceiro/inferência e URLs). Limites explícitos: TikTok/Shopee Vídeos públicos são audiência social, não vendas; Shopee Vídeos pode ter views vitalícias e a API de afiliados não expõe feed/views datadas/vendas do vídeo/divulgadores; Telegram público mede disseminação, não descoberta nem intenção comparável; Google/Pinterest/Creative Center medem busca/formato, não venda brasileira. Creative Center e ranking oficial Shopee Vídeos não foram acessados diretamente na coleta inicial — espelhos/terceiros ficam rotulados como terceiro. Snapshot datado repetido mede velocidade; acumulado sozinho não promove fonte.


## Trava classe C na lane comum (Fábio, 22/12/2026)
Auditoria da fila: 22/22 classe C na lane comum, commodity passando no número e reprovando no desejo. Regra agregada sem apagar pisos: **classe C/D/E não entra nem permanece na lane comum (core); só classe B ou acima**. Validado/carona fiel e manual seguem regras próprias. Fila limpa em 22/12 mantendo só lavadora de alta pressão sem fio, lixeira com sensor e bolsa de viagem (exceção única aprovada, apesar de classe C). Sem item forte, robô posta menos e reporta o gargalo — nunca enche fila baixando o piso.

## Auditoria 2026-12-23 — P0+P1+P2 implementados (Fábio: "pegar carona mesmo, sem bloqueios enrijecidos")

Nota da auditoria: 4,5/10 (bom software, má inteligência de escolha).
Correções implementadas no código e testadas (tests/audit-2026-12-23):

**P0 — carona de verdade**
- **Inbox automático:** a rotina de monitoramento grava candidatos em
  `data/validated-inbox.json` (formato em `src/inbox.ts` /
  `data/validated-inbox.example.json`) e o próprio ciclo consome até
  2 entradas/ciclo, com a mesma classificação/filtros/dedup do
  dispatch. Acabou o payload manual de ~35 campos por produto.
  Shopee Vídeos/TikTok entram pelo MESMO inbox (source correspondente).
- **Fidelidade gradual — zona provável-bom:** identificação provável
  ≥50 + característica distintiva conferida + performance outlier (ou
  recente com intenção ≥35%) = camada `provavel`: carona com pisos
  reduzidos (como outlier), teto próprio de 1/dia. Abaixo disso,
  adjacente comum. (Caso boneca enfermeira, provável/63.)
- **Cotas:** validadas até **4/dia**; **fim do teto 1/tema/dia**
  (mecanismo repetido continua proibido; tema, não). Cota 70/20/10
  segue como teto de excesso + mix de fontes logado todo ciclo;
  carona 0 no dia é registrado no log, nunca silencioso.
- **`outros`/família nos tetos:** mecanismo sem regra na taxonomia é
  `outros` (fim do fallback slug-do-título) com teto **2/dia** e
  **2 na fila**; família por similaridade de título: máx 3 em 30 dias.
  Família cabelo/barba colapsa num mecanismo só (os dois Kemei).
- **Aprovação de Telegram trava:** se o motor de oportunidade reprova
  a distribuição no Telegram, o produto NÃO posta (manual é exceção).

**P1 — um score só, aprendizado e governança**
- **Frescor fora do score:** freshnessRisk é só desempate/reporting;
  total = desejo+prova+comercial+aprendizado−penalidades, reescalado
  85→100 (piso 60 intacto). A ponte usa o MESMO score do Telegram
  (`impulsePoints` aposentado das decisões).
- **Validado sem camada não ganha isenção** automática de "recente".
- **Classe C/D/E fora da lane comum também na limpeza de fila**
  (trava de 22/12 aplicada no ciclo inteiro; exceções grandfathered
  de 22/12 registradas no código).
- **Sub ID em todo post:** cadeia vigente no link curto (até 2026-12-31
  era `zappa|telegram|<mecanismo>|<fonte>`; desde a migração de
  2026-12-31, `fabio|telegram|<produto>|cliquepremiado` — ver a seção
  da migração no fim deste documento). A fase 4 lê as duas cadeias;
  aprendizado calibra com dado real futuro — sem dado, sem
  calibração inventada.

**P2 — suprimento e desejo real**
- **Feed genérico ≤30% dos posts do dia** (teto aplicado na seleção;
  mix de fontes logado por ciclo). Feed é preenchedor residual.
- **Desejo com sinal externo:** sem vendas ≥1.000, comissão ≥R$3,
  validação ou divulgadores, desejo fica limitado a 20 — título
  sozinho não sustenta desejo alto.
- **Commodity por mecanismo:** bloqueio vale pelo mecanismo
  normalizado (moedor de café, depilador, irrigador oral,
  cabelo/barba, máquina de cortar cabelo/barbear, massageador
  facial) e por termo com fronteira/plural — "Rodos Mop" não fura
  mais por um caractere. Keywords contraditórias removidas de
  `data/keywords.json` e variantes duplicadas deduplicadas.

**Pisos originais intactos:** preço R$15–500, desconto ≥20% (lane
comum; supersedido para ≥10% em 2026-12-24 13:31 — ver última seção), nota ≥4,6, vendas ≥100, score ≥60, link de afiliado,
anti-repetição de item/título/mecanismo, itens banidos, janela
07–22h, teto 20/dia, trava pré-envio, alerta de pausa.

## ShôRadar — concorrência/saturação + tempo no ar Meta (Fábio, 2026-12-23)

Agregado a TODOS os critérios acima, sem apagar nem substituir
nenhum portão (pisos, diferencial, fidelidade, anti-repetição,
tetos/cooldown, TTL, classe B na lane comum seguem decidindo
elegibilidade). Implementado em `src/shoradar.ts`, integrado ao
motor de oportunidade (`src/opportunity.ts`), aos campos da oferta/
post (`competition`, `metaAdSignal`), ao payload validado
(`competition`/`metaAd` dentro de `validated_payload_json`, sem
aumentar os inputs do workflow) e ao inbox automático
(`competition`/`metaAd` por entrada). Testes em
`tests/shoradar.test.mjs`.

**1) Dimensão concorrência/saturação por produto/mecanismo.**
Mecanismo inspirado no ShoRadar (ferramenta comercial registrada na
coleta da fase 5): medir a OFERTA de divulgação do produto, não só a
demanda. Fontes, cada uma registrada como MEDIDA ou NÃO MEDIDA:
- Shopee Vídeos: nº de vídeos do produto/mecanismo, views
  total/maior e nº de divulgadores/criadores — só quando visíveis/
  verificáveis na coleta (a API de afiliados não expõe; ShoRadar é
  terceiro comercial, sinal de oferta, nunca prova de demanda).
- Referências monitoradas: nº de vídeos/posts do mesmo
  produto/mecanismo nos 12 perfis, plays somados e janela de
  disseminação (≥3 perfis em ≤24h soma saturação).
`supplyScore` 0–100 → saturação: <22 livre, 22–44 moderado,
45–69 saturado, ≥70 hipersaturado. Tração = plays ÷ vídeos medidos
(≥100 mil/vídeo forte, ≥25 mil média).
Efeitos no motor de oportunidade (dimensão descoberta, teto 25):
- Medido substitui o componente de saturação da fase 1: livre = 7,
  moderado = 5, saturado = 2, hipersaturado = 0,5; tração forte com
  pouca oferta (livre) soma +2 de bônus de espaço.
- **Saturado perde classe**: saturado −1 degrau, hipersaturado −2
  (piso D; saturação sozinha não elimina) e vira tipo "madura".
- **Tração forte com pouca oferta sobe**: livre + tração forte =
  +1 degrau de classe, aplicado ANTES dos tetos de evidência
  (teto continua vencendo: adjacente segue no máx. C, candidate
  segue no máx. B, sem evidência externa não vira A só por isso).
- **Não medido = neutro de verdade**: sem medição, total e classe
  são idênticos aos de antes (teste travado) e a ausência entra em
  `missingEvidence` como "concorrência/saturação ShôRadar (não
  medido)". Número ausente nunca é estimado nem lido como zero.

**2) Tempo no ar de anúncio Meta (Biblioteca de Anúncios).**
Sinal quantificado de validação paga: quem mantém anúncio do mesmo
produto/mecanismo há semanas está vendendo. Medição por candidato:
dias no ar do anúncio ativo mais longevo, nº de anúncios ativos e
nº de anunciantes. Faixas: ≥30d forte (+3 demanda), 14–29d moderado
(+2), 7–13d fraco (+1), 1–6d incipiente (+0,5); ≥3 anunciantes com
anúncio longevo (≥14d) completa +4. Pontos entram na demanda do
motor (teto 30). ≥14d (ou ≥3 anunciantes com ≥7d) conta como
evidência de confiança. Medido sem anúncio ativo = ausente, neutro
(não penaliza). Não medido = neutro + `missingEvidence`.
**Nunca substitui portão**: não isenta piso/desconto/diferencial,
não cria carona, não fura fidelidade/anti-repetição/teto — é sinal
agregado ao critério atual, como Fábio pediu.

**Coleta (rotina de monitoramento 09:10)**: por candidato, gravar
no log e no inbox/payload os dois blocos de medição com
`collectedAt`; quando uma fonte não puder ser medida, gravar
explicitamente "não medido" (ausência registrada, nunca chute).

**Primeira avaliação (23/12, medições reais das referências;
Shopee Vídeos e Meta Ads NÃO medidos nesta coleta — API não expõe
Shopee Vídeos e o fetch da Biblioteca de Anúncios retornou 403,
registrado sem forçar outra rota)**: arquivo completo em
`workspace/ofertas/referencias/shoradar-avaliacao-2026-12-23.json`.
- Tapete gelado pet: oferta 9/100 livre, tração forte (258.573
  plays/vídeo) → oportunidade 59,3/C → 63,3/B (+1 classe). Postado.
- Boneca enfermeira: oferta 18/100 livre, tração forte (363.917/
  vídeo), delta +1 — mas SEM anúncio fiel: portão de fidelidade
  continua barrando. ShôRadar não fura portão.
- Pato interativo pet: oferta 28/100 moderado (3 perfis em ≤24h),
  delta 0 — anti-repetição segue bloqueando nesta janela.
- Caneca coador, scooter aquática e tênis Homem-Aranha: oferta
  6–11/100 livre, tração fraca, +2,0 de total pela descoberta
  medida (componente de saturação 7 vs 5 do fallback neutro).

## Público amplo de volta — filtro masculino 25–54 do destrave REMOVIDO da descoberta/seleção (Fábio, 2026-12-24)

Ordem expressa do Fábio em 2026-12-24 09:50, durante a varredura ampliada rodada 2: **"Desconsidere ofertas só para aquele público masculino que foi definido, volte ao que era antes."**

- O viés de público do destrave de perfil de 2026-12-23 (homem brasileiro 25–54 como público primário; mix 70% homem 25–54 / 20% outlier universal / 10% feminino forte) **não se aplica mais à descoberta nem à seleção de produtos** do robô. A descoberta volta ao **público amplo de antes do destrave**: beleza/cuidado feminino, moda, bebê/criança, casa, pet, presentes e demais nichos entram na busca e na fila **sem despriorização por público**.
- O que muda na prática: keywords de nicho feminino/família/geral voltam ao rodízio e às varreduras com o mesmo peso dos demais; nenhum candidato é rebaixado, descartado ou despriorizado por ser "de mulher", "de criança" ou fora do perfil 25–54 masculino.
- O que **não** muda: pisos originais intactos (preço R$15–500, desconto ≥20% — supersedido para ≥10% em 2026-12-24 13:31, ver última seção —, nota ≥4,6, vendas ≥100, score ≥60), diferencial, anti-lojinha/commodity, fidelidade, anti-repetição, tetos/cooldown por mecanismo/categoria, trava classe B+ na lane comum, ShôRadar e demais portões das seções anteriores. A mudança é só de PÚBLICO-ALVO da descoberta/seleção, não de qualidade.
- O destrave de perfil (grade, posicionamento editorial do Instagram) é frente separada e não é alterado por esta seção; esta regra vale para o que o robô DESCOBRE e SELECIONA.
- Critérios originais nunca são apagados: esta seção agrega a remoção do filtro de público, preservado o histórico acima.

## Nichos profundos — julgamento de vendas simplificado + exceção de desconto por prova forte (Fábio, 2026-12-24)

Ordem expressa do Fábio em 2026-12-24 13:24, após as varreduras rodadas 1–2 (6.217 ofertas, 1 aprovado): **"Simplifique isso. Aprofunde mais em brinquedos, bebês, pet, casa e acessórios, materiais de construção, itens automotivos, casa e jardim — nesses nichos tem muitas coisas surpreendentes. Se tiver mais de 500 vendas (julgue o mínimo adequado) não pode valer [descartar por margem pequena]."**

Vale SOMENTE nestes nichos (identificados pela keyword de origem da oferta): **brinquedos, bebês/criança, pet, casa e acessórios, materiais de construção/ferramentas, automotivo, casa e jardim** — e vizinhos diretos (cozinha, organização, limpeza doméstica, decoração, iluminação, cama/banho, churrasco).

- **Mínimo de vendas = 300 nesses nichos** (nos demais nichos segue o piso original de 100). Julgamento do mínimo adequado: 300 filtra listagem fria sem estrangular nicho de ticket menor, onde 500 seria alto demais como piso geral.
- **500+ vendas com nota ≥4,6 é PROVA FORTE**: produto com essa prova não pode ser descartado por margem pequena de desconto.
- **Exceção registrada**: se o ÚNICO corte do item for o desconto entre **15% e 19%** (piso geral 20%) e ele tiver **500+ vendas e nota ≥4,6**, ele **PASSA para a fila** com a exceção registrada no item (`deepNicheException`, visível no log de enfileiramento e no estado). Qualquer outro corte (preço fora de R$15–500, nota <4,6, vendas <300, sem diferencial, commodity, score, classe, anti-repetição/tetos) continua cortando normalmente — a exceção afrouxa UM piso só, e só com prova forte.
- Fora desses nichos, nada muda: pisos originais (preço R$15–500, desconto ≥20% — supersedido para ≥10% em toda a seleção em 2026-12-24 13:31, ver próxima seção —, nota ≥4,6, vendas ≥100, score ≥60) intactos.
- Implementação: `src/run.ts` (`isDeepNicheKeyword`, `effectiveMinSold`, `deepNicheExceptionNote` em `filterReason`), testes em `tests/deep-niche.test.mjs`. Critérios originais agregados, nunca apagados — esta seção é a exceção expressa do Fábio para os nichos profundos.

## Desconto mínimo 10% em TODA a seleção (Fábio, 2026-12-24 13:31) — supersede o piso de 20%

Ordem expressa do Fábio em 2026-12-24 13:31, durante a varredura rodada 3: **a régua de desconto desceu — desconto mínimo agora é 10% (não mais 20%) em toda a seleção.**

- **Novo piso geral: desconto ≥10%** para todos os nichos e lanes (comum e varreduras), substituindo o piso de 20% vigente desde a auditoria de 2026-12-23. Itens com desconto de 10–19% que cumpram o restante (preço R$15–500, nota ≥4,6, vendas conforme o nicho, score ≥60, diferencial, anti-repetição/tetos) **passam**.
- **Efeito sobre a exceção dos nichos profundos (seção anterior)**: a faixa de 15–19% deixa de precisar de exceção — passa pelo piso geral. A exceção registrada em `deepNicheException` fica como mecanismo histórico/dormente enquanto o piso for 10% (ela foi escrita contra o piso de 20%); o **mínimo de vendas de 300 nos nichos profundos e a leitura de 500+ vendas como prova forte seguem valendo** — não foram supersedidos.
- O que **não** muda: preço R$15–500, nota ≥4,6, vendas ≥100 (geral) / ≥300 (nichos profundos), score ≥60, diferencial obrigatório, anti-lojinha/commodity, fidelidade, anti-repetição, tetos/cooldown, trava classe B+ na lane comum e ShôRadar.
- Implementação: `src/config.ts` — default de `MIN_DISCOUNT_PCT` de 20 para **10** (o workflow não fixa o valor; vale o default do código). Histórico preservado: o piso de 20% consta nas seções anteriores como registro da época, supersedido por esta seção a partir de 2026-12-24 13:31.

## Exceção de piso de preço SÓ do LED de tubo (Fábio, 2026-12-25 18:52)

Ordem expressa do Fábio em 2026-12-25 18:52: **"Fazer exceção de piso só para este item"** — o item é o LED de válvula em formato de **tubo** translúcido alongado, carona do vídeo de 9.989.259 plays do @wheelzglow.club (a decisão anterior, 17:44 do mesmo dia, trocou o anúncio do robô do cap curto facetado para o modelo de tubo, para o Reel V2 ser fiel ao vídeo).

- **Problema**: os anúncios fiéis do tubo na Shopee BR custam **R$ 9,70–10,80** na entrada (kit 2 lâmpadas, nota 4,7, 2.661 vendidos no fiel dominante), abaixo do piso geral de preço de **R$ 15** (`MIN_PRICE_BRL`). O portão de preço de `filterReason` vale também para validado — o ciclo cortaria a entrada por preço.
- **Exceção**: para a entrada do inbox `led-valvula-tubo-neon-2026-12-26` (productKey `led-valvula-tubo`), e **só para ela**, o piso de preço cai para **R$ 9**. Todos os demais portões continuam valendo para ela: desconto ≥10%, fidelidade forma/mecanismo/imagem, anti-repetição, tetos/cooldown, janela e teto diário. (A entrada original `led-valvula-tubo-neon-2026-12-25` foi descartada por **cota** — limite de 4 caronas/dia — e não por produto; por decisão do Fábio de 2026-12-25 19:53, ela foi re-registrada em 2026-12-26, após o cooldown de 48h do mecanismo `led`, com o novo id `led-valvula-tubo-neon-2026-12-26`, e a amarração da exceção foi movida para o novo id.)
- **Amarração anti-vazamento**: a exceção exige, ao mesmo tempo, id da entrada (`led-valvula-tubo-neon-2026-12-26`) + productKey (`led-valvula-tubo`) + mecanismo `led`, lidos da config do ciclo de consumo do inbox ou do carimbo gravado na oferta (`validatedEntryId`/`validatedProductKey`), que sustenta a exceção nas revalidações da fila feitas com a config base. Outra entrada de LED (ex.: o cap curto facetado) com preço abaixo de R$ 15 continua cortada — coberto por teste.
- O que **não** muda: piso geral de preço R$ 15 (e o teto vigente) para todo o resto da seleção; nenhum outro produto, entrada ou mecanismo ganha piso menor por esta seção.
- Implementação: `src/run.ts` (`PRICE_FLOOR_EXCEPTION_ENTRY_ID`, `PRICE_FLOOR_EXCEPTION_PRODUCT_KEY`, `PRICE_FLOOR_EXCEPTION_MIN_PRICE_BRL`, `priceFloorExceptionApplies`, `effectiveMinPrice` usados em `filterReason`), carimbo da origem em `src/inbox.ts`/`src/config.ts`/`src/types.ts`; testes em `tests/price-floor-exception.test.mjs`.

## Auditoria de postagens 2026-12-30 — 6 correções (Fábio: "robô continua postando repetidos, sem desejo")

Auditoria das 8 postagens de 26/12 a 30/12 (relatório: `auditoria-postagens-2026-12-30.md`): 2 barracas em 24 min, árvore de Natal classe C postada 4 dias depois do Natal, mochila genérica commodity e afiador classificado como tesoura. Correções implementadas no código, com testes em `tests/audit-2026-12-30.test.mjs`, **sem baixar nenhum piso e sem apagar postagem**:

1. **Portão de classe B+ vale para TODAS as lanes** (`coreClassGateReason`, `src/run.ts`): a trava de 22/12 só valia na lane `core`; a lane `occasion` era porta dos fundos. Agora classe C/D/E comum não entra nem permanece na fila em nenhuma lane de descoberta. Isenções inalteradas: validado fiel, manual e os 3 itens grandfathered de 22/12.
2. **Lane nasce da fonte, nunca do título** (`discoveryLaneOf`, `src/queue.ts`): lane `occasion` só pode nascer da keyword/categoria da busca. "Natal"/"presente" no título do produto não muda mais a lane de ninguém.
3. **Ocasião tem corte de data** (`occasionKeywordsForDate` + `occasionDateGateReason`, `src/run.ts`): termos de Natal (natal/ceia) rodam só até **25/12** (SP); pós-corte, dezembro vira ano-novo/verão e produto de Natal é barrado na descoberta e na limpeza da fila, mesmo classe B. Validado fiel e manual seguem as regras próprias.
4. **Família barraca unificada + teto de família geral** (`src/dedup.ts`): `barraca-camping` e `barraca-praia-automatica` viraram o mecanismo único `barraca` (teto 1/dia, 3/7d, cooldown 48h e teto de fila valem para a família inteira). O teto de família por similaridade de título (3 em 30 dias), que só existia para o mecanismo `outros`, agora vale para **todos** os mecanismos.
5. **Mochila genérica é commodity** (`COMMODITY_MECHANISMS`, `src/scoring.ts`): o mecanismo `mochila` entrou na lista de bloqueio — já era commodity listada na auditoria de 24/12, mas nunca tinha entrado no código.
6. **Afiador é mecanismo próprio; tesoura exige contexto** (`src/dedup.ts`): a regra solta `[/tesoura/]` classificava afiador de facas/tesouras como `tesoura`. Agora `afiador|amolador` classifica primeiro como `afiador`, e `tesoura` só classifica com contexto (5 lâminas, cebolinha, ervas, cozinha, ceia, multifuncional/multi-lâminas).

Fila vazia por falta de suprimento forte continua sendo resultado aceitável e reportável — proibido encher a fila com resíduo do funil comum.

## Correção do inbox 2026-12-30 — desfecho repetível não é rejeição (Fábio confirmou às 17:36)

Auditoria do mesmo dia ("Destrave dos validados"): **nenhuma das 6 entradas pendentes de 25–26/12 estava esperando — todas foram consumidas e marcadas `discarded`**, e 4 morreram por motivos que não são mérito do produto: cota diária de caronas (copo automotivo, 1.149 comentários), teto de fila do balde genérico `outros` (piscina — não existia regra de mecanismo para ela) e erro transitório GraphQL [10000] da API tratado como rejeição (desincrustante e esterilizador UV, 330 mil plays). Causa: `processValidatedInbox` transformava TODO desfecho não-enfileirado em `discarded` permanente. Correções implementadas no código, com testes em `tests/audit-inbox-retry-2026-12-30.test.mjs`, **sem baixar nenhum piso e sem afrouxar nenhum portão**:

1. **Desfecho repetível mantém `pending`** (`isRetryableInboxOutcome` + `processValidatedInbox`, `src/run.ts`): erro da busca (`erro na busca:`) e motivos de tempo/capacidade (`limite de caronas validadas`, `limite zona provável-bom`, `limite Shopee Vídeos`, `cota expansão fase 5`, prefixos `fila: `, `teto `, `cooldown `) deixam a entrada pendente, gravando `lastOutcome`, `lastAttemptAt` e `attempts` (campos novos em `ValidatedInboxEntry`, `src/inbox.ts`), com log distinto "segurada para nova tentativa". O bloqueio continua valendo a cada tentativa — só deixa de ser sentença. Rejeições de mérito (preço/desconto/nota/vendas/score, commodity, classe, oportunidade, duplicidade, sem termos de fidelidade, sem URL, item bloqueado) seguem `discarded`.
2. **Taxonomia** (`src/dedup.ts`): regras próprias `piscina.*(estrutural|armacao|desmontavel)` → `piscina-estrutural` e `desincrustante` → `desincrustante`, categoria ampla `casa` para os dois — saem do balde `outros` e dos seus tetos apertados.
3. **Dados**: restauradas para `pending` (sem `consumedAt`/`outcome`) as 4 entradas mortas por bloqueio repetível: `copo-automotivo-quente-frio-12v-2026-12-25`, `piscina-estrutural-armacao-2026-12-26`, `desincrustante-acido-azulejo-2026-12-26`, `esterilizador-escova-uv-parede-2026-12-25`. As versões antigas superseded (piscina/desincrustante de 25/12) seguem `discarded`; gimbal XO SS20 (candidatos sem fidelidade/vendas) e giz de cabelo (sem anúncio fiel) seguem `discarded` **por mérito**.
4. **Merge de persistência não apaga tentativas** (`scripts/merge-inbox.mjs`): a regra "pendente nos dois lados vence o remoto" apagava `attempts`/`lastOutcome` quando um commit manual vencia a corrida durante o ciclo (caso real do ciclo 52844465284). Agora a base segue o remoto, mas a contabilidade de tentativas vem de quem tem MAIS tentativas. Teste em `tests/merge-inbox.test.mjs`.

## Post manual com link fixo — clareador do sistema clone (2026-12-30)

Ordem direta do Fábio: postar no canal o clareador Clear Beauty (item `21699840214`, loja `1220447560`) com o link marcado do SISTEMA CLONE (`https://s.shopee.com.br/30qkcWD3n9`, cadeia `fabio|instagram|clareadordevirilha|cliquepremiado`) — o produto não veio da descoberta do robô.

O ciclo normal NÃO serve para link fixo: a revalidação pré-post substitui a oferta pelos dados da API e gera link novo com a cadeia do robô. Rota criada no padrão das operações únicas existentes (apagar-mensagem/setup-canal): `src/postar-manual.ts` + workflow `postar-manual.yml` (dispatch, mesmo grupo de concorrência do piloto). O script busca os dados reais via `ShopeeClient.getOffer` (item fora da API = aborta), monta a legenda com `formatOfferMessage` (botão = `offer.shortUrl` fixo, precedência do próprio `offerLink()`), envia com `telegram.postOffer` e registra com `state.markPosted` + `recordPrice`; o workflow persiste o estado com o mesmo merge do pilot.yml. Trava anti-duplicata: item já em `state.posted` aborta. Nenhum portão de seleção muda — o caminho não enfileira nem descobre itens; é ordem direta registrada. Taxonomia: `clareador` virou mecanismo próprio em `src/dedup.ts` (categoria ampla `beleza`), fora do balde `outros`. Testes em `tests/postar-manual.test.mjs`.

## Migração da marcação — cadeia ÚNICA do sistema clone (Fábio, 2026-12-31)

Decisão julgada e aprovada pelo Fábio em 2026-12-31 ("Aprovo trabalhar no repositório do robô e rodar a migração"): **toda a marcação de links da operação passa a ser a cadeia do sistema clone, `fabio|<canal>|<produto>|cliquepremiado`**, aposentando a cadeia `zappa|<canal>|<mecanismo>|<fonte>` na GERAÇÃO de links novos. Motivos registrados: (1) o dinheiro do modelo dissecado está no clique que marca o comprador por 7 dias na loja, e Telegram + Reels são as superfícies de maior volume de cliques — deixá-los fora do esquema era deixar a maior parte da marcação na mesa; (2) duas leituras com dados separados (Radar da Zappa × Espiã do clone) aprendiam devagar dos dois lados — com a cadeia única, todo clique marcado alimenta UMA leitura só (direta/indireta/sem atribuição); (3) a perda é pequena: sai da cadeia só o elemento FONTE, que continua registrado (ver mapeamento abaixo). Ressalva registrada na decisão: a janela de 7 dias é a premissa do sistema dissecado e a primeira prova real é o ciclo do clareador (janela até 06/01/2027); se a venda indireta não se materializar, a marcação reverte sem custo — link se troca na geração, não no que já foi postado.

Como ficou cada superfície:

- **Telegram (ciclo do piloto, `src/run.ts` + `src/chain.ts`):** post novo gera o link curto com `fabio|telegram|<produto>|cliquepremiado`. O elemento `<produto>` é o slug do mecanismo normalizado do produto, SOMENTE `[a-z0-9]` minúsculo, sem hífen (a Shopee rejeita hífen em subId — erro 11001; a correção de 2026-12-30 segue valendo).
- **Instagram (DMs do ManyChat, `src/instagram-links.ts`):** mesma cadeia com canal `instagram`, por produto, gerada pela rota oficial de superfície (`surfaceLinksForState` → `generateShortLinkStrict`, cache `data/surface-links.json`). **Ação manual pendente pós-migração:** os links de DM gerados em 2026-12-30 com a cadeia legada precisam ser regerados pelo workflow `instagram-links` e recolados nas automações do ManyChat.
- **Vitrine e pacotes:** o cartão usa o **link marcado do próprio produto** (o `shortUrl` do post, carregado do snapshot por `postedOffersForPacks`) + o UTM de analytics da superfície (`utm_source=instagram&utm_medium=vitrine`; `utm_source=whatsapp&utm_medium=group|channel`). A exceção criada em 2026-12-31 para o clareador (`data/vitrine-extra.json`) virou a regra geral; o mecanismo de extras continua existindo e intacto para produtos de fora do robô. A geração de link próprio de superfície da vitrine/pacotes (`zappa|vitrine|…`, `zappa|whatsapp|…`) foi aposentada.
- **Post manual (`src/postar-manual.ts`):** sem mudança de comportamento — o link fixo definido pelo Fábio já é o da cadeia do clone; `POST_SUBIDS` segue só como registro contábil do post.
- **Cache de links de superfície:** `SURFACE_LINKS_VERSION` subiu para 2 e o load DESCARTA cache de versão diferente — os links da v1 carregam a cadeia legada e não podem continuar sendo servidos nas DMs; a geração recomeça na cadeia única.

**Leitura (Radar/Espiã) — as duas cadeias, para sempre:** `chainFromSubIds` (`src/results.ts`) reconhece a cadeia única (`fabio|…`: canal = 2º elemento, produto = 3º, marcador `cliquepremiado` ignorado) E a legada (`zappa|canal|mecanismo|fonte`). Nenhum dado já coletado se perde: cliques/conversões com a cadeia antiga continuam atribuindo canal/mecanismo/fonte como antes, e os agregados/calibração não mudam de semântica.

**Mapeamento produto→fonte (o elemento que saiu da cadeia):** a fonte de cada produto continua registrada em três lugares — (1) `data/state.json` → `posted[<itemId>]` nos campos `referenceProfile` / `discoverySource` / `discoveryLane` (gravados pelo `markPosted` a cada post); (2) `data/validated-inbox.json` (origem da validação de cada candidato); (3) o log de referências da operação. Na leitura de resultados, `sourceByProductSlug` (`src/results.ts`) resolve a fonte de um registro `subid-chain` da cadeia nova procurando o slug do produto entre os posts: só atribui quando TODOS os posts daquele produto concordam numa única fonte; ambíguo ou ausente = fonte em branco, nunca inventada. Para atribuição `direct-item`, a fonte sempre veio do snapshot do post (sem mudança).

**O que NÃO mudou:** nenhum portão de seleção, anti-repetição, teto, cooldown ou comportamento de postagem — só a marcação dos links e a leitura dela. Se a geração de link falhar, o piloto segue com o comportamento anterior (link longo/fallback) e a migração nunca é motivo para o robô deixar de postar.

## Memória anti-repetição de 30 dias — correção da janela de dedup (Fábio, 2026-12-31)

Fábio apontou no canal ("O robô está repetindo produtos de novo?") e ordenou: "Aplique, salve e não se esqueça mais" — registrado como **regra 29 do AGENTS.md**. Diagnóstico confirmado ao vivo: as 3 postagens de 31/12 repetiam as de 24/12 porque a janela de dedup era de **7 dias exatos** e os casos venceram por minutos/horas:

- **Msg 264** (31/12 10:40) — espelho LED p/ carro, item `58256558801`: MESMO PRODUTO e título idêntico à msg 236 (24/12, item `23293631183`), mecanismo `espelho-led`, 7d02h45 depois;
- **Msg 265** (31/12 10:55) — lixeira c/ sensor, item `40283899492`: mesmo mecanismo `lixeira-sensor` da msg 237 (24/12), 7d02h30 depois;
- **Msg 266** (31/12 13:55) — fita LED RGB 5m, item `22199141769`: mesmo mecanismo `led` e mesma categoria ampla da msg 241 (24/12), 7d00h18 depois — e o título NÃO é similar ao da 241 (0,3), então só a memória de mecanismo pega esse caso.

Causa no código (`src/dedup.ts`, origin/main): `DEFAULT_DEDUP_DAYS = 7` com comparação estrita; `mechanismCapReason` só limitava ritmo (1/dia, gap 48h, 3/7d corridos — o contador zerava ao sair da janela de 7 dias); `FAMILY_MAX_IN_WINDOW` permite até 3 títulos similares em 30d, então a 2ª ocorrência de título idêntico passava pela família.

**Correção aplicada:**
1. **Exclusões:** msgs 264, 265 e 266 apagadas do canal pelo workflow `apagar-mensagem` (run 53007440152, 3/3, 0 falhas) e registros removidos de `state.posted` (mesmo tratamento da limpeza de 2026-12-30); originais de 24/12 (236, 237, 241) conferidas no ar na prévia pública.
2. **Janela de produto/título: 30 dias** — `DEFAULT_DEDUP_DAYS` 7 → 30 em `src/dedup.ts` e default de `DEDUP_DAYS` 7 → 30 em `src/config.ts` (nenhum workflow define a variável; a produção usa o default do código).
3. **Memória de mecanismo: 30 dias** — nova constante `MECHANISM_MEMORY_DAYS = 30` e trava nova em `mechanismCapReason`: mesmo mecanismo normalizado com post nos últimos 30 dias = bloqueio duro (`cooldown mecanismo … memória anti-repetição de 30 dias`), qualquer que seja itemId, loja ou preço — queda de preço nunca justifica repost (regra 13). Os tetos de ritmo (1/dia, gap 48h, 3/7d) e os de categoria ampla/fila continuam intactos e valendo DENTRO da janela; eles limitam frequência, não substituem a memória. O balde `outros` segue com a regra de família (30d, máx 3) e teto próprio.
4. **Testes:** `tests/audit-2026-12-31.test.mjs` cobre os 3 casos reais com os dados de `state.json` (títulos e timestamps reais), a liberação do mecanismo aos 31 dias e a janela padrão de itemId aos 8/29/31 dias; `tests/config.test.mjs` atualizado para o novo default.
5. **Repost por queda de preço:** a elegibilidade (`isRepostEligible`: ≥3 dias + queda ≥5%) NÃO foi apagada, mas dentro da memória de 30 dias o repost está bloqueado como qualquer repostagem (regra 29: "queda de preço nunca justifica repost") — inclusive do mesmo itemId. O repost volta a ser possível só depois que a memória expira (31+ dias). `tests/run-cycle.test.mjs` atualizado: o caso de repost aos 4 dias agora prova o bloqueio, e um caso novo prova o repost aos 31 dias com `priceDropFrom` real.

**O que NÃO mudou:** nenhum outro portão (pisos, diferencial, fidelidade, classe, tetos de categoria/fila, cota de validados) — só a memória anti-repetição.

**Retorno dos registros e blindagem (2026-12-31, segunda correção):** a auditoria do mesmo dia achou as msgs 264/265/266 DE VOLTA ao `state.posted` no origin/main. Causa raiz, com evidência: a remoção (commit `0afd4fa`, 17:42:04Z) foi seguida 3 min depois pelo commit `3322169` "estado do piloto (merge)" (17:45:33Z) — um ciclo que partiu de um checkout anterior à remoção perdeu a corrida de push e o `scripts/merge-state.mjs` uniu os estados por itemId (união pura, +327 linhas): sem um canal de exclusão, a união ressuscita qualquer registro removido. Correção permanente, no padrão do próprio repo (o merge-inbox já usa registro-que-vence para consumo): (1) campo `removedPosted` no estado — lápide por itemId com `removedAt`/`telegramMessageId`/`reason`; (2) `merge-state.mjs` une as lápides dos dois lados e a lápide vence a união de `posted` (vale para pilot, import-results e postar-manual, que usam o mesmo script); (3) `loadState` descarta postado com lápide vigente na carga e `markPosted` limpa a lápide num post novo legítimo do item; (4) os 3 registros removidos de novo, agora com lápides gravadas. Teste: `tests/merge-state.test.mjs`, caso com os 3 itemIds reais.
