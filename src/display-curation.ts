/**
 * Curadoria de EXIBIÇÃO (Fábio, 2026-12-22): vitrine/linkbio/pacotes só
 * mostram mecanismo/desejo. Commodity fraco já postado sai da vitrine —
 * o histórico em `posted` fica intacto (dedup/anti-repetição/Radar).
 * Supersede, só na exibição, o "mostrar todas as postadas" de 2026-12-11.
 */
export interface DisplayCandidate {
  title: string;
  opportunityClass?: string;
  discoveryLane?: string;
}

function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Commodity/batido: passa no número, reprova no desejo. Fora da vitrine. */
export const DISPLAY_WEAK_TERMS = [
  'termometro', 'ducha higienica', 'para-sol', 'para sol automotivo', 'bermuda',
  'cama pet', 'secador de sapatos', 'aquecedor e secador de sapatos', 'rodo', 'mop',
  'bomba de aquario', 'bomba aquario', 'cortador de unhas pet', 'cozedor de ovos',
  'repelente eletronico', 'bolsa de praia', 'removedor de cuticulas', 'guarda-chuva',
  'guarda chuva', 'torneira bomba', 'lampada de barraca', 'braco musculoso',
  'camiseta gato', 'prendedor porta', 'prateleira organizadora', 'cabides',
  'varal de chao', 'organizador de cosmetico', 'chinelo ortopedico', 'porta joia',
  'estante com rodinhas', 'garrafa termica', 'copo termico', 'marmitas',
  'saco de lixo', 'saco para seladora', 'faixas de cabelo', 'faixa de cabelo',
  'elastico de cabelo', 'scrunchie', 'oleos extraordinario', 'hidratacao',
  'antifrizz', 'travesseiro', 'melatonina', 'creatina', 'whey', 'bcaa',
  'magnesio', 'termogenico', 'ksm-66', 'mascara de dormir', 'tapa olho',
  'jogo de panela', 'panelas antiaderente', 'jogo de lencol', 'bolsa de ombro',
  'conector femea', 'percarbonato', 'tira manchas', 'porta ovos', 'sapateira',
  'estojo zip', 'necessaire', 'tenis infantil', 'tenis masculino e feminino',
  'bomba eletrica portatil para inflar', 'organizador bolsas', 'organizador multiuso modular',
  'removedor de cuticula', 'repelente', 'bolsa transversal', 'lencol',
  'lacos de cabelo', 'mascara de olho', 'estojo de lapis', 'torneira filtro',
  'capa capinha', 'organizador movel', 'para barraca', 'pistola de cola',
  'lampada de emergencia', 'maquina de cortar cabelo', 'maquina de barbear',
  'aparador de barba', 'aparador de pelos', 'depilador', 'moedor de cafe',
  'irrigador oral', 'massageador facial',
];

/** Mecanismo/desejo forte: fica mesmo se a classe Radar for C. */
export const DISPLAY_STRONG_TERMS = [
  'tomada de parede inteligente', 'tomada inteligente', 'valvula led', 'tampa de valvula', 'calibrador pneu', 'compressor de ar portatil', 'churrasqueira',
  'camera wifi', 'camera de bocal', 'tesoura de ervas', 'mini chapinha', 'chapinha sem fio',
  'bola inteligente', 'magic water', 'magic gel', 'marca-texto', 'lixeira inteligente',
  'lixeira com sensor', 'lavadora de alta pressao', 'moto serra', 'motosserra',
  'rocadeira', 'descascador eletrico', 'caneca magica', 'caneca misturadora',
  'ventilador luminaria', 'compressor de ar', 'drone', 'carplay', 'parafusadeira',
  'pistola massageadora', 'air fryer', 'fritadeira eletrica',
  'smartwatch', 'relogio inteligente', 'caixa de som', 'fone', 'processador',
  'liquidificador', 'seladora a vacuo', 'descascador', 'espremedor eletrico',
  'luminaria', 'luminarias', 'lanterna',
  'carregador', 'power bank', 'capa magsafe', 'magsafe', 'mini ar condicionado',
  'climatizador', 'umidificador', 'bomba pressurizadora', 'bomba de agua pressurizadora',
  'bebedouro automatico', 'selador de saco', 'cortador eletrico', 'mixer',
  'batedor misturador', 'maquina de waffles', 'waffle', 'escova de limpeza',
  'escova secadora', 'kit de luz interior led', 'faixa de luz de grade led',
  'controle remoto barata', 'barata falsa', 'kit diy', 'squishies',
];

