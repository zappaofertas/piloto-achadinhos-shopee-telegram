/**
 * Dedup de ofertas — funções puras, testáveis, sem I/O.
 *
 * Regra anti-repetição ENRIJECIDA (Fábio, 2026-12-14 — o mixer elétrico
 * saiu às 14:18 e de novo às 16:24 com outro itemId e título quase igual;
 * a regra antiga, Jaccard >= 0,8, deixou passar porque palavras de
 * marketing diluem o título: Jaccard dos dois mixers era só ~0,58):
 *
 * 1. Mesmo itemId postado nos últimos 30 dias -> bloqueado.
 * 2. Título com similaridade forte de TOKENS CENTRAIS a um título
 *    postado nos últimos 30 dias OU presente na fila -> bloqueado.
 *    Similaridade central = |interseção| / min(|A|, |B|) sobre os
 *    tokens centrais (sem stopwords, sem enchimento de marketing tipo
 *    "portátil/recarregável/premium", com radical leve: plural e
 *    gênero neutralizados). Limiar 0,6 com pelo menos 3 tokens
 *    centrais em comum — bem mais rígido que o Jaccard 0,8 anterior:
 *    os dois mixers têm 7 tokens centrais em comum em 8 = 0,875.
 *
 * Vale na seleção (contra postados + fila + lote do ciclo), na fila
 * (enqueue/pruneDuplicateQueue) e na trava pré-envio do run.ts.
 *
 * ANTI-REPETIÇÃO TOTAL (Fábio, 2026-12-21 — braços musculosos pet
 * postados 2x no mesmo dia com item/loja/keyword diferentes):
 * fingerprint de MECANISMO normalizado (sinônimos), tetos mecanismo
 * 1/dia e 3/7d, categoria ampla 3/dia e 20% das últimas 40, fila
 * 1/mecanismo e 8/ampla. Validado fura fila/intervalo, NUNCA
 * anti-repetição/teto/cooldown. Repost por preço não tem isenção
 * de mecanismo/categoria.
 *
 * MEMÓRIA DE 30 DIAS (Fábio, 2026-12-31 — regra 29 do AGENTS.md:
 * "Aplique, salve e não se esqueça mais"): a janela de dedup era de
 * 7 dias exatos e as 3 postagens de 31/12 repetiram as de 24/12
 * vencendo a janela por minutos/horas — espelho LED de carro (msg
 * 264 = mesmo produto/título da msg 236), lixeira com sensor (msg
 * 265 = mecanismo da msg 237) e fita LED RGB (msg 266 = mecanismo/
 * categoria da msg 241). As 3 foram apagadas do canal. Regra
 * permanente: título idêntico/altamente similar OU mesmo mecanismo
 * normalizado já postado dentro de 30 dias é BLOQUEIO DURO de
 * repostagem, qualquer que seja o itemId, a loja ou o preço — queda
 * de preço nunca justifica repost. Os tetos de frequência (1/dia,
 * gap 48h, 3/7d) limitam o RITMO dentro da janela; NÃO substituem
 * a memória de 30 dias (ver MECHANISM_MEMORY_DAYS).
 */
import type { Offer, PilotState } from './types.js';

/** Itens retirados por ordem de Fábio em 21/12: nunca reentrar nem exibir.
 * Correção 21/12: Fábio nunca mandou bloquear por ticket/desconto;
 * jogo de panelas e air fryer restaurados à fila. Não inventar regra. */
export const BLOCKED_ITEM_IDS = new Set(['51517909358', '19897976088', '23798745371', '58203875940']);

const STOPWORDS = new Set([
  'de', 'do', 'da', 'dos', 'das', 'em', 'com', 'para', 'por', 'e', 'o', 'a',
  'os', 'as', 'um', 'uma', 'uns', 'umas', 'no', 'na', 'nos', 'nas', 'se',
  'ao', 'aos', 'que', 'kit', 'novo', 'nova', 'original',
]);

/**
 * Enchimento de marketing: não identifica o produto e só dilui a
 * similaridade (foi o que deixou o segundo mixer passar). Fora dos
 * tokens centrais.
 */
const GENERIC_TOKENS = new Set([
  'portatil', 'recarregavel', 'premium', 'qualidade', 'multiuso',
  'pratico', 'pratica', 'transparente', 'variedade', 'mega', 'super',
  'profissional', 'universal', 'ajustavel', 'dobravel', 'automatico',
  'automatica', 'inteligente', 'moderno', 'moderna', 'luxo', 'top',
  'melhor', 'promocao', 'oferta', 'desconto', 'barato', 'grande',
  'pequeno', 'pequena', 'mini', 'cores', 'cor',
]);

/** Normaliza um título em tokens: minúsculas, sem acentos/pontuação. */
export function normalizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Radical leve: neutraliza plural e gênero (bolsas->bols, elétrico/a->eletric). */
function stem(token: string): string {
  let t = token;
  if (t.length > 4 && t.endsWith('s')) t = t.slice(0, -1);
  if (t.length > 5 && (t.endsWith('a') || t.endsWith('o'))) t = t.slice(0, -1);
  return t;
}

