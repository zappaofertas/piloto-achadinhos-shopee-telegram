/**
 * Scoring de ofertas — função pura, testável, sem I/O.
 * Score 0–100: desconto (até 35) + comissão (até 20) + vendas (até 30)
 * + avaliação (até 15). Limiar mínimo 60 para entrar na fila.
 *
 * Reimplementado do zero a partir do desenho (pesos documentados na
 * auditoria). Nenhum código copiado dos repos auditados.
 *
 * PESOS 2026-12-10 (regra do Fábio: "o piloto está buscando O QUE VENDE?"):
 * vendas valem 30 (antes 20) — velocidade de vendas e compra por impulso
 * pesam mais que desconto puro; desconto 35 (antes 40), comissão 20
 * (antes 25), avaliação 15. O piso de qualidade NÃO muda: desconto real
 * >= 20% e avaliação >= 4,0 continuam obrigatórios nos filtros.
 * ATUALIZAÇÃO 2026-12-24 13:31 (ordem expressa do Fábio): o piso de
 * desconto desceu para >= 10% em toda a seleção (config MIN_DISCOUNT_PCT);
 * os pesos deste score não mudam.
 *
 * NEUTRALIDADE DE PÚBLICO (Fábio, 2026-12-24): a seleção NÃO pontua nem
 * filtra por público/gênero/persona. O viés "homem 25–54" do destrave de
 * perfil (2026-12-23) nunca vira componente deste score e foi removido
 * de vez da descoberta/seleção por ordem expressa do Fábio: vale
 * qualidade/desejo/fidelidade para público amplo, como era antes do
 * destrave. Regressão travada em tests/audience-neutrality.test.mjs.
 */
import { mechanismOf } from './dedup.js';
import type { MechanismResult, Offer, ValidatedTier } from './types.js';

export const MIN_SCORE_DEFAULT = 60;

/** Pontos pelo desconto (0–35). Escala linear até 70% de desconto. */
export function discountPoints(discountPct: number): number {
  if (!Number.isFinite(discountPct) || discountPct <= 0) return 0;
  return Math.min(35, (discountPct / 70) * 35);
}

/** Pontos pela comissão estimada em BRL (0–20). Escala logarítmica suave. */
export function commissionPoints(commission: number): number {
  if (!Number.isFinite(commission) || commission <= 0) return 0;
  // R$ 0,50 -> ~3,5 pts; R$ 2 -> ~9,5; R$ 5 -> ~15,6; R$ 10+ -> 20.
  return Math.min(20, Math.log10(commission + 1) * 20);
}

/** Pontos pelas vendas (0–30). Escala logarítmica: 50 vendas ~ 12,8 pts. */
export function soldPoints(sold: number): number {
  if (!Number.isFinite(sold) || sold <= 0) return 0;
  return Math.min(30, (Math.log10(sold + 1) / Math.log10(10001)) * 30);
}

/** Pontos pela avaliação (0–15). Só avaliações >= 4.0 pontuam. */
export function ratingPoints(rating: number): number {
  if (!Number.isFinite(rating) || rating < 4.0) return 0;
  return Math.min(15, ((rating - 4.0) / 1.0) * 15);
}

/** Termos de título que sinalizam achadinho diferenciado/efeito uau. */
export const WOW_TERMS = [
  'mini', 'portátil', 'portatil', 'dobrável', 'dobravel', 'magnético', 'magnetico',
  'led', 'usb', 'recarregável', 'recarregavel', 'automático', 'automatico',
  'inteligente', 'multifuncional', 'massageador', '3 em 1', 'elétrico', 'eletrico',
  'sem fio', 'giratório', 'giratorio', 'retrátil', 'retratil', 'bluetooth',
] as const;

/**
 * Termos de commodity de lojinha (2026-12-14, Fábio: "produtos baratos,
 * porcarias que eu compro aqui na lojinha da esquina, mais barato").
 * Item de reposição/consumo genérico — saco de lixo, tira-manchas,
 * faixa/laço de cabelo, pasta, tampa, zíper — vende em massa e tem
 * desconto % alto, então o score antigo o premiava. Não é achadinho
 * diferenciado: bloqueado no filtro e penalizado no score.
 */
