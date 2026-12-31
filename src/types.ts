/**
 * Tipos do motor do piloto Shopee → Telegram (Fase 1).
 * Contrato partilhado com o agente de Telegram/operações e com os testes.
 * Não alterar a forma destes tipos sem alinhar com os dois.
 */

export type DiscoveryLane = 'core' | 'validated' | 'occasion';
/** 'provavel' = zona provável-bom da auditoria 2026-12-23 (§9.2):
 * identificação provável >= 50 + termo distintivo + performance
 * outlier — carona com pisos reduzidos e teto próprio de 1/dia. */
export type ValidatedTier = 'outlier' | 'recent' | 'adjacent' | 'provavel';
export type DiscoverySource = 'shopee-api' | 'reference-profile' | 'shopee-videos' | 'manual' | 'tiktok' | 'telegram-public' | 'google-trends' | 'pinterest' | 'tiktok-creative-center';
export interface ScoreComponents { desire:number; proof:number; commercial:number; freshnessRisk:number; learning:number; total:number }
import type { DisseminationAnalysis, RadarObservation } from './radar.js';
import type { CompetitionAssessment, MetaAdAssessment } from './shoradar.js';
import type { IdentificationAssessment, ListingComparison } from './identification.js';
import type { OpportunityAssessment } from './opportunity.js';
import type { ExpansionPlatform, ExpansionSignalAssessment, ExpansionSourcePerformance, ExpansionSourceStatus } from './expansion.js';
export interface MechanismResult { posts:number; clicks:number; entries:number; sales:number; commission:number; orders?:number; completedOrders?:number; pendingOrders?:number; cancelledOrders?:number; unpaidOrders?:number; estimatedCommission?:number; approvedCommission?:number; refundAmount?:number; calibration?:number; lastPostedAt?:string; updatedAt?:string }
export type ResultAttribution='direct-item'|'subid-chain'|'aggregate-only';
export interface ConversionResultRecord { key:string; conversionHash?:string; orderHash?:string; source:string; attribution:ResultAttribution; status:string; purchaseAt?:string; clickAt?:string; itemId?:string; itemName?:string; shopId?:string; shopName?:string; mechanism?:string; category?:string; sourceProfile?:string; channel?:string; subIds:string[]; qty:number; itemPrice?:number; estimatedCommission?:number; approvedCommission?:number; netCommission?:number; contentType?:string; refundAmount?:number; attributionType?:string; validationId?:string; importedAt:string; updatedAt:string }
export interface ClickResultRecord { key:string; source:string; attribution:ResultAttribution; clickAt?:string; itemId?:string; itemName?:string; shopId?:string; shopName?:string; mechanism?:string; category?:string; sourceProfile?:string; channel?:string; subIds:string[]; clicks:number; importedAt:string; updatedAt:string }
export interface ResultAggregate { key:string; posts:number; clicks:number; orders:number; completedOrders:number; pendingOrders:number; cancelledOrders:number; unpaidOrders:number; qty:number; estimatedCommission:number; approvedCommission:number; refundAmount:number; directOrders:number; indirectOrders:number; conversionRate?:number; cancellationRate?:number; calibration:number; samplePosts:number; sampleClicks:number; sampleOrders:number; lastPostedAt?:string; updatedAt?:string }
export interface ResultImportRecord { id:string; source:string; rows:number; inserted:number; updated:number; skipped:number; direct:number; subidChain:number; aggregateOnly:number; periodStart?:string; periodEnd?:string; checksum:string; importedAt:string }

