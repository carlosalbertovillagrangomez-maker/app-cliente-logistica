/**
 * TRIPLOGIX / Connect - reparto aprobado por Mauricio.
 * El total mostrado y cobrado al CLIENTE incluye el servicio y no aumenta
 * por usar tarjeta. La PLATAFORMA conserva el 10% exacto del total.
 * Se descuentan del 90% restante las COMISIONES REALES que liquide Stripe;
 * sólo entonces se transfiere el resto a la cuenta Connect del conductor.
 *
 * Los cálculos previos a capturar muestran un estimado, nunca el reparto final.
 * Las tarifas publicadas no sustituyen la BalanceTransaction del cargo.
 */
export const COMMISSION_BPS=1000;
export const POLICY_VERSION='connect-mx-mauricio-10-after-fees-v2';
const integer=(v,label,min=0)=>{
  if(!Number.isSafeInteger(v)||v<min)throw new RangeError(label+' debe ser entero de centavos válido');
  return v;
};
export const toCents=pesos=>{
  if(typeof pesos!=='number'||!Number.isFinite(pesos)||pesos<0)throw new RangeError('importe inválido');
  return Math.round(pesos*100);
};
export const fromCents=cents=>integer(cents,'importe')/100;
export const commissionFor=totalCents=>Math.round(integer(totalCents,'total')*COMMISSION_BPS/10000);

export function calculateActualSplit({totalCents,stripeFeeCents,currency='mxn'}){
  integer(totalCents,'total',1000);
  integer(stripeFeeCents,'comisión Stripe');
  if(currency!=='mxn')throw new RangeError('Sólo pesos mexicanos en este piloto');
  const commissionCents=commissionFor(totalCents);
  const driverCents=totalCents-commissionCents-stripeFeeCents;
  if(driverCents<=0)throw new RangeError('Costos Stripe dejan un importe no transferible al conductor');
  return Object.freeze({
    currency,totalCents,commissionCents,stripeFeeCents,driverCents,
    commissionBps:COMMISSION_BPS,version:POLICY_VERSION
  });
}

export function calculateConnectQuote({
  baseFareCents,processingRateBps,processingFixedCents,
  processingTaxBps,connectEstimatedFeeCents=0,currency='mxn'
}){
  integer(baseFareCents,'tarifa final',1000);
  integer(processingRateBps,'tasa variable');
  integer(processingFixedCents,'cuota fija');
  integer(processingTaxBps,'impuesto sobre comisión');
  integer(connectEstimatedFeeCents,'costo Connect');
  if(currency!=='mxn')throw new RangeError('Sólo pesos mexicanos en este piloto');
  if(processingRateBps>10000||processingTaxBps>10000)throw new RangeError('Tasas inválidas');
  const totalCents=baseFareCents;
  const estimatedProcessingCents=Math.ceil(
    (totalCents*processingRateBps/10000+processingFixedCents+
     connectEstimatedFeeCents)*(1+processingTaxBps/10000));
  const commissionCents=commissionFor(totalCents);
  const driverCents=totalCents-commissionCents-estimatedProcessingCents;
  if(driverCents<=0)throw new RangeError('Tarifa demasiado baja para cubrir costos y conductor');
  return Object.freeze({
    currency:'mxn',baseFareCents,totalCents,
    commissionCents,driverCents,estimatedDriverCents:driverCents,
    estimatedProcessingCents,commissionBps:COMMISSION_BPS,
    version:POLICY_VERSION,driverIsEstimated:true,
    // No hay application_fee_amount ni transferencia automática.
    settlementMode:'separate_charges_and_transfers'
  });
}

export function captureAgainstAuthorization({authorizedTotalCents,finalBaseFareCents,pricing}){
  integer(authorizedTotalCents,'autorización',1000);
  const quote=calculateConnectQuote({...pricing,baseFareCents:finalBaseFareCents});
  if(quote.totalCents>authorizedTotalCents){
    return {allowed:false,reason:'final_fare_exceeds_authorization',
      requiredTotalCents:quote.totalCents,authorizedTotalCents};
  }
  return {allowed:true,amountToCaptureCents:quote.totalCents,
    estimatedDriverCents:quote.estimatedDriverCents,
    estimatedStripeFeeCents:quote.estimatedProcessingCents,
    commissionCents:quote.commissionCents};
}