export const COMMODITY_TERMS = [
  'saco de lixo', 'percarbonato', 'tira manchas', 'tira-manchas',
  'faixas de cabelo', 'faixa de cabelo', 'laços de cabelo', 'lacos de cabelo',
  'elástico de cabelo', 'elastico de cabelo', 'xuxinha', 'scrunchie',
  'pasta sanfonada', 'tampa com canudo', 'zíper de conserto', 'ziper de conserto',
  'detergente', 'esponja de limpeza', 'papel higiênico', 'papel higienico',
  'sabonete', 'shampoo', 'condicionador', 'creme dental', 'fio dental',
  'lenço umedecido', 'lenco umedecido', 'fralda', 'absorvente',
  'pilha alcalina', 'vassoura', 'rodo', 'pano de prato', 'flanela',
  'saco organizador a vácuo', 'saco a vácuo', 'saco a vacuo',
  'suporte organizador de ovos', 'dispenser para geladeira', 'sapateira',
  'pistola de cola quente', 'almofada em forma',
  // Removidos por Fábio da vitrine/Telegram em 2026-12-22 como
  // commodity sem diferencial (auditoria 2026-12-23: commodity se
  // julga pelo MECANISMO, não por termo solto de título).
  'maquina de cortar cabelo', 'máquina de cortar cabelo',
  'maquina de barbear', 'máquina de barbear', 'massageador facial',
] as const;

/**
 * Mecanismos commodity por desenho (auditoria 2026-12-23, §9.4/P0):
 * o bloqueio vale pelo mecanismo normalizado do produto — um título
 * recheado de adjetivos ou uma grafia variante ("Rodos Mop…") não
 * fura mais o bloqueio por um caractere.
 */
export const COMMODITY_MECHANISMS = new Set([
  'moedor-cafe', 'depilador', 'irrigador-oral', 'cabelo-barba',
  // Auditoria 2026-12-24 (Fábio: "caindo nas commodities de loja de
  // esquina"): mecanismos genéricos que POSTARAM mesmo depois da
  // auditoria de 23/12 porque não estavam nesta lista — o mini
  // triturador/processador elétrico USB (24/12, -91%), a ducha
  // higiênica comum (22/12), o mop/rodo giratório (22/12, item que o
  // Fábio mandou apagar do Telegram) e o para-sol automotivo comum.
  'processador', 'ducha-higienica', 'mop-giratorio', 'para-sol-automotivo',
  // Auditoria 2026-12-30: "mochila genérica" já tinha sido listada
  // como commodity POSTADA na auditoria de 24/12, mas o mecanismo
  // 'mochila' nunca entrou nesta lista — a mochila de 30/12 passou
  // com classe B puxada por vendas/nota e reprovou no desejo.
  'mochila',
]);

export function isCommodityMechanism(input: { title?: string; category?: string; keyword?: string }): boolean {
  return COMMODITY_MECHANISMS.has(mechanismOf(input));
}