/**
 * Tokens centrais do título: os que identificam o produto, sem
 * stopwords, sem enchimento de marketing, sem números puros e com
 * radical leve. Ex.: os dois mixers de 2026-12-14 compartilham
 * batedor/misturador/mixer/eletric/leite/cafe/ovo.
 */
export function coreTitleTokens(title: string): string[] {
  const seen = new Set<string>();
  for (const raw of normalizeTitle(title)) {
    if (/^\d+$/.test(raw)) continue;
    if (GENERIC_TOKENS.has(raw)) continue;
    seen.add(stem(raw));
  }
  return [...seen];
}

/** Similaridade de Jaccard entre dois conjuntos de tokens (0–1). */
export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const t of setA) if (setB.has(t)) intersection++;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Similaridade forte entre dois títulos (0–1): fração dos tokens
 * centrais do título mais curto que aparece no outro (overlap
 * coefficient). Título curto contido num longo = mesmo produto.
 */
export function titleSimilarity(titleA: string, titleB: string): number {
  const a = coreTitleTokens(titleA);
  const b = coreTitleTokens(titleB);
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let intersection = 0;
  for (const t of a) if (setB.has(t)) intersection++;
  return intersection / Math.min(a.length, b.length);
}

/** Nº de tokens centrais em comum entre dois títulos. */
export function commonCoreTokens(titleA: string, titleB: string): number {
  const setB = new Set(coreTitleTokens(titleB));
  return coreTitleTokens(titleA).filter((t) => setB.has(t)).length;
}

/**
 * Limiar da similaridade central. 0,6 = 60% dos tokens centrais do
 * título mais curto em comum (com >= 3 em comum) já é o mesmo produto.
 * Mais rígido que o Jaccard 0,8 anterior, que o mixer repetido furou.
 */
export const TITLE_SIMILARITY_THRESHOLD = 0.6;
export const MIN_COMMON_CORE_TOKENS = 3;
/**
 * Janela de memória do dedup (itemId e título): 30 dias desde
 * 2026-12-31 (regra 29 do AGENTS.md). Era 7 até 2026-12-30 — e foi
 * esse vencimento que deixou as msgs 264/265/266 repetirem 24/12.
 */
export const DEFAULT_DEDUP_DAYS = 30;

/** Os dois títulos são o mesmo produto pela regra enrijecida? */
export function isSimilarTitle(
  titleA: string,
  titleB: string,
  threshold = TITLE_SIMILARITY_THRESHOLD,
): boolean {
  return (
    commonCoreTokens(titleA, titleB) >= MIN_COMMON_CORE_TOKENS &&
    titleSimilarity(titleA, titleB) >= threshold
  );
}

/** O itemId já foi postado dentro da janela de dedup? */
export function isDuplicateById(
  itemId: string,
  state: PilotState,
  dedupDays = DEFAULT_DEDUP_DAYS,
  now = new Date(),
): boolean {
  const entry = state.posted[itemId];
  if (!entry) return false;
  const postedAt = new Date(entry.postedAt).getTime();
  if (Number.isNaN(postedAt)) return false;
  const ageMs = now.getTime() - postedAt;
  return ageMs >= 0 && ageMs < dedupDays * 24 * 60 * 60 * 1000;
}

/**
 * O título é similar demais a um título já postado (e ainda dentro da
 * janela de dedup)? `postedTitles` = títulos dos itens em state.posted
 * e/ou da fila (fila entra com postedAt = agora: nunca expira).
 */
export function isDuplicateByTitle(
  title: string,
  postedTitles: { title: string; postedAt: string }[],
  dedupDays = DEFAULT_DEDUP_DAYS,
  threshold = TITLE_SIMILARITY_THRESHOLD,
  now = new Date(),
): boolean {
  const cutoff = now.getTime() - dedupDays * 24 * 60 * 60 * 1000;
  for (const p of postedTitles) {
    const t = new Date(p.postedAt).getTime();
    if (Number.isNaN(t) || t < cutoff) continue;
    if (isSimilarTitle(title, p.title, threshold)) return true;
  }
  return false;
}


