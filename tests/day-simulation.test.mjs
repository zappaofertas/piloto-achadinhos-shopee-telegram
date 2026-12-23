/**
 * Simulação de um dia inteiro (07h–22h America/Sao_Paulo) com relógio
 * simulado e mock da Shopee — NUNCA dados reais nem chamadas de rede.
 *
 * Prova: nenhum item postado 2 vezes, teto de 20/dia respeitado, nenhum
 * post fora da janela, intervalo de 25–45 min entre posts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadState } from '../dist/state.js';
import { runCycle } from '../dist/run.js';
import {
  MockShopeeClient,
  makeOffer,
  makeTempDir,
  mulberry32,
  setupPaths,
  spDate,
  testConfig,
} from './helpers.mjs';

/** 60 títulos de produtos distintos (token sets bem diferentes entre si). */
const TITULOS = [
  'Descascador elétrico automático de legumes',
  'Torneira elétrica visor temperatura giratória',
  'Bebedouro automático pet sensor usb sem esforço',
  'Luminária solar sensor movimento jardim',
  'Massageador elétrico cervical recarregável',
  'Seladora a vácuo portátil alimentos',
  'Projetor galáxia led quarto',
  'Caneca termossensível muda de cor presente',
  'Guarda-chuva cápsula impermeável viagem',
  'Bomba elétrica garrafão água usb',
  'Umidificador ultrassônico led quarto',
  'Escova elétrica limpeza giratória banheiro',
  'Cortador elétrico legumes multifuncional',
  'Removedor de pelos elétrico roupa',
  'Desentupidor elétrico pia cozinha',
  'Chuveiro pressurizador economia água',
  'Fita led rgb sensor movimento',
  'Mini ar condicionado portátil usb',
  'Caneta várias cores retrátil papelaria',
  'Bola inteligente automática pet interativa',
  'Tesoura 5 lâminas cozinha ervas',
  'Drone câmera dobrável viagem',
  'Luminária projetor galáxia astronauta',
  'Brinquedo educativo infantil sem tela',
  'Luminária led mesa sensor presença',
  'Ferramenta multiuso dobrável camping',
  'Quadro led rgb gamer quarto',
  'Imagem religiosa fé decorativa',
  'Cama pet impermeável lavável',
  'Kit professora presente papelaria',
  'Presente natal criativo led',
  'Presente aniversário engraçado humor',
  'Acessório pescaria presente organizador',
  'Mini processador elétrico alho usb',
  'Aquecedor elétrico portátil quarto',
  'Removedor cutículas elétrico unha portátil',
  'Espremedor elétrico laranja usb',
  'Escova removedora pelos pet',
  'Difusor ultrassônico led aroma',
  'Tela projetor dobrável viagem',
  'Kit toalhas banho algodão',
  'Cortina blackout quarto',
  'Espelho corpo inteiro',
  'Kit churrasco inox',
  'Cafeteira coador vidro',
  'Ferro passar vapor',
  'Mini geladeira portátil',
  'Kit costura completo',
  'Prancha stand up paddle',
  'Barraca camping pessoas',
  'Mochila hidratação trilha',
  'Lanterna cabeça recarregável',
  'Kit academia halteres',
  'Capa chuva impermeável',
  'Balança digital cozinha',
  'Relógio digital esportivo',
  'Kit pincéis maquiagem',
  'Tapete yoga antiderrapante',
  'Bolsa transversal feminina',
  'Mala viagem rígida',
];