export function isCommodityTitle(title: string | undefined): boolean {
  const t = (title ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const hit = COMMODITY_TERMS.some((rawTerm) => {
    const term = rawTerm.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    if (term.includes(' ') || term.includes('-')) return t.includes(term);
    // Termo de uma palavra: fronteira de palavra com plural opcional —
    // "rodo" casa "Rodos Mop" (o furo de 22/12) sem casar "rodopio".
    return new RegExp(`(^|[^a-z0-9])${term}s?([^a-z0-9]|$)`).test(t);
  });
  if (hit) return true;
  return isCommodityMechanism({ title });
}

/** Quantos termos uau/diferenciado o título tem. */
export function wowTermHits(title: string | undefined): number {
  const t = (title ?? '').toLowerCase();
  return new Set(WOW_TERMS.filter((term) => t.includes(term))).size;
}

/**
 * INTELIGÊNCIA DE DIFERENCIAL (Fábio, 2026-12-21: "o robô está buscando
 * produtos sem diferencial nenhum, produtos já batidos, que não
 * transmitem novidade, benefício real, impulso, intenção de compra").
 * Produto só entra com sinais fortes em pelo menos 2 destas categorias:
 * efeito uau, resolve problema cotidiano, vantagem comercial
 * verificável (dados da API), demonstração (funcionamento vende a
 * ideia) e especializado (público específico) — demonstrável e útil.
 * Mecanismo batido (panelas, air fryer genérica, smartwatch, fone,
 * caixa de som, liquidificador, garrafa térmica, organizador, escova
 * de dente, cosmético genérico...) exige 3 categorias: sem diferencial
 * específico, não entra por mais que venda. Sem regra de ticket/
 * desconto inventada: desconto só conta como um sinal comercial entre
 * outros, nunca como corte sozinho em mecanismo batido.
 */
// Cada termo pertence a UMA categoria: evidência independente. Uma
// palavra ("automático", "magnético", "ortopédico") não preenche duas.
const SIGNAL_TERMS: Record<string, string[]> = {
  uau: ['led','muda de cor','termossensivel','brilha','holograma','levita','flutuante','projetor','projecao','capsula','magnetico','360','visor','solar','dobravel','retratil','3 em 1','multifuncional','rgb','neon','galaxia','laser','uv','wifi','bluetooth','espiral','levitante','sensor temperatura','projetor desenho','lousa magica'],
  problema: ['alivio','dor','coluna','ortopedico','pressurizador','desentupidor','removedor','tira pelo','descascador','seladora','a vacuo','impermeavel','a prova d','antivazamento','anti vazamento','sem esforco','sem sujeira','garrafao','umidificador','cortador','fatiador','triturador','processador','protecao uv','upf','antiderrapante','ergonomico','limpeza profunda','seguranca','monitoramento','antimofo','mosquito','repelente','antifurto','pelos','cravos','antirroubo','anti odor','antiodor','sem oleo','sem alcool','chuva','mofo','bagunca'],
  demonstracao: ['eletrico','eletrica','automatico','automatica','sensor','usb','recarregavel','sem fio','giratorio','massageador','aspirador','bomba','vibra','sonico','sonica','ultrassonico','digital','interativo','interativa','vapor','succao','compressao','inflavel','infla','giratoria','termico','aquecedora','aquecedor','pressao'],
  especializado: ['pet','gato','gatos','cao','caes','cachorro','infantil','bebe','idoso','cervical','automotivo','carro','moto','bike','bicicleta','pneu','camping','pescaria','academia','gamer','viagem','escritorio','barba','unha','manicure','aquario','jardim','pesca','corrida','presente','personalizado','engracado','engracada','humor','religioso','religiosa','fe','professora','professor','mae','pai','namorados','natal','aniversario','praia','piscina','churrasco','cafe','vinho','tapioca','abacaxi','cabelo','rosto','pele','olhos','pes','banheiro','cozinha','jardim','pescaria','apartamento','roupa','casa alugada'],
};
export const BATIDO_TERMS = [
  'jogo de panelas','panela','frigideira','chaleira','air fryer','fritadeira',
  'smartwatch','relogio inteligente','fone','caixa de som','liquidificador',
  'garrafa termica','copo termico','carregador','power bank','organizador',
  'escova de dente','escova eletrica','escova sonica','oleo nutritivo','oleo capilar','shampoo','toalha',
  'lencol','travesseiro','aspirador','suporte para celular','suporte de celular','suporte magnetico','suporte para telefone','suporte de telefone',
  // Comedouro/bebedouro pet comum é mecanismo batido: "3 em 1" +
  // "automático" + "pet" no título inflava desejo para 31 e score 81
  // sem novidade demonstrável (Fábio questionou comedouro em 21/12).
  // Só passa com mecanismo novo específico (ex.: fonte automática com
  // sensor) + 3 categorias, ou carona fiel/manual.
  'comedouro','bebedouro',
] as const;
// Mecanismo realmente novo/funcional, não adjetivo empilhado. Produto
// batido só passa com uma destas evidências + 3 categorias independentes.
const NOVEL_MECHANISM_TERMS = [
  'sensor de movimento','sensor movimento','sensor de presenca','muda de cor','termossensivel',
  'descascador eletrico','bomba eletrica para garrafao','bomba eletrica garrafao','led valvula','valvula pneu',
  'projetor galaxia','projetor de galaxia','seladora a vacuo','pressurizador','removedor de pelos',
  'bebedouro automatico','fonte automatica','bola inteligente','caneta varias cores','guarda chuva capsula',
  'guarda-chuva capsula','desentupidor eletrico','cortador eletrico','torneira eletrica visor','visor de temperatura',
  'luminaria solar','fita led rgb','brinquedo interativo','kit gel','mapeamento laser','timer led','tesoura 5 laminas','tesoura cinco laminas','descascador abacaxi','espremedor alho tambor','cortina pia antimofo','porta ovos andares','raquete mosquito dobravel','varal chao dobravel','capa celular impermeavel','barraca praia automatica','bomba inflar eletrica','escova vapor pet','pipoqueira eletrica','acendedor churrasqueira','saca rolhas eletrico','peneira tapioca','mop agua separada','camera wifi giratoria','lixeira sensor','irrigador oral','compressor ar portatil','lavadora alta pressao','trena laser','tomada inteligente','fechadura digital','campainha video','maquina pipoca','maquina algodao doce','modelador cachos automatico','lousa magica lcd','pistola bolhas','brinquedo construcao magnetico','globo levitante',
];
function plainTitle(title: string | undefined): string {
  return (title ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function hasTerm(t: string, term: string): boolean {
  if (term.includes(' ') || term.includes('-')) return t.includes(term);
  return new RegExp(`(^|[^a-z0-9])${term}([^a-z0-9]|$)`).test(t);
}
export interface DifferentialInput {
  title?: string; price?: number; originalPrice?: number; discountPct?: number;
  sold?: number; commissionRate?: number; validated?: boolean; validatedTier?: ValidatedTier;
  sourceDetail?: string; priceHistory?: number[];
}
export interface Differential {
  categories: string[]; evidence: Record<string,string>; batido: boolean;
  comercialForte: boolean; points: number; penalty: number; novelMechanism: boolean;
  verifiedDiscountPct: number; discountVerified: boolean;
}
/**
 * Desconto verificável: coerência preço/original + histórico próprio.
 * Sem histórico, o desconto oficial entra provisório (75%) no score e
 * NÃO conta como vantagem comercial verificada. Histórico que nunca
 * esteve acima do preço atual derruba a alegação.
 */
export function verifiedDiscount(offer: DifferentialInput): { pct:number; verified:boolean } {
  const price = offer.price ?? 0; const original = offer.originalPrice ?? 0;
  const claimed = Math.max(0, offer.discountPct ?? 0);
  if (price <= 0 || claimed <= 0) return { pct: 0, verified: false };
  const history = (offer.priceHistory ?? []).filter((v) => Number.isFinite(v) && v > 0);
  if (history.length > 0) {
    const reference = Math.max(...history);
    if (reference <= price) return { pct: 0, verified: false };
    const historical = ((reference - price) / reference) * 100;
    return { pct: Math.min(claimed, historical), verified: historical >= claimed - 3 };
  }
  // A API de afiliados expõe priceMin/priceMax (faixa de variantes), não
  // preço de lista. Sem original explícito/histórico, a taxa oficial entra
  // provisória e descontada no score; nunca como "de/por" verificado.
  if (original <= price) return { pct: claimed * 0.75, verified: false };
  const implied = ((original - price) / original) * 100;
  if (Math.abs(implied - claimed) > 3) return { pct: Math.min(claimed, implied), verified: false };
  return { pct: claimed * 0.9, verified: false };
}
export function differentialOf(offer: DifferentialInput): Differential {
  const t = plainTitle(offer.title);
  const categories: string[] = []; const evidence: Record<string,string> = {};
  for (const [cat, terms] of Object.entries(SIGNAL_TERMS)) {
    const hit = terms.find((term) => hasTerm(t, term));
    if (hit) { categories.push(cat); evidence[cat] = hit; }
  }
  const vd = verifiedDiscount(offer);
  const sold = offer.sold ?? 0;
  // priceMax da API é faixa de variantes, não preço de lista: coerência
  // com originalPrice não é exigível. A taxa oficial conta como sinal
  // comercial provisório; verificado só com histórico próprio.
  const comercial = (offer.discountPct ?? 0) >= 40 || ((offer.discountPct ?? 0) >= 30 && sold >= 1000);
  if (comercial) { categories.push('comercial'); evidence.comercial = vd.verified ? `desconto verificado ${Math.round(vd.pct)}%` : 'desconto oficial provisório'; }
  const comercialForte = vd.verified && vd.pct >= 50 && sold >= 1000;
  const batido = BATIDO_TERMS.some((term) => t.includes(term));
  const novelMechanism = NOVEL_MECHANISM_TERMS.some((term) => t.includes(term));
  const points = Math.min(12, categories.filter((c) => c !== 'comercial').length * 3);
  const penalty = batido ? (categories.length < 3 || !novelMechanism ? 18 : 6) : 0;
  return { categories, evidence, batido, comercialForte, points, penalty, novelMechanism,
    verifiedDiscountPct: vd.pct, discountVerified: vd.verified };
}
/** Motivo do bloqueio por falta de diferencial, ou null se passa.
 * Manual, outlier fiel e recente fiel isentos: na carona fiel, a
 * curadoria apurada do perfil grande + a reação do público substituem
 * o efeito uau/diferencial — produto comum sem uau pode ser recente
 * fiel (Fábio, 2026-12-21). Adjacente é candidato comum e passa pela
 * camada, sem isenção. */
export function differentialReason(offer: DifferentialInput): string | null {
  if (offer.sourceDetail === 'manual') return null;
  if (offer.validated && (offer.validatedTier === 'outlier' || offer.validatedTier === 'recent' || offer.validatedTier === 'provavel')) return null;
  const d = differentialOf(offer);
  if (d.batido && (d.categories.length < 3 || !d.novelMechanism)) {
    return `produto batido sem mecanismo novo demonstrável (sinais independentes: ${d.categories.join(', ') || 'nenhum'}; exige 3 + mecanismo novo, adjetivo não basta)`;
  }
  if (d.categories.length < 2 && !d.comercialForte) {
    return `sem diferencial demonstrável (sinais independentes: ${d.categories.join(', ') || 'nenhum'}; exige 2 entre uau/problema/demonstração/especializado/comercial verificado)`;
  }
  return null;
}

/**
 * Portão de qualidade da fila (Fábio, 21/12: envelope/papa-bolinhas/
 * comedouro não passam). Score 60 continua piso original, mas frescor
 * (15 pts só por ter sido descoberto agora) não pode carregar produto
 * fraco para a fila. Sem frescor, candidato comum precisa de desejo
 * real + núcleo desejo/prova/comercial forte; 3 categorias de desejo
 * compensam núcleo menor. Candidato de só 2 categorias precisa de
 * efeito uau ou núcleo >=56: isso evita repetir o erro com outro
 * comedouro/bebedouro comum que só raspava o portão anterior (desejo
 * 23, núcleo 54,9, sem uau/mecanismo novo), sem barrar produto caro
 * diferenciado com uau demonstrável. Manual e carona fiel isentos.
 */
export function marginalQualityReason(offer: DifferentialInput & ScoreInput): string | null {
  if (offer.sourceDetail === 'manual') return null;
  if (offer.validated && (offer.validatedTier === 'outlier' || offer.validatedTier === 'recent' || offer.validatedTier === 'provavel')) return null;
  const b = scoreBreakdown(offer);
  const core = b.desire + b.proof + b.commercial;
  const hasWow = differentialOf(offer).categories.includes('uau');
  if ((b.desire >= 28 && core >= 45) || (b.desire >= 20 && core >= 56) || (hasWow && b.desire >= 20 && core >= 53)) return null;
  return `candidato marginal sem desejo/prova suficientes (desejo ${Math.round(b.desire)}/35, núcleo sem frescor ${Math.round(core)}/85; exige desejo>=28 e núcleo>=45, ou desejo>=20 com núcleo>=56, ou uau demonstrável com núcleo>=53)`;
}

export type ImpulseInput = Pick<Offer, 'discountPct' | 'sold'> &
  Partial<Pick<Offer, 'price' | 'commissionRate' | 'title'>>;

/**
 * Bônus impulso/uau (0–12) — pedido do Fábio 2026-12-14: compra por
 * impulso, achadinho efeito uau, diferenciado, muitas vendas e comissão
 * atrativa. SÓ sinais reais da API: preço (ticket de impulso), desconto,
 * vendas, commissionRate e termos do título. A API NÃO expõe vídeos da
 * Shopee nem nº de divulgadores — isso não é estimado nem inventado
 * (ver docs/criterio-selecao.md). Piso de qualidade inalterado.
 */
export function impulsePoints(offer: ImpulseInput): number {
  let pts = 0;
  // Faixa de ticket (2026-12-14): o bônus antigo premiava o MAIS barato
  // (≤R$30 = máximo) e encheu o canal de item de lojinha. Ticket de
  // achadinho diferenciado é R$25–90 (impulso com valor percebido);
  // 90–200 ainda é desejo; abaixo de R$25 só gadget diferenciado passa
  // no filtro e ganha pouco aqui.
  const price = offer.price ?? 0;
  if (price >= 25 && price <= 90) pts += 4;
  else if (price > 90 && price <= 200) pts += 3;
  else if (price > 200 && price <= 400) pts += 1;
  else if (price >= 15 && price < 25) pts += 1;
  if (offer.discountPct >= 50) pts += 3;
  else if (offer.discountPct >= 40) pts += 2;
  if (offer.sold >= 5000) pts += 3;
  else if (offer.sold >= 1000) pts += 2;
  const rate = offer.commissionRate ?? 0;
  if (rate >= 10) pts += 3;
  else if (rate >= 7) pts += 2;
  else if (rate >= 5) pts += 1;
  const title = (offer.title ?? '').toLowerCase();
  const hits = new Set(WOW_TERMS.filter((t) => title.includes(t)));
  pts += Math.min(3, hits.size);
  return Math.min(12, pts);
}

export interface ScoreBreakdown {
  // Componentes separados (ajustes prioritários 2026-12-21): cada
  // sinal entra uma vez. desejo 35 + prova 25 + comercial 25 +
  // frescor/risco 15, menos penalidades; aprendizado próprio ±5.
  desire: number; proof: number; commercial: number; freshnessRisk: number;
  learning: number;
  // Compatibilidade/leitura dos sinais originais redistribuídos.
  discount: number; commission: number; sold: number; rating: number;
  impulse: number; commodityPenalty: number; differential: number; batidoPenalty: number;
  verifiedDiscountPct: number; discountVerified: boolean;
  total: number;
}

export type ScoreInput = Pick<Offer, 'discountPct' | 'commission' | 'sold' | 'rating'> &
  Partial<Pick<Offer, 'price' | 'originalPrice' | 'commissionRate' | 'title' | 'firstSeenAt' | 'lastCheckedAt' | 'validated' | 'validatedTier' | 'videoCreators'>> &
  { priceHistory?: number[]; mechanismResult?: MechanismResult; nowIso?: string };

function ticketDesirePoints(price: number): number {
  if (price >= 25 && price <= 90) return 3;
  if (price > 90 && price <= 200) return 2;
  if (price > 200 && price <= 400) return 1;
  if (price >= 15 && price < 25) return 1;
  return 0;
}
function freshnessPoints(offer: ScoreInput): number {
  const at = Date.parse(offer.firstSeenAt ?? offer.lastCheckedAt ?? '');
  const now = offer.nowIso ? Date.parse(offer.nowIso) : Date.now();
  if (!Number.isFinite(at) || !Number.isFinite(now)) return 15;
  const ageH = Math.max(0, (now - at) / 3600000);
  if (ageH <= 24) return 15;
  if (ageH <= 48) return 11;
  if (ageH <= 72) return 6;
  return 0;
}
function learningPoints(result?: MechanismResult): number {
  if (!result) return 0;
  // Fase 4: calibração oficial já exige amostra mínima e shrinkage.
  if (typeof result.calibration === 'number' && ((result.orders ?? 0) > 0 || result.clicks > 0)) {
    return Math.max(-5, Math.min(5, result.calibration));
  }
  if (result.posts < 3) return 0;
  const conversions = (result.sales + result.entries) / result.posts;
  const clicks = result.clicks / result.posts;
  if (conversions >= 1 || clicks >= 20) return 5;
  if (conversions >= 0.3 || clicks >= 8) return 3;
  if (conversions === 0 && clicks < 2) return -5;
  return 0;
}

export function scoreBreakdown(offer: ScoreInput): ScoreBreakdown {
  const diff = differentialOf(offer);
  const titleCategories = diff.categories.filter((c) => c !== 'comercial').length;
  let desire = Math.min(35, [0,10,20,28,32][Math.min(4,titleCategories)] + ticketDesirePoints(offer.price ?? 0));
  // Auditoria 2026-12-23 (§9.4.4/P2): título sozinho mede SEO do
  // vendedor, não desejo. Sem NENHUM sinal externo (vendas >= 1.000,
  // comissão >= R$ 3, validação de referência ou divulgadores de
  // vídeo), o desejo fica limitado a 20 — categoria de título nenhuma
  // sustenta desejo alto sozinha.
  const hasExternalSignal = (offer.sold ?? 0) >= 1000 || (offer.commission ?? 0) >= 3 ||
    Boolean(offer.validated) || (offer.videoCreators !== undefined && offer.videoCreators > 0);
  if (!hasExternalSignal) desire = Math.min(desire, 20);
  const sold = Math.min(15, (Math.log10(Math.max(0, offer.sold) + 1) / Math.log10(10001)) * 15);
  const rating = offer.rating >= 4 ? Math.min(10, (offer.rating - 4) * 10) : 0;
  const externalProof = (offer.validatedTier === 'outlier' ? 10 : offer.validatedTier === 'recent' ? 5 : 0) + (offer.videoCreators !== undefined && offer.videoCreators > 0 && offer.videoCreators <= 5 ? 2 : 0);
  const proof = Math.min(25, sold + rating + externalProof);
  const discount = Math.min(15, (diff.verifiedDiscountPct / 70) * 15);
  const commission = Math.min(10, Math.log10(Math.max(0, offer.commission) + 1) * 10);
  const commercial = Math.min(25, discount + commission);
  const freshnessRisk = freshnessPoints(offer);
  const learning = learningPoints(offer.mechanismResult);
  const commodityPenalty = isCommodityTitle(offer.title) ? 25 : 0;
  const batidoPenalty = diff.penalty;
  // Auditoria 2026-12-23 (§9.4.3/P1): FRESCOR FORA DO SCORE. Novidade
  // não é qualidade: freshnessRisk continua calculado e reportado
  // (desempate de ordenação da fila), mas NÃO soma no total. Um score
  // só decide: desejo + prova + comercial + aprendizado − penalidades,
  // reescalado de 85 para a escala 0–100 (o piso original de 60 segue
  // valendo na mesma escala de sempre).
  const coreTotal = desire + proof + commercial + learning - commodityPenalty - batidoPenalty;
  const total = Math.round(Math.max(0, Math.min(100, (coreTotal / 85) * 100)));
  return {
    desire, proof, commercial, freshnessRisk, learning,
    discount, commission, sold, rating,
    impulse: ticketDesirePoints(offer.price ?? 0),
    commodityPenalty, differential: diff.points, batidoPenalty,
    verifiedDiscountPct: diff.verifiedDiscountPct, discountVerified: diff.discountVerified,
    total,
  };
}

/** Score 0–100 de uma oferta. Função pura. */
export function scoreOffer(offer: ScoreInput): number {
  return scoreBreakdown(offer).total;
}

/** A oferta atinge o limiar mínimo para entrar na fila? */
export function passesScore(offer: ScoreInput, minScore = MIN_SCORE_DEFAULT): boolean {
  return scoreOffer(offer) >= minScore;
}
