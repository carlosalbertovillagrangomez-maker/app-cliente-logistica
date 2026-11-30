import {useMemo,useState} from 'react';
import {loadStripe} from '@stripe/stripe-js/pure';
import {Elements,CardElement,useElements,useStripe} from '@stripe/react-stripe-js';
import {auth,usingStagingFirebase} from './firebase.js';
import {requestTestTrip} from './triplogixApi.js';

function CardAuthorization({clientSecret,profile,onResult}) {
  const stripe=useStripe(),elements=useElements();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const confirm=async event=>{
    event.preventDefault();setError('');
    if(!stripe || !elements)return;
    if(!auth.currentUser?.emailVerified || auth.currentUser.uid!==profile.authUid){setError('Vuelve a verificar tu identidad.');return;}
    setBusy(true);
    try {
      const result=await stripe.confirmCardPayment(clientSecret,{payment_method:{card:elements.getElement(CardElement)}});
      if(result.error)throw new Error(result.error.message);
      if(result.paymentIntent?.livemode!==false)throw new Error('Respuesta incompatible con Stripe TEST.');
      onResult(result.paymentIntent.status);
    }catch(e){setError(e.message || 'No se pudo completar la autorización.');}
    finally{setBusy(false);}
  };
  return <form onSubmit={confirm} className="space-y-3">
    <p className="text-xs text-slate-600">Utiliza una tarjeta oficial de pruebas. Stripe puede pedir autenticación adicional 3DS.</p>
    <div className="border rounded-xl bg-white p-4"><CardElement /></div>
    <button disabled={busy || !stripe} className="w-full bg-blue-800 text-white rounded-xl p-3 font-bold disabled:opacity-40">
      {busy?'Autorizando…':'Autorizar importe en Stripe TEST'}
    </button>
    {error&&<p role="alert" className="text-xs text-red-700">{error}</p>}
  </form>;
}

/** Actual central-backend flow in the existing wallet; no simulated payment result. */
export default function StripeTripAuthorization({tripId,profile}) {
  const [quote,setQuote]=useState(null),[accepted,setAccepted]=useState(false),[consent,setConsent]=useState(false);
  const [payment,setPayment]=useState(null),[key,setKey]=useState(''),[status,setStatus]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const stripePromise=useMemo(()=>key?loadStripe(key):null,[key]);
  const request=(action,body)=>requestTestTrip({auth,profile,tripId,action,body,staging:usingStagingFirebase,
    enabled:import.meta.env.VITE_TRIPLOGIX_STRIPE_SANDBOX==='true'});
  const run=async action=>{setBusy(true);setError('');try{await action();}catch(e){setError(e.message);}finally{setBusy(false);}};
  const load=()=>run(async()=>{
    const {result,config}=await request('quote');
    if(result.tripId!==tripId || !Number.isSafeInteger(result.quote?.totalCents) || result.quote.totalCents<1000)
      throw new Error('La tarifa aprobada no está disponible.');
    setQuote(result);setKey(config.publishableKey);setConsent(false);setPayment(null);setStatus('');
    setAccepted(['accepted_by_client','awaiting_card_confirmation'].includes(result.state));
  });
  const authorize=()=>run(async()=>{
    if(!consent || !quote)throw new Error('Debes aceptar el importe exacto del viaje.');
    if(!accepted){await request('accept-quote',{accepted:true,totalCents:quote.quote.totalCents});setAccepted(true);}
    const {result}=await request('authorize');
    if(!/^pi_[A-Za-z0-9]+$/.test(result.id || '') || !/^pi_[A-Za-z0-9]+_secret_[A-Za-z0-9]+$/.test(result.clientSecret || '') ||
      result.quote?.totalCents!==quote.quote.totalCents)throw new Error('La autorización no coincide con la tarifa aceptada.');
    setStatus(result.status);setPayment(result);
  });
  const needsCard=payment && ['requires_payment_method','requires_confirmation','requires_action'].includes(status);
  const canAuthorize=quote && ['waiting_for_customer_acceptance','accepted_by_client','awaiting_card_confirmation'].includes(quote.state);
  return <section className="my-5 p-4 rounded-2xl border border-blue-200 bg-blue-50 space-y-3" aria-label="Autorización del viaje en pruebas">
    <h2 className="font-black text-slate-900">Autorizar este viaje · Stripe TEST</h2>
    <p className="text-xs text-slate-600">El total requiere aprobación de despacho. La autorización reserva el importe en pruebas; la captura se realiza después del viaje.</p>
    <button disabled={busy} onClick={load} className="text-sm font-bold text-blue-800 disabled:opacity-40">Consultar tarifa aprobada</button>
    {quote&&<div className="rounded-xl bg-white p-3 space-y-2">
      <p className="text-2xl font-black">{new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(quote.quote.totalCents/100)}</p>
      <p className="text-xs text-slate-600">Estado: {quote.state}</p>
      {canAuthorize&&<>
        <label className="text-xs flex gap-2 items-start"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} />Acepto exactamente este precio total del viaje en MXN.</label>
        <button disabled={busy || !consent} onClick={authorize} className="rounded-lg bg-blue-800 text-white p-3 text-sm font-bold disabled:opacity-40">Continuar autorización de prueba</button>
      </>}
    </div>}
    {needsCard&&<Elements stripe={stripePromise} key={payment.id}><CardAuthorization clientSecret={payment.clientSecret} profile={profile} onResult={setStatus}/></Elements>}
    {status&&<p role="status" className="text-xs font-bold text-slate-700">{status==='requires_capture'
      ?'Importe autorizado en Stripe TEST. Pendiente de viaje, revisión final y captura.':status==='succeeded'
        ?'Stripe informa una captura. La confirmación contable y la liquidación dependen del webhook y de despacho.':'Estado de Stripe TEST: '+status}</p>}
    {error&&<p role="alert" className="text-xs text-red-700">{error}</p>}
  </section>;
}