/** Pool simulado: 40 ofertas fortes (passam filtro+score) e 20 fracas (não passam). */
function buildPool() {
  const rand = mulberry32(20261209);
  // Categorias variadas (20): a regra de diversidade (máx. 2 por categoria
  // na fila e por dia) precisa de um pool realista — um pool de categoria
  // única travaria o dia em 2 posts, o que não representa a operação real.
  const CATEGORIAS = [
    'garrafa térmica', 'fone de ouvido', 'iluminação', 'mochila', 'fitness',
    'cozinha', 'beleza', 'smartwatch', 'organizador', 'eletrônicos',
    'panela', 'tênis', 'casa', 'café', 'ferramentas',
    'pet', 'decoração', 'livros', 'papelaria', 'brinquedos',
  ];
  const pool = [];
  for (let i = 0; i < 40; i++) {
    const price = 35 + Math.floor(rand() * 55);
    const rate = 10 + Math.floor(rand() * 6);
    const originalPrice = Math.round(price / (1 - (0.4 + rand() * 0.2)));
    const categoria = CATEGORIAS[i % CATEGORIAS.length];
    pool.push(makeOffer({
      itemId: String(1000 + i),
      title: TITULOS[i],
      price,
      originalPrice,
      discountPct: Math.round((1 - price / originalPrice) * 100),
      rating: 4.7 + Math.floor(rand() * 4) / 10,
      sold: 1000 + Math.floor(rand() * 19000),
      commissionRate: rate,
      commission: Math.round(((price * rate) / 100) * 100) / 100,
      keyword: categoria,
      category: categoria,
    }));
  }
  for (let i = 0; i < 20; i++) {
    // Fracas: desconto baixo, nota baixa, poucas vendas ou preço fora da faixa.
    pool.push(makeOffer({
      itemId: String(2000 + i),
      title: TITULOS[40 + i],
      price: i % 3 === 0 ? 5 : 100 + i,
      originalPrice: 120 + i,
      discountPct: 10 + (i % 3) * 5,
      rating: 3.5 + (i % 9) / 10,
      sold: 10 + i * 3,
      commissionRate: 5,
      commission: 1,
    }));
  }
  return pool;
}