/** Uma oferta de produto Shopee pronta para entrar na fila. */
export interface Offer {
  id: string;
  source: 'shopee';
  itemId: string;
  title: string;
  imageUrl: string;
  /** Preço atual em BRL. */
  price: number;
  /** Preço "de" (antes do desconto) em BRL. */
  originalPrice: number;
  /** Desconto em % (0–100). */
  discountPct: number;
  /** Avaliação 0–5. */
  rating: number;
  /** Unidades vendidas (histórico). */
  sold: number;
  /** Taxa de comissão em % (ex.: 10 = 10%). */
  commissionRate: number;
  /** Comissão estimada em BRL por venda. */
  commission: number;
  /** URL de afiliado (link longo, com a tag do Fábio). */
  affiliateUrl: string;
  /** Link curto gerado pela Shopee (opcional). */
  shortUrl?: string;
  /** Palavra-chave que originou a oferta. */
  keyword: string;
  category: string;
  /** Score 0–100 (ver src/scoring.ts). */
  score: number;
  firstSeenAt: string; // ISO
  lastPrice: number;
  lastCheckedAt: string; // ISO
  postedAt?: string; // ISO
  /** Origem detalhada: 'api' (Open API) ou 'manual' (link colado). */
  sourceDetail?: 'api' | 'manual';
  /** Produto validado por perfil grande: nota/vendas não travam a carona. */
  validated?: boolean;
  /**
   * Exceção dos nichos profundos (Fábio, 2026-12-24): item aprovado com
   * desconto 15–19% por prova forte (500+ vendas, nota ≥ piso). Guarda o
   * registro da exceção aplicada, para auditoria no estado/fila.
   */
  deepNicheException?: string;
  /** Camada da carona: outlier fiel, recente fiel ou adjacente comum. */
  validatedTier?: ValidatedTier;
  /** Plays externos informados na carona (prova, nunca inventado). */
  validatedPlays?: number;
  validatedComments?: number;
  /** Veio de perfil grande monitorado (curadoria apurada = sinal prévio). */
  validatedCuratedProfile?: boolean;
  /** Recência/impulso: publicação, snapshot atual/anterior e velocidades. */
  referencePublishedAt?: string;
  referenceSnapshotAt?: string;
  referencePreviousPlays?: number;
  referencePreviousComments?: number;
  referencePreviousSnapshotAt?: string;
  validatedAgeHours?: number;
  validatedPlaysPerHour?: number;
  validatedCommentsPerHour?: number;
  validatedIntervalPlaysPerHour?: number;
  validatedIntervalCommentsPerHour?: number;
  /** >1 acelera, <1 esfria (velocidade do intervalo / velocidade anterior). */
  validatedImpulseRatio?: number;
  validatedMomentumScore?: number;
  /** Entrada do inbox que originou esta carona (id + productKey):
   * amarra exceções aprovadas por Fábio a UMA entrada específica,
   * sem vazar para outros produtos/entradas (ex.: exceção de piso
   * de preço do LED de tubo, 2026-12-25). */
  validatedEntryId?: string;
  validatedProductKey?: string;
  radarSourceScore?: number;
  radarSourceRole?: string;
  radarCommentIntentScore?: number;
  radarPurchaseIntentRate?: number;
  radarDissemination?: DisseminationAnalysis;
  /** ShôRadar (2026-12-23): concorrência/saturação medida por produto/mecanismo. */
  competition?: CompetitionAssessment;
  /** ShôRadar (2026-12-23): tempo no ar de anúncio Meta como validação quantificada. */
  metaAdSignal?: MetaAdAssessment;
  identification?: IdentificationAssessment;
  listingComparison?: ListingComparison;
  /** Radar fase 3: motor de oportunidade A–E (agrega, não substitui score/pisos). */
  opportunity?: OpportunityAssessment;
  referenceProfile?: string;
  referencePostUrl?: string;
  fidelity?: { form: boolean; mechanism: boolean; imageDescription: boolean };
  discoverySource?: DiscoverySource;
  expansionSourceId?: string;
  expansionPlatform?: ExpansionPlatform;
  expansionSourceStatus?: ExpansionSourceStatus;
  expansionNeed?: string;
  expansionSignal?: ExpansionSignalAssessment;
  /** Shopee Vídeos: só quando visível/verificável na coleta. */
  videoDemonstrated?: boolean;
  videoSales?: number;
  videoCreators?: number;
  /** Cota de descoberta 70/20/10. */
  discoveryLane?: DiscoveryLane;
  /** Score separado desejo/prova/comercial/frescor-risco. */
  scoreComponents?: ScoreComponents;
  /** Nome da loja, quando a API devolve (shopName). Prova real, nunca inventado. */
  shopName?: string;
  /** Fase 4: Sub IDs explícitos da cadeia fonte→produto→canal. */
  subIds?: string[];
  /** Dados reais de anúncio superior; ausente = API/coleta não expôs. */
  shopId?: string;
  shopType?: string;
  sellerRating?: number;
  sellerCommissionRate?: number;
  shopeeCommissionRate?: number;
  shippingFee?: number;
  deliveryDaysMin?: number;
  deliveryDaysMax?: number;
  stock?: number;
  variantsCount?: number;
  variantPriceMin?: number;
  variantPriceMax?: number;
  presentationScore?: number;
  offerPeriodStart?: string;
  offerPeriodEnd?: string;
  /**
   * Código de cupom SOMENTE se a API um dia devolver campo real de
   * voucher/coupon. Hoje a Shopee Affiliate Open API NÃO expõe cupom
   * (ver docs/cupons-shopee.md) — campo ausente = post sem menção a cupom.
   */
  couponCode?: string;
  /** Rótulo do cupom vindo da API (ex.: valor/condição), se existir. */
  couponLabel?: string;
}

