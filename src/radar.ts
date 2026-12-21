/**
 * Radar Shopee — fase 1 (evidência e fontes), agregada aos critérios
 * originais do robô. Não substitui pisos, diferencial, fidelidade nem
 * anti-repetição: organiza quem descobriu/amplificou, intenção nos
 * comentários, disseminação entre fontes independentes e saturação.
 */
export type SourceRole = 'descobridora'|'especialista'|'demonstradora'|'amplificadora'|'distribuidora'|'observadora-comercial';
export type CommentIntent = 'pedido-link'|'intencao-compra'|'interesse'|'curiosidade'|'duvida-funcionamento'|'duvida-qualidade'|'reclamacao'|'relato-compra'|'experiencia'|'outro';
export interface ReferenceSource {
  handle:string; followers:number; posts?:number; verified?:boolean;
  role:SourceRole; categories:string[]; activity:string;
  medianPlays?:number; medianComments?:number;
  /** Priors transparentes 0–1, substituídos por observação acumulada. */
  priors:{antecedence:number;relativePerformance:number;commentIntent:number;originality:number;diversityQuality:number;consistency:number;community:number};
  confidence:'alta'|'media'|'baixa'; observedAt:string;
}
const S=(handle:string,followers:number,posts:number,role:SourceRole,categories:string[],activity:string,p:number[],confidence:ReferenceSource['confidence']='media',verified=false):ReferenceSource=>({handle,followers,posts,verified,role,categories,activity,confidence,observedAt:'2026-12-21',priors:{antecedence:p[0],relativePerformance:p[1],commentIntent:p[2],originality:p[3],diversityQuality:p[4],consistency:p[5],community:p[6]}});
export const REFERENCE_SOURCES:ReferenceSource[]=[
 S('achadinhos_imperr',836000,2066,'descobridora',['gadget','casa','uau'],'1–2 Reels/dia',[.9,.9,.9,.85,.85,.9,.9],'alta'),
 S('samuraidosachadinhos',361000,1213,'demonstradora',['pet','emocao','gadget'],'2–3 Reels/dia',[.85,.85,.9,.9,.8,.9,.8],'alta'),
 S('elegancia_economica_',190000,992,'especialista',['casa','decoracao'],'~1 post/dia + Stories',[.65,.7,.85,.75,.8,.8,.7],'alta',true),
 S('topsdosachadoss',106000,314,'observadora-comercial',['ofertas'],'irregular, pausas longas',[.35,.35,.45,.45,.5,.3,.4],'alta'),
 S('achadinhos.imperdiveis',2067099,634,'amplificadora',['promocoes','casa'],'ativo 21/12, comentários recentes baixos',[.55,.45,.5,.55,.7,.75,.8],'media',true),
 S('achadinhoschef',1123638,4399,'especialista',['casa','cozinha','decoracao'],'vários posts/dia',[.75,.85,.9,.7,.85,.95,.8],'media',true),
 S('achadinhodeverdade',1051166,2294,'amplificadora',['casa','decoracao','moda','beleza'],'ativo 21/12',[.65,.8,.85,.65,.85,.85,.8],'media',true),
 S('achadinhos.excelentes',696291,1853,'distribuidora',['promocoes'],'Stories ativos 21/12',[.55,.6,.65,.55,.75,.8,.75]),
 S('shopirados',647832,1959,'demonstradora',['shopee','problema-solucao'],'ativo 20/12',[.75,.8,.85,.75,.8,.85,.7],'media',true),
 S('achadinhos',597340,2691,'especialista',['casa','pet','viagem'],'ativo 21/12, comentários recentes baixos',[.6,.45,.55,.7,.85,.85,.65],'media',true),
 S('becodosachadinhos',527908,2190,'distribuidora',['shopee','grupo'],'carrossel alto comentário 16/12',[.65,.85,.95,.6,.75,.8,.95],'media',true),
 S('especialistautilitario',493951,1301,'especialista',['utilitarios','casa'],'carrossel alto comentário 16/12',[.7,.85,.95,.7,.8,.8,.85],'media',true),
];
export const sourceByHandle=(h='')=>REFERENCE_SOURCES.find(s=>s.handle===h.trim().toLowerCase().replace(/^@/,''));
export interface SourceScore {total:number;components:Record<keyof ReferenceSource['priors'],number>;confidence:string}
export function sourceScore(source:ReferenceSource,observed?:Partial<ReferenceSource['priors']>):SourceScore{
 const weights={antecedence:25,relativePerformance:20,commentIntent:15,originality:15,diversityQuality:10,consistency:10,community:5} as const;
 const components={} as SourceScore['components']; let total=0;
 for(const k of Object.keys(weights) as (keyof typeof weights)[]){const v=Math.max(0,Math.min(1,observed?.[k]??source.priors[k]));components[k]=Math.round(v*weights[k]*10)/10;total+=components[k];}
 return {total:Math.round(total*10)/10,components,confidence:observed?'media':'baixa-media (prior)'};
}
const norm=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
export function classifyCommentIntent(text:string):CommentIntent{
 const t=norm(text);
 if(/\b(link|manda.*link|onde compro|onde compra|quero o link|passa o link)\b/.test(t))return'pedido-link';
 if(/\b(comprei|chegou|recebi|ja pedi|pedi o meu)\b/.test(t))return'relato-compra';
 if(/\b(quero|preciso|vou comprar|comprar|garantir|meu carrinho)\b/.test(t))return'intencao-compra';
 if(/\b(nao funciona|quebrou|decepcion|ruim|pessimo|nao presta|golpe)\b/.test(t))return'reclamacao';
 if(/\b(funciona|como usa|como funciona|serve para|compativel|bateria|dura quanto)\b/.test(t))return'duvida-funcionamento';
 if(/\b(qualidade|resistente|material|original|vale a pena|dura)\b/.test(t))return'duvida-qualidade';
 if(/\b(tenho|uso|testei|experiencia|no meu|aqui em casa)\b/.test(t))return'experiencia';
 if(/\b(amei|perfeito|maravilhoso|necessito|salvei|compartilhei)\b/.test(t))return'interesse';
 if(/\b(que|como|qual|onde|quando|preco|valor|quanto)\b/.test(t))return'curiosidade';
 return'outro';
}
export interface CommentIntentSummary{sample:number;counts:Record<string,number>;purchaseIntent:number;purchaseIntentRate:number;negativeRate:number;score:number}
export function summarizeCommentIntent(samples:string[]=[]):CommentIntentSummary{
 const counts:Record<string,number>={}; for(const s of samples){const k=classifyCommentIntent(s);counts[k]=(counts[k]??0)+1;}
 const purchaseIntent=(counts['pedido-link']??0)+(counts['intencao-compra']??0)+(counts['relato-compra']??0);
 const negative=(counts['reclamacao']??0);
 const rate=samples.length?purchaseIntent/samples.length:0, neg=samples.length?negative/samples.length:0;
 return{sample:samples.length,counts,purchaseIntent,purchaseIntentRate:Math.round(rate*1000)/1000,negativeRate:Math.round(neg*1000)/1000,score:Math.round(Math.max(0,Math.min(100,rate*130-neg*80))*10)/10};
}
export interface RadarObservation{
 productKey:string;mechanism?:string;source:string;networkId?:string;postUrl?:string;
 publishedAt:string;snapshotAt:string;plays?:number;comments?:number;likes?:number;
 commentSamples?:string[];previousSnapshotAt?:string;previousPlays?:number;previousComments?:number;
}
export interface DisseminationAnalysis{
 productKey:string;firstObservedAt:string;firstSource:string;observations:number;independentSources:number;
 spanHours:number;ageHours:number;playsPerHour:number;commentsPerHour:number;impulseRatio?:number;
 saturation:'baixa'|'media'|'alta';saturationScore:number;commentIntent:CommentIntentSummary;confidence:'alta'|'media'|'baixa';
}
export function analyzeDissemination(productKey:string,observations:RadarObservation[],now=new Date()):DisseminationAnalysis|null{
 const obs=observations.filter(o=>o.productKey===productKey&&Number.isFinite(Date.parse(o.publishedAt))).sort((a,b)=>Date.parse(a.publishedAt)-Date.parse(b.publishedAt));
 if(!obs.length)return null;
 const first=obs[0],latest=[...obs].sort((a,b)=>Date.parse(b.snapshotAt)-Date.parse(a.snapshotAt))[0];
 const independent=new Set(obs.map(o=>o.networkId||o.source.toLowerCase().replace(/^@/,''))).size;
 const spanHours=Math.max(0,(Date.parse(obs[obs.length-1].publishedAt)-Date.parse(first.publishedAt))/3600000);
 const ageHours=Math.max(.5,(Date.parse(latest.snapshotAt)-Date.parse(latest.publishedAt))/3600000);
 const playsPerHour=Math.round((latest.plays??0)/ageHours),commentsPerHour=Math.round(((latest.comments??0)/ageHours)*10)/10;
 let impulseRatio:number|undefined;
 if(latest.previousSnapshotAt&&latest.previousPlays!==undefined){const interval=Math.max(.25,(Date.parse(latest.snapshotAt)-Date.parse(latest.previousSnapshotAt))/3600000);const prevAge=Math.max(.5,(Date.parse(latest.previousSnapshotAt)-Date.parse(latest.publishedAt))/3600000);const prevVel=latest.previousPlays/prevAge;if(prevVel>0)impulseRatio=Math.round((((latest.plays??0)-latest.previousPlays)/interval/prevVel)*100)/100;}
 // Saturação: muitas fontes independentes em janela curta = disseminação
 // ampla; se já passou de 72h e segue replicando, espaço competitivo cai.
 const saturationScore=Math.min(100,Math.round(independent*18+(spanHours<=72?independent*7:0)+(obs.length-independent)*4));
 const saturation=saturationScore>=70?'alta':saturationScore>=38?'media':'baixa';
 const intent=summarizeCommentIntent(obs.flatMap(o=>o.commentSamples??[]));
 return{productKey,firstObservedAt:first.publishedAt,firstSource:first.source,observations:obs.length,independentSources:independent,spanHours:Math.round(spanHours*10)/10,ageHours:Math.round(ageHours*10)/10,playsPerHour,commentsPerHour,...(impulseRatio!==undefined?{impulseRatio}:{}),saturation,saturationScore,commentIntent:intent,confidence:obs.length>=3&&intent.sample>=10?'alta':obs.length>=2?'media':'baixa'};
}
export function parseRadarObservations(raw=''):RadarObservation[]{
 try{const v=JSON.parse(raw);return Array.isArray(v)?v.filter(o=>o&&typeof o.productKey==='string'&&typeof o.source==='string'&&typeof o.publishedAt==='string'&&typeof o.snapshotAt==='string'):[];}catch{return[];}
}

const REAL_MEDIANS:Record<string,{medianPlays?:number;medianComments?:number;followers:number}>={achadinhos_imperr:{medianPlays:184106,followers:842117},samuraidosachadinhos:{medianPlays:35162,followers:360522},'elegancia_economica_':{medianPlays:3275,medianComments:59,followers:189761},topsdosachadoss:{medianPlays:1708,followers:105781},'achadinhos.imperdiveis':{medianComments:37,followers:2067076},achadinhoschef:{medianComments:1011,followers:1123626},achadinhodeverdade:{medianComments:867,followers:1051160},'achadinhos.excelentes':{medianPlays:6038,medianComments:173,followers:696285},shopirados:{medianPlays:35180,medianComments:185,followers:647838},achadinhos:{medianPlays:157,medianComments:57,followers:597339},becodosachadinhos:{medianComments:2847,followers:527911},especialistautilitario:{medianComments:2429,followers:493958}};
for(const src of REFERENCE_SOURCES){const m=REAL_MEDIANS[src.handle];if(m)Object.assign(src,m);}