export function isDisplayWorthy(c: DisplayCandidate): boolean {
  const t = norm(c.title || '');
  if (!t) return false;
  const strong = DISPLAY_STRONG_TERMS.some((term) => t.includes(term));
  const weak = DISPLAY_WEAK_TERMS.some((term) => t.includes(term));
  if (weak && !strong) return false;
  if (weak && strong) {
    // Exceção só com mecanismo nomeado no título (sensor/inteligente/automático).
    if (!/(sensor|inteligente|automatico|automatica|sem fio|recarregavel)/.test(t)) return false;
  }
  if (c.discoveryLane === 'validated' || c.discoveryLane === 'occasion') return true;
  const cls = (c.opportunityClass || '').toUpperCase();
  if ((cls === 'C' || cls === 'D' || cls === 'E') && !strong) return false;
  return strong || cls === 'A' || cls === 'B' || cls === '';
}

/** Promoção ao topo (Fábio 22/12): mecanismo/desejo abre a vitrine. */
export const DISPLAY_PRIORITY_TERMS = [
  'tampa de valvula', 'valvula led', 'camera wifi', 'camera de bocal',
  'tomada de parede inteligente', 'tomada inteligente', 'tesoura de ervas',
  'lixeira inteligente', 'lixeira com sensor', 'compressor de ar',
  'calibrador pneu', 'carplay', 'magic water', 'magic gel', 'kit diy',
];

export function displayPriority(title: string): number {
  const t = norm(title || '');
  const i = DISPLAY_PRIORITY_TERMS.findIndex((term) => t.includes(term));
  return i === -1 ? DISPLAY_PRIORITY_TERMS.length : i;
}

/** Família de mecanismo p/ teto de repetição na vitrine (máx. 2 por família). */
export function displayFamily(title: string): string {
  const t = norm(title);
  const families: Array<[RegExp, string]> = [
    [/smartwatch|relogio inteligente|watch s20|t800|t900|wl23|bw10|s20pro|s20 ultra/, 'smartwatch'],
    [/fone/, 'fone'],
    [/caixa de som|caixinha.*som|speaker/, 'caixa-som'],
    [/processador|picador de alho/, 'processador'],
    [/massageador|pistola massageadora/, 'massageador'],
    [/mini ar|climatizador|ventilador.*umidificador|refrigerador de ar/, 'mini-ar'],
    [/bomba pressurizadora|bomba de agua pressurizadora/, 'bomba-pressao'],
    [/liquidificador/, 'liquidificador'],
    [/air fryer|fritadeira eletrica/, 'air-fryer'],
    [/seladora|selador de saco/, 'seladora'],
    [/umidificador|difusor aromatizador/, 'umidificador'],
    [/luminaria|abajur|lampada.*sensor|luminarias solares/, 'luminaria'],
    [/carregador|power bank/, 'carregador'],
    [/organizador/, 'organizador'],
    [/maquina de barbear|depilador|aparador de pelos|aparador de barba|maquina de cortar cabelo/, 'barbear'],
    [/lanterna/, 'lanterna'],
    [/mixer|misturador|batedor/, 'mixer'],
    [/magic water|magic gel|squishies/, 'kit-gel'],
  ];
  for (const [re, fam] of families) if (re.test(t)) return fam;
  return t.split(/\s+/).slice(0, 3).join(' ');
}

export const DISPLAY_FAMILY_CAP = 2;

/** Filtra fracos e corta repetição de família, preservando a ordem (nova→velha). */
export function curateDisplay<T extends DisplayCandidate>(items: T[]): T[] {
  items = items.map((item, i) => ({ item, i })).sort((a, b) => displayPriority(a.item.title) - displayPriority(b.item.title) || a.i - b.i).map(({ item }) => item);
  const counts = new Map<string, number>();
  const kept: T[] = [];
  for (const item of items) {
    if (!isDisplayWorthy(item)) continue;
    const fam = displayFamily(item.title);
    const n = counts.get(fam) ?? 0;
    if (n >= DISPLAY_FAMILY_CAP) continue;
    counts.set(fam, n + 1);
    kept.push(item);
  }
  return kept;
}