/** Oferta parcial do modo manual: preço/desconto ainda não validados. */
export interface ManualOfferInput {
  url: string;
  keyword?: string;
  category?: string;
  title?: string;
}

/** Registro de um item já postado no Telegram. */
export interface PostedRecord {
  postedAt: string; // ISO
  /** message_id no canal Telegram (apagar/curar depois sem caçar log). */
  telegramMessageId?: number;
  price: number;
  title?: string;
  category?: string;
  mechanism?: string;
  broadCategory?: string;
  discoveryLane?: DiscoveryLane;
  validatedTier?: ValidatedTier;
  referenceProfile?: string;
  referencePostUrl?: string;
  referencePublishedAt?: string;
  referenceSnapshotAt?: string;
  validatedAgeHours?: number;
  validatedPlaysPerHour?: number;
  validatedCommentsPerHour?: number;
  validatedImpulseRatio?: number;
  validatedMomentumScore?: number;
  radarSourceScore?: number;
  radarSourceRole?: string;
  radarCommentIntentScore?: number;
  radarPurchaseIntentRate?: number;
  radarDissemination?: DisseminationAnalysis;
  competition?: CompetitionAssessment;
  metaAdSignal?: MetaAdAssessment;
  identification?: IdentificationAssessment;
  listingComparison?: ListingComparison;
  opportunity?: OpportunityAssessment;
  discoverySource?: DiscoverySource;
  expansionSourceId?: string;
  expansionPlatform?: ExpansionPlatform;
  expansionSourceStatus?: ExpansionSourceStatus;
  expansionNeed?: string;
  expansionSignal?: ExpansionSignalAssessment;
  scoreComponents?: ScoreComponents;
  shopName?: string;
  shopId?: string;
  channel?: string;
  subIds?: string[];
  shortUrl?: string;
  /**
   * Snapshot da oferta no momento do post (desde 2026-12-11), para a
   * página de pacotes do WhatsApp mostrar as ofertas JÁ postadas no
   * Telegram — prontas para o Fábio encaminhar ao grupo. Antes a página
   * mostrava a fila, e os cartões ficavam parados nela por horas ("não
   * tem nada novo", Fábio em 2026-12-11). Registros antigos sem snapshot
   * são ignorados pela página.
   */
  imageUrl?: string;
  affiliateUrl?: string;
  originalPrice?: number;
  discountPct?: number;
  rating?: number;
  sold?: number;
}