export interface MechanismInput { title?: string; category?: string; keyword?: string }
const MECHANISM_RULES: [RegExp, string][] = [
  [/descascador.*abacaxi|abacaxi.*espiral/, 'descascador-abacaxi'],
  [/espremedor.*alho.*tambor|tambor.*alho/, 'espremedor-alho-tambor'],
  [/cortina.*pia.*antimofo|cortina.*pia/, 'cortina-pia'],
  [/porta[- ]?ovos.*(andar|rolante|geladeira)/, 'porta-ovos-andares'],
  [/raquete.*(mosquito|inseto).*dobravel|raquete.*uv/, 'raquete-mosquito'],
  [/varal.*(chao|dobravel|3 andares)/, 'varal-dobravel'],
  [/capa.*celular.*impermeavel|bolsa.*celular.*agua/, 'capa-celular-impermeavel'],
  // Família barraca UNIFICADA (auditoria 2026-12-30): camping e praia
  // automática eram mecanismos distintos ('barraca-camping' ×
  // 'barraca-praia-automatica') e postaram 2× no mesmo dia (30/12,
  // 24 min de intervalo) sem disparar teto nem cooldown de 48h — o
  // mesmo padrão reclamado em 23/12 e registrado em 24/12. Barraca é
  // UM mecanismo só: teto 1/dia, 3/7d e cooldown de 48h valem para a
  // família inteira.
  [/barraca.*praia.*automatica|tenda.*praia.*automatica/, 'barraca'],
  // Taxonomia anti-'outros' (auditoria 2026-12-24, Fábio: "está
  // repetindo ofertas e caindo nas commodities"): 17 das últimas 40
  // postagens caíam em 'outros' — sem mecanismo, escapavam de teto,
  // cooldown e família. Cada mecanismo que POSTOU ganha regra própria.
  [/barraca|tenda.*camping/, 'barraca'],
  // Piscina estrutural e desincrustante (correção inbox 2026-12-30):
  // sem regra própria, a piscina validada caía em 'outros' e o teto
  // de fila de 'outros' (2) a bloqueou em 26/12; o desincrustante
  // dividia o mesmo balde genérico. Mecanismo próprio para os dois —
  // tetos, cooldown e família passam a valer por mecanismo real.
  [/piscina.*(estrutural|armacao|desmontavel)/, 'piscina-estrutural'],
  [/desincrustante/, 'desincrustante'],
  // Subdivisão projetor (2026-12-24, referência enviada pelo Fábio —
  // carrossel @achadinhosda.manaa 09/12, CTA "PROJETOR"): projetor
  // INTERATIVO de chão (jogo/movimento/fitness projetado no piso, a
  // pessoa JOGA sobre a projeção) é mecanismo DIFERENTE do projetor de
  // ambiente (estrelas/galáxia/natalino — luz decorativa passiva, já
  // postado em 23/12). Função, público e categoria ampla distintos —
  // mesmo critério que separou caneta-3d (popcorn) do marca-texto.
  // NÃO é isenção: o cooldown de 48h (MECHANISM_MIN_GAP_HOURS), o teto
  // 1/dia e 3/7d e os tetos de fila valem INTEGRALMENTE dentro de cada
  // sub-mecanismo; a regra genérica abaixo segue colapsando todo
  // projetor de ambiente/estrelas num mecanismo só.
  [/projetor.*(interativo|jogos|chao|piso|fitness|movimento|volei|futebol)|(tapete|interativo|jogos).*(projetor|projecao)/, 'projetor-interativo'],
  [/projetor/, 'projetor'],
  [/mop|rodo.*(magico|giratorio)/, 'mop-giratorio'],
  [/ducha higienica/, 'ducha-higienica'],
  [/mini maquina de lavar|maquina de lavar.*(dobravel|portatil)|lavadora portatil/, 'mini-lavadora'],
  [/limpador a vapor|limpador.*vapor/, 'limpador-vapor'],
  [/fogareiro|fogao a gas.*camping/, 'fogareiro-camping'],
  [/mochila/, 'mochila'],
  [/termometro/, 'termometro'],
  [/para[- ]?sol (automotivo|.*carro)/, 'para-sol-automotivo'],
  [/secador.*sapatos|aquecedor.*sapatos/, 'secador-sapatos'],
  [/cama pet|cama.*(cachorro|gato)/, 'cama-pet'],
  [/moto ?serra/, 'motosserra'],
  [/bomba.*aquario|bombinha de agua/, 'bomba-aquario'],
  [/bermuda|short.*(esportivo|masculino)/, 'roupa-esportiva'],
  [/bomba.*inflar|inflador.*eletrico/, 'bomba-inflar'],
  [/colchao inflavel/, 'colchao-inflavel'],
  [/escova.*vapor.*pet|escova.*pet.*vapor/, 'escova-vapor-pet'],
  [/pipoqueira|maquina.*pipoca/, 'pipoqueira'],
  [/acendedor.*churrasqueira|acendedor.*carvao/, 'acendedor-churrasqueira'],
  [/saca[- ]?rolhas.*eletrico|abridor.*vinho.*eletrico/, 'saca-rolhas-eletrico'],
  [/peneira.*tapioca/, 'peneira-tapioca'],
  [/mop.*agua separada|mop.*separa.*agua/, 'mop-agua-separada'],
  [/limpador.*cravos|removedor.*cravos/, 'limpador-cravos'],
  [/camera.*(wifi|seguranca|giratoria|360)|camera ip/, 'camera-seguranca'],
  [/lixeira.*sensor|lixeira.*automatica/, 'lixeira-sensor'],
  [/lanterna/, 'lanterna'],
  [/irrigador oral/, 'irrigador-oral'],
  [/depilador/, 'depilador'],
  // Família cabelo/barba (auditoria 2026-12-23 §9.5): os dois Kemei de
  // 22/12 viraram slugs diferentes e postaram 2x no mesmo dia. Toda a
  // família colapsa num mecanismo só, com teto próprio.
  [/maquina.*(cortar cabelo|barbear)|cortador.*cabelo|aparador.*(barba|pelos)|barbeador|aparador eletrico/, 'cabelo-barba'],
  [/escova secadora|secadora.*cabelo/, 'escova-secadora'],
  [/modelador.*cachos|cacheador automatico/, 'modelador-cachos'],
  [/compressor.*(pneu|ar portatil)|calibrador.*pneu/, 'compressor-pneu'],
  [/lavadora.*alta pressao|lavadora.*pressao portatil/, 'lavadora-pressao'],
  [/furadeira|parafusadeira/, 'furadeira-parafusadeira'],
  [/trena laser|medidor.*laser/, 'trena-laser'],
  [/tomada inteligente|interruptor inteligente/, 'casa-inteligente'],
  [/fechadura digital/, 'fechadura-digital'],
  [/campainha.*(video|wifi)/, 'campainha-video'],
  [/maquina.*algodao doce/, 'maquina-algodao-doce'],
  [/crepeira/, 'crepeira'],
  [/grill eletrico|churrasqueira eletrica/, 'grill-eletrico'],
  [/cafeteira/, 'cafeteira'],
  [/moedor.*cafe/, 'moedor-cafe'],
  [/espumador.*leite/, 'espumador-leite'],
  [/abridor.*lata.*eletrico/, 'abridor-eletrico'],
  [/ralador giratorio/, 'ralador-giratorio'],
  [/balanca.*cozinha/, 'balanca-cozinha'],
  [/lousa magica|tablet.*desenho.*lcd/, 'lousa-magica'],
  [/bolhas.*sabao|pistola.*bolhas/, 'bolhas-sabao'],
  [/bolsa.*praia.*(termic|impermeavel)|sacola.*piscina.*termic/, 'bolsa-praia-termica'],
  [/mosquiteiro.*(dobravel|portatil|retravel|retratil)/, 'mosquiteiro-dobravel'],
  [/stop mofo|anti[- ]?mofo|mata mofo/, 'anti-mofo'],
  [/rocadeira|aparador.*grama|cortador.*grama.*eletrico/, 'rocadeira-eletrica'],
  // Referências 21/12 (12 perfis): mecanismos validados/minerados com
  // fingerprint próprio antes de entrar na busca — sem cair em
  // brinquedo-pet/led/fone genéricos nem furar anti-repetição.
  [/pato.*pelucia|pelucia.*pato/, 'pato-pelucia-pet'],
  [/almofada giratoria|assento giratorio.*(carro|idoso)/, 'almofada-giratoria'],
  [/capa.*(tenis|sapato).*(chuva|impermeavel|silicone)|protetor.*tenis.*chuva/, 'capa-tenis-chuva'],
  [/cinto termico.*(colica|menstrual)|faixa termica.*colica/, 'cinto-termico-colica'],
  [/bide portatil|ducha higienica portatil/, 'bide-portatil'],
  [/protetor auricular.*(pet|cachorro)|abafador.*(pet|cachorro).*fogos/, 'protetor-auricular-pet'],
  [/colher medidora digital|colher.*balanca digital/, 'colher-medidora-digital'],
  [/porta sanfonada/, 'porta-sanfonada'],
  [/construcao magnetico|blocos magneticos/, 'brinquedo-construcao-magnetico'],
  [/escova.*pelos.*pet|luva.*escova.*pet/, 'escova-pet'],
  [/tapete gelado.*pet/, 'tapete-pet'],
  [/cortador.*unha.*pet/, 'cortador-unha-pet'],
  [/secador.*pet/, 'secador-pet'],
  [/aspirador nasal/, 'aspirador-nasal'],
  [/massageador.*olhos/, 'massageador-olhos'],
  [/aquecedor.*pes|palmilha aquecida/, 'aquecedor-pes'],
  [/tenis.*led/, 'tenis-led'],
  [/espelho.*led/, 'espelho-led'],
  [/globo levitante/, 'globo-levitante'],
  [/fonte.*chocolate/, 'fonte-chocolate'],
  // Impressora inkjet DE MÃO (jato de tinta que imprime em qualquer
  // superfície — referência @gabienaomi_br 24/12) é mecanismo próprio:
  // NÃO é a mini impressora térmica de etiquetas (mecanismo diferente,
  // público diferente). Sem esta regra ela caía em 'outros' e a fila
  // cheia de 'outros' bloqueava os 7 fiéis do ciclo dedicado
  // (run 51636584900: Rejeições fila=7).
  [/impressora.*(inkjet|jato de tinta)|inkjet|handheld inkjet/, 'impressora-inkjet-mao'],
  [/mini impressora|impressora termica/, 'mini-impressora'],
  [/caneta 3d/, 'caneta-3d'],
  [/bracos? musculosos?/, 'bracos-musculosos-pet'],
  [/smart ?watch|relogio inteligente/, 'smartwatch'],
  // Taxonomia completa (2026-12-21): escova dental infantil NÃO é
  // escova de limpeza doméstica; suporte em qualquer ordem colapsa.
  [/escova (de dente|dental)|escova eletrica infantil|escova sonica infantil/, 'escova-dental'],
  [/(suporte|base|holder).*(celular|telefone|smartphone)|(celular|telefone|smartphone).*(suporte|magnetico)|suporte magnetico.*(carro|mesa|360)/, 'suporte-celular'],
  [/caixa de som|speaker bluetooth/, 'caixa-de-som'],
  [/(^|[^a-z])fones?\b|earbud|airpod/, 'fone'],
  [/air ?fryer|fritadeira/, 'air-fryer'],
  [/mini processador|processador (eletrico|de alimentos)|triturador eletrico/, 'processador'],
  [/liquidificador|mixer/, 'liquidificador'],
  [/massageador|massagem eletrica/, 'massageador'],
  [/organizador/, 'organizador'],
  [/aspirador/, 'aspirador'],
  [/descascador/, 'descascador'],
  [/guarda[- ]?chuva/, 'guarda-chuva'],
  [/travesseiro/, 'travesseiro'],
  [/caneca/, 'caneca'],
  // Afiador é mecanismo PRÓPRIO (auditoria 2026-12-30): a regra solta
  // [/tesoura/] classificava um AFIADOR de facas e tesouras como
  // 'tesoura', gastando os tetos do mecanismo errado e poluindo o
  // aprendizado por mecanismo. A regra do afiador vem ANTES da da
  // tesoura, e a da tesoura agora exige contexto (multi-lâminas,
  // cebolinha/ervas, cozinha, ceia) — "tesoura" solta no título de um
  // acessório não classifica mais.
  [/afiador|amolador/, 'afiador'],
  // Clareador de pele (virilha/axila) é mecanismo PRÓPRIO (post manual
  // do sistema clone, 2026-12-30): sem a regra ele caía em 'outros' e
  // dividia o teto do balde genérico com qualquer produto sem taxonomia.
  [/clareador/, 'clareador'],
  [/tesoura.*(5 laminas|cinco laminas|cebolinha|ceia|ervas|cozinha|multifuncional|multiplas laminas|multi[- ]?laminas)|picador.*tesoura/, 'tesoura'],
  [/drone/, 'drone'],
  // Ventilador/climatizador/mini ar são o MESMO mecanismo de resfriamento
  // portátil. A ordem importa: títulos com umidificador/LED/luminária
  // caíam em umidificador/iluminação e furaram o cooldown em 21/12
  // (4 posts em 15–18/12 + ventilador repetido em 21/12, apagado).
  [/ventilador|climatizador|ar condicionado|mini ar\b/, 'ventilador-climatizador-portatil'],
  [/luminaria|abajur/, 'luminaria'],
  [/led/, 'led'],
  [/garrafa termica|copo termico|garrafa.*inox/, 'garrafa-termica'],
  [/power ?bank|carregador/, 'carregador'],
  [/chuveiro/, 'chuveiro'],
  [/torneira/, 'torneira'],
  [/escova.*limpeza|escova eletrica|escova sonica/, 'escova-limpeza'],
  [/seladora.*vacuo/, 'seladora-vacuo'],
  [/umidificador/, 'umidificador'],
  [/jogo de panelas|panelas|panela|frigideira|chaleira/, 'panelas'],
  [/cortador.*legumes|fatiador/, 'cortador-legumes'],
  [/bebedouro.*(gato|pet)|fonte.*gato/, 'bebedouro-pet'],
  [/bola inteligente.*(cao|gato|pet)|brinquedo.*pet/, 'brinquedo-pet'],
];
const BROAD: Record<string,string> = {
  'bracos-musculosos-pet':'pet','bebedouro-pet':'pet','brinquedo-pet':'pet',
  smartwatch:'relogios', fone:'audio','caixa-de-som':'audio',
  'air-fryer':'cozinha',processador:'cozinha',liquidificador:'cozinha',panelas:'cozinha','seladora-vacuo':'cozinha','cortador-legumes':'cozinha',descascador:'cozinha',caneca:'cozinha',tesoura:'utilidades',
  organizador:'casa',aspirador:'casa','escova-limpeza':'casa',umidificador:'casa','ventilador-climatizador-portatil':'casa','ar-condicionado-portatil':'casa','ventilador-portatil':'casa','guarda-chuva':'utilidades',travesseiro:'sono',
  luminaria:'iluminacao',led:'iluminacao',massageador:'bem-estar','garrafa-termica':'utilidades','escova-dental':'higiene',
  carregador:'eletronicos','suporte-celular':'eletronicos',drone:'eletronicos',chuveiro:'banho',torneira:'banho',
  'descascador-abacaxi':'cozinha','espremedor-alho-tambor':'cozinha','cortina-pia':'casa','porta-ovos-andares':'cozinha','raquete-mosquito':'casa','varal-dobravel':'casa','capa-celular-impermeavel':'viagem','barraca':'viagem','barraca-praia-automatica':'viagem','bomba-inflar':'viagem','colchao-inflavel':'viagem','escova-vapor-pet':'pet','pipoqueira':'cozinha','acendedor-churrasqueira':'churrasco','saca-rolhas-eletrico':'cozinha','peneira-tapioca':'cozinha','mop-agua-separada':'casa','limpador-cravos':'beleza','clareador':'beleza','camera-seguranca':'seguranca','lixeira-sensor':'casa',lanterna:'utilidades','irrigador-oral':'higiene',depilador:'beleza','cabelo-barba':'beleza','escova-secadora':'beleza','modelador-cachos':'beleza','compressor-pneu':'automotivo','lavadora-pressao':'casa','furadeira-parafusadeira':'ferramentas','trena-laser':'ferramentas','casa-inteligente':'eletronicos','fechadura-digital':'seguranca','campainha-video':'seguranca','maquina-algodao-doce':'cozinha',crepeira:'cozinha','grill-eletrico':'cozinha',cafeteira:'cozinha','moedor-cafe':'cozinha','espumador-leite':'cozinha','abridor-eletrico':'cozinha','ralador-giratorio':'cozinha','balanca-cozinha':'cozinha','lousa-magica':'infantil','bolhas-sabao':'infantil','bolsa-praia-termica':'viagem','mosquiteiro-dobravel':'casa','anti-mofo':'casa','rocadeira-eletrica':'jardim','pato-pelucia-pet':'pet','almofada-giratoria':'bem-estar','barraca-camping':'viagem',projetor:'decoracao','projetor-interativo':'infantil','mop-giratorio':'casa','ducha-higienica':'banho','mini-lavadora':'casa','limpador-vapor':'casa','fogareiro-camping':'viagem',mochila:'viagem',afiador:'utilidades',termometro:'utilidades','para-sol-automotivo':'automotivo','secador-sapatos':'casa','cama-pet':'pet',motosserra:'ferramentas','bomba-aquario':'pet','roupa-esportiva':'moda','capa-tenis-chuva':'utilidades','cinto-termico-colica':'bem-estar','bide-portatil':'higiene','protetor-auricular-pet':'pet','colher-medidora-digital':'cozinha','porta-sanfonada':'casa','brinquedo-construcao-magnetico':'infantil','escova-pet':'pet','tapete-pet':'pet','cortador-unha-pet':'pet','secador-pet':'pet','aspirador-nasal':'saude','massageador-olhos':'bem-estar','aquecedor-pes':'bem-estar','tenis-led':'infantil','espelho-led':'beleza','globo-levitante':'decoracao','fonte-chocolate':'cozinha','mini-impressora':'papelaria','caneta-3d':'papelaria','impressora-inkjet-mao':'ferramentas','piscina-estrutural':'casa','desincrustante':'casa',
};
const GENERIC_CATEGORY = new Set(['','outros','achadinhos','eletronicos','cozinha','casa','utilidades','fitness','beleza','sono','cabelo','papelaria','decoracao','livros']);
function plain(s=''): string { return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,''); }
/** Fingerprint do mecanismo: sinônimos/keyword literal colapsam num só. */
export function mechanismOf(input: MechanismInput): string {
  // Título manda: busca ampla/feed devolve adjacentes; keyword não pode
  // rotular produto diferente nem disparar cooldown do mecanismo buscado.
  // Keyword/categoria só classificam quando o título não casa regra.
  const title = plain(input.title ?? '');
  for (const [re, mech] of MECHANISM_RULES) if (re.test(title)) return mech;
  // Rótulo de feed amplo nunca é mecanismo do produto (fila real
  // 2026-12-21: 'feed-top-performance-vendid' rotulou bolsa e anti-mofo).
  const source = [input.category, input.keyword]
    .filter((v): v is string => typeof v === 'string' && !plain(v).startsWith('feed '))
    .join(' ');
  const text = plain(source);
  for (const [re, mech] of MECHANISM_RULES) if (re.test(text)) return mech;
  // Auditoria 2026-12-23 (§9.5/P0): FIM do fallback slug-do-título.
  // Mecanismo sem regra na taxonomia é 'outros' — e 'outros' tem teto
  // próprio (não é mais isenção). Antes, cada produto virava sua
  // própria "categoria" e os tetos amplos nunca disparavam.
  return 'outros';
}
export function broadCategoryOf(input: MechanismInput): string {
  const mech = mechanismOf(input);
  return BROAD[mech] ?? mech;
}
export const MAX_MECHANISM_PER_DAY = 1;
export const MAX_MECHANISM_PER_7_DAYS = 3;
/**
 * Intervalo mínimo entre posts do MESMO mecanismo (auditoria
 * 2026-12-24): 1/dia + 3/7d permitia o mesmo mecanismo em dias
 * seguidos — moedor-cafe 22+23/12, cabelo-barba 22+23/12,
 * compressor-pneu 23+24/12, espelho-led 23+24/12 — e no canal isso
 * É repetição (reclamação do Fábio em 24/12). Mesmo mecanismo só
 * volta após 48h do último post.
 */
