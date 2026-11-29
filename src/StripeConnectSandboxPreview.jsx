import React,{useMemo,useState} from 'react';
import {calculateConnectQuote,toCents,fromCents} from './stripeConnectQuote.js';

/**
 * Panel de vista previa, deliberadamente SIN botones de cobro.
 * Al activar Firebase Authentication y autorizar el piloto se integra el
 * PaymentElement de Stripe, usando el client_secret emitido por el servidor.
 * No enviar valores de este simulador a la API de cargos.
 */
export default function StripeConnectSandboxPreview(){
  const [base,setBase]=useState('250');
  const quote=useMemo(()=>{
    try{
      return calculateConnectQuote({
        baseFareCents:toCents(Number(base)),
        processingRateBps:360,processingFixedCents:300,
        processingTaxBps:1600,connectEstimatedFeeCents:0
      });
    }catch{return null;}
  },[base]);
  const mxn=cents=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(fromCents(cents));
  return <section className="rounded-2xl border-2 border-blue-200 bg-blue-50 p-4 sm:p-5 mt-5 space-y-3" aria-label="Simulador de reparto Stripe Connect">
    <div className="flex gap-2 items-center flex-wrap">
      <span className="text-[10px] font-black uppercase bg-blue-700 text-white px-2.5 py-1 rounded-full">Simulación · Sin cobros</span>
      <h2 className="text-lg font-black text-slate-900">Stripe Connect: 10% para TRIPLOGIX</h2>
    </div>
    <p className="text-xs text-slate-700">Prueba el reparto de una tarifa base. El resultado NO es una autorización ni un saldo; no se conecta con una cuenta bancaria.</p>
    <label className="text-xs font-bold text-slate-700 block">
      Tarifa base simulada (MXN)
      <input className="block mt-1 w-full sm:max-w-xs bg-white border border-blue-200 rounded-lg p-2.5"
        inputMode="decimal" type="number" min="10" step="0.01" value={base} onChange={e=>setBase(e.target.value)}/>
    </label>
    {quote?<div className="grid grid-cols-2 gap-2 text-xs">
      <div className="col-span-2 bg-white rounded-xl p-3 border border-blue-100">
        <span className="text-slate-500">Tarifa final estimada al cliente</span>
        <p className="text-2xl font-black text-slate-900">{mxn(quote.totalCents)}</p>
      </div>
      <div className="bg-white rounded-xl p-3 border border-blue-100"><span className="text-slate-500">Conductor · 90% de base</span>
        <p className="font-black text-lg text-slate-900">{mxn(quote.driverCents)}</p></div>
      <div className="bg-white rounded-xl p-3 border border-blue-100"><span className="text-slate-500">TRIPLOGIX · 10% neto estimado</span>
        <p className="font-black text-lg text-slate-900">{mxn(quote.platformNetEstimatedCents)}</p></div>
      <p className="col-span-2 text-[11px] text-slate-600">Incluye una estimación de procesamiento de {mxn(quote.estimatedProcessingCents)} en el precio final. Ejemplo con 3.6% + $3 MXN más IVA; tarifas reales, Connect, impuestos y reglas comerciales requieren validación. No se añade recargo por seleccionar tarjeta.</p>
    </div>:<p className="text-xs text-red-700">Indica una tarifa base válida de al menos $10 MXN.</p>}
    <p className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 p-3 text-xs font-bold">
      Pendiente: identidad Firebase verificable, aprobación de tarifa y cuentas Connect de prueba. No se solicitan ni retienen fondos desde esta pantalla.
    </p>
  </section>;
}
