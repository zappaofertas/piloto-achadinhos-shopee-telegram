import test from 'node:test';import assert from 'node:assert/strict';
import {assessIdentification,compareListings} from '../dist/identification.js';
import {assessValidatedCandidate,classifyValidatedTier} from '../dist/run.js';
import {loadConfig} from '../dist/config.js';
import {ShopeeClient} from '../dist/shopee.js';

const reference={
  title:'Gatinho estátua dedo do meio',category:'decoração pet engraçada',
  form:'estátua de gato sentado',mechanism:'apertar a cabeça levanta os dedos do meio',
  imageDescription:'gato sentado com patas escondidas',
  distinctiveFeatures:['apertar a cabeça','dedos do meio sobem','estátua de gato'],
};

test('broche anime não herda carona do gatinho',()=>{
  const a=assessIdentification(reference,{
    title:'Broche anime gatos fofos pin esmalte',category:'decoração pet engraçada',
    checks:{form:false,mechanism:false,imageDescription:false},
    conflictingFeatures:['broche de pin','sem mecanismo de apertar'],
  });
  assert.equal(a.level,'categoria');assert.equal(a.eligibleForValidatedPriority,false);
});

test('fantasma decorativo sem mecanismo provado é adjacente',()=>{
  const a=assessIdentification(reference,{
    title:'Fantasma sarcástico dedo do meio 3D decoração geek',category:'decoração engraçada',
    checks:{form:false,mechanism:null,imageDescription:false},
    observedFeatures:['dedos do meio expostos'],
    conflictingFeatures:['fantasma decorativo','apertar não provado'],
  });
  assert.equal(a.level,'categoria');assert.equal(a.eligibleForValidatedPriority,false);
});

test('camiseta de gato não é estátua articulada',()=>{
  const a=assessIdentification(reference,{
    title:'Camiseta gato gatinho dedo do meio streetwear',category:'moda pet engraçada',
    checks:{form:false,mechanism:false,imageDescription:false},
    conflictingFeatures:['estampa em camiseta'],
  });
  assert.equal(a.level,'categoria');assert.equal(a.eligibleForValidatedPriority,false);
});

test('forte e confirmado exigem forma mecanismo imagem e distintivos',()=>{
  const forte=assessIdentification(reference,{
    title:'Estátua de gato apertar a cabeça',
    checks:{form:true,mechanism:true,imageDescription:true},observedFeatures:['apertar a cabeça'],
  });
  assert.equal(forte.level,'forte');assert.equal(forte.eligibleForValidatedPriority,true);
  const confirmado=assessIdentification(reference,{
    title:'Estátua de gato sentado apertar a cabeça dedos do meio sobem',
    checks:{form:true,mechanism:true,imageDescription:true},
    observedFeatures:['apertar a cabeça','dedos do meio sobem'],
  });
  assert.equal(confirmado.level,'confirmado');assert.ok(confirmado.score>=90);
  const provavel=assessIdentification(reference,{title:'Gato dedo do meio',checks:{form:true}});
  assert.equal(provavel.level,'provavel');assert.equal(provavel.eligibleForValidatedPriority,false);
});

test('classifyValidatedTier rebaixa provável mesmo com outlier',()=>{
  const cfg=loadConfig({VALIDATED_PRODUCT:'true',VALIDATED_TIER:'outlier',VALIDATED_PLAYS:'958866',VALIDATED_COMMENTS:'3619',REFERENCE_PROFILE:'@achadinhos_imperr',VALIDATED_REFERENCE_FORM:'estátua de gato',VALIDATED_REFERENCE_MECHANISM:'apertar a cabeça',VALIDATED_DISTINCTIVE_FEATURES:'apertar a cabeça|dedos sobem'});
  const offer={itemId:'1',title:'Broche gato anime',category:'pet'};
  const assessment=assessValidatedCandidate(cfg,offer);
  assert.equal(assessment.eligibleForValidatedPriority,false);
  assert.equal(classifyValidatedTier(cfg,new Date(),assessment),'adjacent');
});

const listing=(o)=>({id:'shopee:'+o.itemId,source:'shopee',title:'Organizador bolsas acrílico 3 divisórias',imageUrl:'https://img',originalPrice:o.price,discountPct:50,commissionRate:10,affiliateUrl:'https://s.shopee.com.br/x',keyword:'organizador',category:'casa',score:80,firstSeenAt:'2026-12-21T00:00:00Z',lastPrice:o.price,lastCheckedAt:'2026-12-21T00:00:00Z',...o});

test('anúncio superior escolhe preço final vendedor prova e comissão sem inventar ausentes',()=>{
  const offers=[
    listing({itemId:'barato-frete',price:30,shippingFee:25,deliveryDaysMax:15,rating:4.6,sold:120,commission:1,shopName:'Loja A',stock:2}),
    listing({itemId:'superior',price:38,shippingFee:0,deliveryDaysMax:4,rating:4.9,sold:3000,commission:5,shopName:'Loja Oficial',shopType:'official',sellerRating:4.9,stock:80,variantsCount:4,presentationScore:90}),
    listing({itemId:'sem-dados',price:35,rating:4.8,sold:800,commission:3}),
  ];
  const compared=compareListings(offers);
  assert.equal(compared.get('superior').rank,1);
  assert.equal(compared.get('superior').finalPrice,38);
  assert.equal(compared.get('barato-frete').finalPrice,55);
  assert.deepEqual(compared.get('sem-dados').missingFields,['frete','prazo','vendedor','estoque','variantes']);
  assert.equal(compared.get('sem-dados').finalPriceKnown,false);
  assert.ok(compared.get('sem-dados').dataCompleteness<50);
});

test('mapNode preserva dados reais de anúncio e não inventa frete estoque prazo',()=>{
  const client=new ShopeeClient(loadConfig({}));
  const offer=client.mapNode({itemId:123,productName:'Produto',priceMin:30,priceMax:45,priceDiscountRate:50,sales:500,ratingStar:4.8,commissionRate:'0.10',commission:3,shopId:999,shopName:'Loja',shopType:'official',sellerCommissionRate:'0.08',shopeeCommissionRate:'0.02',imageUrl:'https://img',offerLink:'https://s.shopee.com.br/x'},'produto','casa');
  assert.equal(offer.shopId,'999');assert.equal(offer.shopType,'official');
  assert.equal(offer.sellerCommissionRate,8);assert.equal(offer.shopeeCommissionRate,2);
  assert.equal(offer.variantPriceMin,30);assert.equal(offer.variantPriceMax,45);
  assert.equal(offer.shippingFee,undefined);assert.equal(offer.stock,undefined);assert.equal(offer.deliveryDaysMax,undefined);
});
