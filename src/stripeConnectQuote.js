/**
 * TRIPLOGIX / Stripe Connect - cálculo puro y determinista en centavos MXN.
 *
 * La tarifa base pertenece al SERVIDOR. Los costos de aceptación son parte
 * de una tarifa FINAL única previamente mostrada; nunca es un recargo
 * aplicado por elegir tarjeta. Requiere revisión comercial/legal mexicana.
 *
 * Driver: 90% de base; plataforma: 10% de base neto estimado de procesamiento.
 * Para destination charges application_fee_amount incluye tanto la comisión
 * de plataforma como la diferencia entre tarifa final y la parte de conductor:
 * Stripe deduce las comisiones de procesamiento del saldo de la plataforma.
 */
export const COMMISSION_BPS=1000;
const integer=(v,label,min=0)=>{
  if(!Number.isSafeInteger(v)||v<min)throw new RangeError(label+' debe ser entero de centavos válido');
  return v;
};
export const toCents = pesos => {
  if(typeof pesos!=='number'||!Number.isFinite(pesos)||pesos<0)throw new RangeError('importe inválido');
  return Math.round(pesos*100);
};
export const fromCents = cents => integer(cents,'importe')/100;

export function calculateConnectQuote({
  baseFareCents,processingRateBps,processingFixedCents,
  processingTaxBps,connectEstimatedFeeCents=0,currency='mxn'
}){
  integer(baseFareCents,'tarifa base',1000);
  integer(processingRateBps,'tasa variable');
  integer(processingFixedCents,'cuota fija');
  integer(processingTaxBps,'IVA de comisión');
  integer(connectEstimatedFeeCents,'costo Connect');
  if(currency!=='mxn')throw new RangeError('En el piloto solo se admiten MXN');
  if(processingRateBps>10000||processingTaxBps>10000)throw new RangeError('tasas inválidas');
  const variableRate=processingRateBps/10000;
  const taxMultiplier=1+processingTaxBps/10000;
  const denominator=1-variableRate*taxMultiplier;
  if(denominator<=0)throw new RangeError('costos no viables');
  const totalCents=Math.ceil((baseFareCents+
    (processingFixedCents+connectEstimatedFeeCents)*taxMultiplier)/denominator);
  integer(totalCents,'tarifa final',1000);
  const estimatedProcessingCents=Math.ceil(
    (totalCents*variableRate+processingFixedCents+connectEstimatedFeeCents)*taxMultiplier
  );
  const commissionCents=Math.round(baseFareCents*COMMISSION_BPS/10000);
  const driverCents=baseFareCents-commissionCents;
  const applicationFeeCents=totalCents-driverCents;
  if(applicationFeeCents<0||driverCents<0||totalCents>99999999)throw new RangeError('distribución inválida');
  if(applicationFeeCents-estimatedProcessingCents<commissionCents)throw new RangeError('tarifa no cubre el costo estimado');
  return Object.freeze({
    currency:'mxn',baseFareCents,totalCents,driverCents,commissionCents,
    applicationFeeCents,estimatedProcessingCents,
    processingIncludedCents:totalCents-baseFareCents,
    platformNetEstimatedCents:applicationFeeCents-estimatedProcessingCents,
    commissionBps:COMMISSION_BPS,version:'connect-mx-10-v1'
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
    applicationFeeCents:quote.applicationFeeCents,driverCents:quote.driverCents,
    commissionCents:quote.commissionCents};
}