export const MECHANISM_MIN_GAP_HOURS = 48;
/**
 * Memória anti-repetição do MECANISMO (Fábio, 2026-12-31 — regra 29
 * do AGENTS.md): mesmo mecanismo normalizado já postado dentro de
 * 30 dias é bloqueio duro de repostagem, qualquer que seja o
 * itemId/loja/preço. Os tetos 1/dia, gap 48h e 3/7d continuam
 * valendo como limite de RITMO dentro da janela, mas não a
 * substituem: em 31/12 a fita LED (msg 266) passou porque o último
 * post do mecanismo 'led' tinha 7 dias e 18 minutos — fora de
 * todas as janelas de ritmo, dentro da memória de 30 dias.
 */
export const MECHANISM_MEMORY_DAYS = 30;
export const MAX_BROAD_PER_DAY = 3;
export const MAX_BROAD_LAST_40 = 8;
export const MAX_MECHANISM_IN_QUEUE = 1;
export const MAX_BROAD_IN_QUEUE = 8;
/** Auditoria 2026-12-23 (§9.5/P0): 'outros' NÃO é mais isento de teto. */
export const MAX_OUTROS_PER_DAY = 2;
export const MAX_OUTROS_IN_QUEUE = 2;
export const FAMILY_WINDOW_DAYS = 30;
export const FAMILY_MAX_IN_WINDOW = 3;
function spDay(d: Date): string { return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d); }
/** Teto/cooldown mecanismo+categoria ampla contra postados. */
export function mechanismCapReason(offer: MechanismInput, state: PilotState, now = new Date()): string | null {
  const mech = mechanismOf(offer);
  const broad = broadCategoryOf(offer); const today = spDay(now);
  const entries = Object.values(state.posted).map(p=>({p,at:new Date(p.postedAt).getTime(),mech:mechanismOf(p),broad:broadCategoryOf(p)})).filter(x=>!Number.isNaN(x.at)).sort((a,b)=>b.at-a.at);
  if (mech === 'outros') {
    // Teto próprio de 'outros' + família por similaridade (janela 30d):
    // produto não-classificado conta junto, não escapa de toda regra.
    const outrosToday = entries.filter(x=>x.mech==='outros' && spDay(new Date(x.at))===today).length;
    if (outrosToday >= MAX_OUTROS_PER_DAY) return `teto mecanismo outros: ${outrosToday} post(s) hoje (máx ${MAX_OUTROS_PER_DAY}/dia)`;
    if (offer.title) {
      const family = entries.filter(x=>x.p.title && now.getTime()-x.at < FAMILY_WINDOW_DAYS*86400000 && x.at<=now.getTime() && isSimilarTitle(offer.title!, x.p.title)).length;
      if (family >= FAMILY_MAX_IN_WINDOW) return `teto família similar (30 dias): ${family} posts similares (máx ${FAMILY_MAX_IN_WINDOW})`;
    }
    return null;
  }
  const mechToday = entries.filter(x=>x.mech===mech && spDay(new Date(x.at))===today).length;
  if (mechToday >= MAX_MECHANISM_PER_DAY) return `teto mecanismo ${mech}: ${mechToday} post(s) hoje (máx ${MAX_MECHANISM_PER_DAY}/dia)`;
  const lastSameMech = entries.find(x=>x.mech===mech && x.at<=now.getTime());
  if (lastSameMech && now.getTime()-lastSameMech.at < MECHANISM_MIN_GAP_HOURS*3600000) {
    const hours = Math.floor((now.getTime()-lastSameMech.at)/3600000);
    return `cooldown mecanismo ${mech}: último post há ${hours}h (mínimo ${MECHANISM_MIN_GAP_HOURS}h entre posts do mesmo mecanismo)`;
  }
  const mech7 = entries.filter(x=>x.mech===mech && now.getTime()-x.at < 7*86400000 && x.at<=now.getTime()).length;
  if (mech7 >= MAX_MECHANISM_PER_7_DAYS) return `cooldown mecanismo ${mech}: ${mech7} posts em 7 dias (máx ${MAX_MECHANISM_PER_7_DAYS})`;
  // Teto de FAMÍLIA por similaridade para TODOS os mecanismos
  // (auditoria 2026-12-30): antes ele só existia no ramo 'outros' —
  // mecanismo classificado não tinha teto de família nenhum, e foi
  // assim que variantes do mesmo produto/família postaram juntas.
  if (offer.title) {
    const family = entries.filter(x=>x.p.title && now.getTime()-x.at < FAMILY_WINDOW_DAYS*86400000 && x.at<=now.getTime() && isSimilarTitle(offer.title!, x.p.title)).length;
    if (family >= FAMILY_MAX_IN_WINDOW) return `teto família similar (30 dias): ${family} posts similares (máx ${FAMILY_MAX_IN_WINDOW})`;
  }
  // Memória de 30 dias do mecanismo (regra 29, 2026-12-31): passou
  // dos tetos de ritmo e do teto de família mas o mecanismo já
  // postou dentro da janela de memória -> bloqueio duro, sem
  // isenção por item/loja/preço. Fica DEPOIS da família de
  // propósito: a família é o sinal mais específico (o produto já
  // repetiu 3x) e os dois bloqueios são duros — a ordem só escolhe
  // o motivo reportado.
  if (lastSameMech && now.getTime()-lastSameMech.at < MECHANISM_MEMORY_DAYS*86400000) {
    const days = Math.floor((now.getTime()-lastSameMech.at)/86400000);
    return `cooldown mecanismo ${mech}: último post há ${days}d (memória anti-repetição de ${MECHANISM_MEMORY_DAYS} dias — mesmo mecanismo não repete dentro da janela)`;
  }
  const broadToday = entries.filter(x=>x.broad===broad && spDay(new Date(x.at))===today).length;
  if (broadToday >= MAX_BROAD_PER_DAY) return `teto categoria ampla ${broad}: ${broadToday} posts hoje (máx ${MAX_BROAD_PER_DAY}/dia)`;
  const broad40 = entries.slice(0,40).filter(x=>x.broad===broad).length;
  if (broad40 >= MAX_BROAD_LAST_40) return `teto categoria ampla ${broad}: ${broad40}/40 últimas postagens (máx 20%)`;
  return null;
}
/** Tetos da fila viva contra ofertas já mantidas/enfileiradas. */
export function queueCapReason(offer: MechanismInput & {itemId?:string}, queue: Offer[]): string | null {
  const mech = mechanismOf(offer);
  const broad = broadCategoryOf(offer);
  if (mech === 'outros') {
    const othersQ = queue.filter(o=>o.itemId !== offer.itemId);
    if (othersQ.filter(o=>mechanismOf(o)==='outros').length >= MAX_OUTROS_IN_QUEUE) return `fila: mecanismo outros já tem ${MAX_OUTROS_IN_QUEUE} ofertas`;
    return null;
  }
  const others = queue.filter(o=>o.itemId !== offer.itemId);
  if (others.filter(o=>mechanismOf(o)===mech).length >= MAX_MECHANISM_IN_QUEUE) return `fila: mecanismo ${mech} já tem ${MAX_MECHANISM_IN_QUEUE} ofertas`;
  if (others.filter(o=>broadCategoryOf(o)===broad).length >= MAX_BROAD_IN_QUEUE) return `fila: categoria ampla ${broad} já tem ${MAX_BROAD_IN_QUEUE} ofertas`;
  return null;
}