/** Estado persistente em data/state.json. */
export interface PilotState {
  /**
   * Itens já postados: itemId -> PostedRecord.
   * `title` é opcional para compatibilidade retroativa: estados antigos
   * sem título continuam carregando (o dedup por título só ignora esses).
   * `category` (desde 2026-12-10) alimenta a regra de diversidade: no
   * máximo 2 posts da mesma categoria por dia. Estados antigos sem
   * categoria contam como '' e são ignorados pela contagem.
   */
  posted: Record<string, PostedRecord>;
  /**
   * Lápides de registros removidos de `posted` (itemId -> remoção).
   * OBRIGATÓRIO para a remoção ser permanente: o merge de persistência
   * (scripts/merge-state.mjs) une `posted` por itemId e, sem a lápide,
   * um ciclo que partiu de um checkout anterior à remoção RESSUSCITA o
   * registro — foi o que devolveu as msgs 264/265/266 ao estado em
   * 2026-12-31 (commit 3322169, 3 min após a remoção 0afd4fa).
   * `loadState` descarta postado com lápide de removedAt >= postedAt e
   * `markPosted` limpa a lápide quando o item é postado de novo
   * (postedAt mais novo que a remoção = post legítimo novo).
   */
  removedPosted?: Record<string, { removedAt: string; telegramMessageId?: number; reason?: string }>;
  queue: Offer[];
  failures: number;
  paused: boolean;
  postsToday: { date: string; count: number };
  lastRunAt: string | null;
  priceHistory: Record<string, { price: number; at: string }[]>;
  /**
   * Próximo instante em que um post é permitido (ISO), sorteado 25–45 min
   * após o último post. Null = sem restrição de intervalo.
   * Estados antigos sem o campo continuam carregando (equivale a null).
   */
  nextPostAfter: string | null;
  /**
   * Inscritos do canal na última checagem do ciclo (getChatMemberCount).
   * Opcional: estados antigos sem o campo continuam carregando.
   */
  channelMembers?: { count: number; checkedAt: string };
  /**
   * Histórico de inscritos para medição por ENTRADA real (2026-12-14,
   * modelo dos grandes): uma entrada por MUDANÇA de contagem, com o
   * delta em relação à leitura anterior. Permite julgar campanha por
   * entrada no canal, não por clique/conversa. Cap de 500 registros.
   */
  channelMembersHistory?: { count: number; checkedAt: string; delta: number }[];
  /** Resultado próprio agregado por mecanismo para aprendizado. */
  mechanismResults?: Record<string, MechanismResult>;
  /** Radar fase 1: observações sociais por productKey/mecanismo. */
  radarObservations?: Record<string, RadarObservation[]>;
  /** Radar fase 4: resultado oficial normalizado, IDs só em hash. */
  conversionResults?: Record<string, ConversionResultRecord>;
  clickResults?: Record<string, ClickResultRecord>;
  resultImports?: Record<string, ResultImportRecord>;
  resultAggregates?: { mechanism:Record<string,ResultAggregate>; category:Record<string,ResultAggregate>; source:Record<string,ResultAggregate>; channel:Record<string,ResultAggregate>; product:Record<string,ResultAggregate>; listing:Record<string,ResultAggregate> };
  lastResultImportAt?: string;
  /** Radar fase 5: desempenho observado das fontes candidatas. */
  expansionSourcePerformance?: Record<string, ExpansionSourcePerformance>;
}

/**
 * Cliente Shopee mínimo que o ciclo precisa (interface estrutural):
 * o ShopeeClient real a satisfaz; testes injetam um mock — nunca rede.
 */
export interface ShopeeClientLike {
  searchOffers(keyword: string, page?: number, limit?: number): Promise<Offer[]>;
  getOffer(itemId: string, keyword?: string): Promise<Offer | null>;
  generateShortLink(url: string, keyword?: string, subIds?: string[]): Promise<string>;
}

/** Sender injetável: o agente de Telegram implementa o envio real.
 *  O motor nunca chama a API do Telegram diretamente.
 *  `opts.priceDropFrom`: preço anterior real, quando o post é um repost
 *  por queda de preço — o sender usa a mensagem de queda, não a normal. */
export type OfferSender = (offer: Offer, opts?: { priceDropFrom?: number }) => Promise<number | void>;

/** Opções do ciclo (src/run.ts). */
export interface RunCycleOptions {
  /** Força um único ciclo e sai (modo CLI). */
  once?: boolean;
  /** Se true, apenas loga o que seria postado; nunca envia. */
  dryRun?: boolean;
  /** Sender opcional (injetado pelo agente de Telegram). */
  sender?: OfferSender;
  /** Keyword forçada (ignora o rodízio); útil para testes. */
  keyword?: string;
  /** Caminho alternativo do state.json (testes). */
  statePath?: string;
  /** Caminho alternativo do keywords.json (testes). */
  keywordsPath?: string;
  /** Caminho alternativo do manual-links.json (testes). */
  manualLinksPath?: string;
  /** Caminho alternativo do inbox de carona (testes). */
  inboxPath?: string;
  /** Logger injetável (testes). Default: console. */
  log?: (msg: string) => void;
  /** Config injetável (testes). Default: a config do processo. */
  cfg?: import('./config.js').PilotConfig;
  /** Cliente Shopee injetável (testes: mock, nunca rede). Default: ShopeeClient real. */
  client?: ShopeeClientLike;
  /** "Agora" injetável (testes: relógio simulado). Default: new Date(). */
  now?: Date;
  /** Alerta de pausa automática injetável (testes). Default: sendText aos admins. */
  alertSender?: (adminId: string, text: string) => Promise<void>;
}

/** Resultado de um ciclo, para logs e para o dashboard. */
export interface RunCycleResult {
  keyword: string;
  found: number;
  filtered: number;
  queued: number;
  posted: number;
  discarded: number;
  dryRun: boolean;
  paused: boolean;
  failures: number;
  at: string;
}
