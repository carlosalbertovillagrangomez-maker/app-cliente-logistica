import React,{useMemo,useState} from 'react';
import {calculateConnectQuote,toCents,fromCents} from './stripeConnectQuote.js';

/** Simulación sin cobros: comisión Mauricio 10% del total, fee Stripe al conductor. */
export default function StripeConnectSandboxPreview(){
  const [total,setTotal]=useState('100');
  const quote=useMemo(()=>{
    try{return calculateConnectQuote({
      baseFareCents:toCents(Number(total)),
      processingRateBps:360,processingFixedCents:300,
      processingTaxBps:1600,connectEstimatedFeeCents:0
    });}catch{return null;}
  },[total]);
  const mxn=cents=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(fromCents(cents));
  return <section className="rounded-2xl border-2 border-blue-200 bg-blue-50 p-4 sm:p-5 mt-5 space-y-3" aria-label="Simulador de reparto Stripe Connect">
    <div className="flex gap-2 items-center flex-wrap">
      <span className="text-[10px] font-black uppercase bg-blue-700 text-white px-2.5 py-1 rounded-full">Simulación · Sin cobros</span>
      <h2 className="text-lg font-black text-slate-900">Stripe Connect: 10% Mauricio, resto menos Stripe para conductor</h2>
    </div>
    <p className="text-xs text-slate-700">El precio que ve y acepta el cliente es el TOTAL. Mauricio conserva 10% de ese monto y el conductor recibe el restante después de las comisiones reales de Stripe.</p>
    <label className="text-xs font-bold text-slate-700 block">
      Precio total del viaje mostrado al cliente (MXN)
      <input className="block mt-1 w-full sm:max-w-xs bg-white border border-blue-200 rounded-lg p-2.5"
        inputMode="decimal" type="number" min="10" step="0.01" value={total} onChange={e=>setTotal(e.target.value)}/>
    </label>
    {quote?<div className="grid grid-cols-2 gap-2 text-xs">
      <div className="col-span-2 bg-white rounded-xl p-3 border border-blue-100">
        <span className="text-slate-500">Importe total cobrado al cliente</span>
        <p className="text-2xl font-black text-slate-900">{mxn(quote.totalCents)}</p>
      </div>
      <div className="bg-white rounded-xl p-3 border border-blue-100">
        <span className="text-slate-500">Mauricio · 10% del total</span>
        <p className="font-black text-lg text-slate-900">{mxn(quote.commissionCents)}</p>
      </div>
      <div className="bg-white rounded-xl p-3 border border-blue-100">
        <span className="text-slate-500">Conductor · pago estimado</span>
        <p className="font-black text-lg text-slate-900">{mxn(quote.estimatedDriverCents)}</p>
      </div>
      <p className="col-span-2 text-[11px] text-slate-600">
        Comisión estimada de Stripe: {mxn(quote.estimatedProcessingCents)}, descontada de la parte del conductor.
        Ejemplo de simulación: 3.6% + $3 MXN más IVA; no representa necesariamente la comisión final.
      </p>
    </div>:<p className="text-xs text-red-700">El importe debe cubrir la comisión de la plataforma, Stripe y un saldo positivo para el conductor.</p>}
    <p className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 p-3 text-xs font-bold">
      No se realizan cargos desde esta pantalla. El pago definitivo del conductor se calcula después de capturar el viaje con la comisión real de Stripe; otras tarifas Connect pueden requerir conciliación adicional.
    </p>
  </section>;
}