/** Motivo do bloqueio, ou null se a oferta pode entrar na fila. */
export function dedupReason(
  offer: Offer,
  state: PilotState,
  postedTitles: { title: string; postedAt: string; itemId?: string }[],
  dedupDays = DEFAULT_DEDUP_DAYS,
  now = new Date(),
  opts: { allowRepostSameItem?: boolean; queue?: Offer[] } = {},
): string | null {
  if (!opts.allowRepostSameItem && isDuplicateById(offer.itemId, state, dedupDays, now)) {
    return `itemId ${offer.itemId} já postado nos últimos ${dedupDays} dias`;
  }
  // Repost legítimo só dispensa o próprio item/título; mecanismo,
  // categoria e fila continuam bloqueando (sem isenção).
  const titles = opts.allowRepostSameItem
    ? postedTitles.filter((p) => p.itemId !== offer.itemId)
    : postedTitles;
  if (isDuplicateByTitle(offer.title, titles, dedupDays, TITLE_SIMILARITY_THRESHOLD, now)) {
    return `título similar (tokens centrais >= ${TITLE_SIMILARITY_THRESHOLD}) a um post dos últimos ${dedupDays} dias ou à fila`;
  }
  if (opts.allowRepostSameItem) {
    // Outro anúncio equivalente (título similar de outro item) bloqueia:
    // os títulos da fila entram em postedTitles com postedAt=agora.
    const queueTitles = (opts.queue ?? []).filter(o=>o.itemId!==offer.itemId);
    if (queueTitles.some(o=>isSimilarTitle(offer.title,o.title))) return 'título similar a outra oferta da fila (repost sem isenção)';
  }
  const cap = mechanismCapReason(offer, state, now);
  if (cap) return cap;
  if (opts.queue) { const qc = queueCapReason(offer, opts.queue); if (qc) return qc; }
  return null;
}