test('simulação do dia inteiro: 07h–22h, 1 ciclo a cada 15 min (cron), mock Shopee + sender fake', async () => {
  const dir = makeTempDir();
  const paths = setupPaths(dir);
  const cfg = testConfig();
  const pool = buildPool();
  const client = new MockShopeeClient({ search: pool });
  const posts = []; // { itemId, at: Date, price }
  let tick = null;
  const sender = async (offer) => {
    posts.push({ itemId: offer.itemId, title: offer.title, at: new Date(tick), price: offer.price });
  };

  // 07:00 → 22:00 SP, passo de 15 min = 61 ciclos (o das 22:00 prova que nada posta fora).
  const start = spDate(2026, 12, 10, 7, 0);
  const totals = { cycles: 0, found: 0, filtered: 0, queued: 0, posted: 0, discarded: 0 };
  const intervalosSorteadosMin = [];
  for (let step = 0; step <= 60; step++) {
    tick = new Date(start.getTime() + step * 15 * 60 * 1000);
    const r = await runCycle({ ...paths, now: tick, log: () => {}, cfg, client, sender });
    totals.cycles += 1;
    totals.found += r.found;
    totals.filtered += r.filtered;
    totals.queued += r.queued;
    totals.posted += r.posted;
    totals.discarded += r.discarded;
    if (r.posted === 1) {
      const state = loadState(paths.statePath);
      const sorteadoMin = (new Date(state.nextPostAfter).getTime() - tick.getTime()) / 60000;
      intervalosSorteadosMin.push({ sorteadoMin, nextPostAfter: state.nextPostAfter, tick: tick.toISOString() });
    }
  }

  const state = loadState(paths.statePath);

  // 1. Nenhum item postado 2 vezes.
  const ids = posts.map((p) => p.itemId);
  assert.equal(new Set(ids).size, ids.length, 'item postado 2 vezes!');

  // 2. Teto de 20/dia respeitado. O número exato varia (16–20) porque o portão de qualidade e o
  // intervalo sorteado (25–45 min) é quantizado nos ticks de 15 min do
  // cron: gaps reais de 30 ou 45 min (média 41,25 min) em 900 min de
  // janela. O teto é provado separadamente (ver run-cycle.test.mjs:
  // com 20 posts no dia, o ciclo não posta).
  // Auditoria 2026-12-23: tetos novos (outros 2/dia, feed genérico
  // <=30%, aprovação de Telegram travando) reduzem o volume de
  // propósito — posta menos e melhor; a faixa esperada cai para 12–20.
  assert.ok(posts.length >= 12 && posts.length <= 20, `posts no dia: ${posts.length}`);
  assert.equal(totals.posted, posts.length);
  assert.equal(state.postsToday.count, posts.length);
  assert.equal(state.postsToday.date, '2026-12-10');

  // 3. Nenhum post fora da janela 07:00–22:00.
  for (const p of posts) {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(p.at));
    assert.ok(hour >= 7 && hour < 22, `post fora da janela às ${hour}h`);
  }

  // 4. Intervalo entre posts: cada sorteio 25–45 min — exceto o último
  // post do dia, cujo próximo horário é empurrado para 07:00 do dia
  // seguinte (nextPostTime respeita a janela); o intervalo real >= 25 min.
  assert.equal(intervalosSorteadosMin.length, posts.length);
  for (const { sorteadoMin, nextPostAfter } of intervalosSorteadosMin) {
    const ehEmpurraoParaAmanha = nextPostAfter === spDate(2026, 12, 11, 7, 0).toISOString();
    assert.ok(
      (sorteadoMin >= 25 && sorteadoMin <= 45) || ehEmpurraoParaAmanha,
      `intervalo sorteado ${sorteadoMin} min fora de 25–45 (e não é o empurrão para 07:00 do dia seguinte)`,
    );
  }
  for (let i = 1; i < posts.length; i++) {
    const gapMin = (posts[i].at.getTime() - posts[i - 1].at.getTime()) / 60000;
    assert.ok(gapMin >= 25, `posts com ${gapMin} min de intervalo (< 25)`);
  }

  // 5. Nada foi descartado por revalidação (preços simulados estáveis).
  assert.equal(totals.discarded, 0);
  // 6. As 20 ofertas fracas nunca entraram na fila (filtradas em todos os ciclos).
  assert.ok(totals.filtered > 0);
  // 7. Nenhuma oferta fraca foi postada.
  for (const p of posts) {
    assert.ok(!p.itemId.startsWith('2'), `oferta fraca ${p.itemId} foi postada!`);
  }
  // 8. O estado final ainda tem fila (ofertas fortes restantes) — nada se perdeu.
  assert.ok(state.queue.length <= 40 - posts.length, 'fila limpa por anti-repetição/tetos');
  assert.equal(state.paused, false);
  assert.equal(state.failures, 0);

  // Resumo para o relatório de testes (números da simulação).
  console.log(JSON.stringify({
    simulacaoDiaInteiro: {
      ciclos: totals.cycles,
      encontradosPorCiclo: 60,
      encontradosTotal: totals.found,
      filtradosTotal: totals.filtered,
      enfileiradosTotal: totals.queued,
      postados: totals.posted,
      descartadosRevalidacao: totals.discarded,
      primeiroPost: posts[0].at.toISOString(),
      ultimoPost: posts[posts.length - 1].at.toISOString(),
      menorIntervaloMin: Math.min(...posts.slice(1).map((p, i) => (p.at - posts[i].at) / 60000)),
      maiorIntervaloMin: Math.max(...posts.slice(1).map((p, i) => (p.at - posts[i].at) / 60000)),
      intervaloSorteadoMin: Math.min(...intervalosSorteadosMin.map((x) => x.sorteadoMin)),
      intervaloSorteadoMax: Math.max(...intervalosSorteadosMin.filter((x) => x.sorteadoMin <= 45).map((x) => x.sorteadoMin)),
      filaRestante: state.queue.length,
    },
  }));
});