/**
 * Limpa a fila viva a cada ciclo: duplicata equivalente contra
 * postados/fila, tetos de mecanismo/categoria e excesso da fila.
 * Mantém maior score/fidelidade (validado primeiro entre elegíveis;
 * validado em cooldown fica segurado, não removido por teto).
 * `isRepost` só dispensa o próprio item/título — nunca mecanismo.
 */
export function pruneDuplicateQueue(
  queue: Offer[],
  state: PilotState,
  dedupDays = DEFAULT_DEDUP_DAYS,
  now = new Date(),
  isRepost: (offer: Offer) => boolean = () => false,
): { queue: Offer[]; removed: Offer[] } {
  const postedTitles = Object.entries(state.posted)
    .filter(([,p]) => typeof p.title === 'string' && p.title !== '')
    .map(([itemId,p]) => ({ itemId, title: p.title as string, postedAt: p.postedAt }));
  const tierRank=(o:Offer)=>o.validatedTier==='outlier'?3:o.validatedTier==='recent'?2:o.validated?1:0;
  const sorted = [...queue].sort((a,b)=> tierRank(b)-tierRank(a) || b.score-a.score || b.discountPct-a.discountPct);
  const kept: Offer[] = []; const removed: Offer[] = []; const seenIds = new Set<string>();
  for (const offer of sorted) {
    if (seenIds.has(offer.itemId)) { removed.push(offer); continue; }
    seenIds.add(offer.itemId);
    const repost = isRepost(offer);
    const dup = dedupReason(offer, state, postedTitles, dedupDays, now, { allowRepostSameItem: repost, queue: kept });
    const similarKept = kept.some((k) => isSimilarTitle(offer.title, k.title));
    // Validado em teto/cooldown: segura na fila (primeiro elegível do
    // próximo slot), mas duplicata equivalente/fila cheia remove.
    const capOnly = !!dup && /^(teto|cooldown)/.test(dup);
    if (similarKept || (dup && !(offer.validated && capOnly))) { removed.push(offer); continue; }
    kept.push(offer);
  }
  return { queue: kept, removed };
}
