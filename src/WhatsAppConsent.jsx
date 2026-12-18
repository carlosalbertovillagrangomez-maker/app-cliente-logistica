import { useEffect, useRef, useState } from 'react';

const apiOrigin = import.meta.env.VITE_WHATSAPP_CONSENT_API_ORIGIN || 'https://sistema-transporte-seven.vercel.app';
const endpoint = `${apiOrigin.replace(/\/+$/, '')}/api/whatsapp/consent`;
const businessNumber = '526141301394';
const privacyNotice = 'https://www.triplogix.org/#privacidad';

function normalizePhone(value) {
  let number = String(value ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (/^521\d{10}$/.test(number)) number = `52${number.slice(3)}`;
  if (/^\d{10}$/.test(number)) number = `52${number}`;
  return /^52\d{10}$/.test(number) ? number : '';
}

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function loadPending(key) {
  try { return JSON.parse(localStorage.getItem(key)) || null; } catch { return null; }
}

function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep the current screen usable. */ }
}

async function checkConsent(action, role, phoneHash, code) {
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, role, phoneHash, code }), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('No pudimos comprobar la autorización. Intenta de nuevo.');
  return (await response.json()).state;
}

export default function WhatsAppConsent({ role, accountId, accountPhone }) {
  const number = normalizePhone(accountPhone);
  const storeKey = `triplogix-whatsapp-v1-${role}-${accountId}`;
  const [phoneHash, setPhoneHash] = useState('');
  const [saved, setSaved] = useState(() => loadPending(storeKey));
  const [state, setState] = useState('idle');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const generation = useRef(0);

  useEffect(() => {
    let mounted = true;
    if (!number || !globalThis.crypto?.subtle) return;
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(number)).then(result => {
      if (mounted) setPhoneHash(hex(new Uint8Array(result)));
    }).catch(() => { if (mounted) setMessage('No se pudo preparar la verificación del número.'); });
    return () => { mounted = false; };
  }, [number]);

  const code = saved?.phoneHash === phoneHash ? saved?.code : null;

  useEffect(() => {
    if (!code || !phoneHash) return;
    let mounted = true;
    async function refresh() {
      const currentGeneration = generation.current;
      try {
        const current = await checkConsent('status', role, phoneHash, code);
        if (mounted && generation.current === currentGeneration) { setState(current); setMessage(''); }
      } catch (error) {
        if (mounted && generation.current === currentGeneration) setMessage(error.message);
      }
    }
    function onResume() {
      if (document.visibilityState === 'visible') void refresh();
    }
    void refresh();
    document.addEventListener('visibilitychange', onResume);
    return () => { mounted = false; document.removeEventListener('visibilitychange', onResume); };
  }, [role, code, phoneHash]);

  const roleLabel = role === 'driver' ? 'conductor' : 'pasajero';
  const text = `Acepto recibir avisos operativos de TRIPLOGIX por WhatsApp como ${roleLabel}. Código: ${code}`;
  const whatsappLink = `https://wa.me/${businessNumber}?text=${encodeURIComponent(text)}`;
  const stopLink = `https://wa.me/${businessNumber}?text=BAJA`;

  async function toggle() {
    generation.current++;
    setMessage('');
    if (state !== 'active') {
      const next = { phoneHash, code: hex(crypto.getRandomValues(new Uint8Array(16))) };
      remember(storeKey, next);
      setState('pending');
      setSaved(next);
      return;
    }
    setBusy(true);
    try {
      const result = await checkConsent('withdraw', role, phoneHash, code);
      setState(result);
    } catch (error) { setMessage(error.message); }
    finally { generation.current++; setBusy(false); }
  }

  async function refreshStatus() {
    setBusy(true);
    setMessage('');
    try { setState(await checkConsent('status',role,phoneHash,code)); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  }

  if (!accountId) return null;

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2 text-slate-800" aria-label="Configuración de WhatsApp">
    <h2 className="text-sm font-black">Avisos de WhatsApp</h2>
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1 accent-emerald-700" checked={state === 'active'}
        disabled={!phoneHash || busy || Boolean(code && state === 'idle') || state === 'pending' || state === 'confirmation_required'} onChange={toggle} />
      <span>Acepto recibir avisos operativos de TRIPLOGIX por WhatsApp.</span>
    </label>
    {number ? <p className="text-xs text-slate-600">Número de tu cuenta terminado en {number.slice(-4)}.</p> :
      <p className="text-xs text-slate-600">Guarda un número mexicano válido en tu perfil para configurar los avisos.</p>}
    {state === 'pending' && <>
      <p className="text-xs">Envía el texto preparado desde tu número en WhatsApp para confirmar.</p>
      <div className="flex flex-wrap gap-3 text-sm font-bold">
        <a href={whatsappLink} target="_blank" rel="noreferrer" className="underline text-emerald-700">Confirmar en WhatsApp</a>
        <button type="button" disabled={busy} onClick={refreshStatus} className="underline">Comprobar estado</button>
      </div>
    </>}
    {code && state === 'idle' && <button type="button" disabled={busy} onClick={refreshStatus} className="text-sm underline">Comprobar estado</button>}
    {state === 'active' && <p role="status" className="text-xs text-emerald-700">Autorización confirmada. Desmarca la casilla para retirarla.</p>}
    {state === 'inactive' && <p role="status" className="text-xs">Avisos de WhatsApp desactivados.</p>}
    {state === 'confirmation_required' && <p role="status" className="text-xs">La autorización cambió en otro dispositivo. Envía BAJA desde WhatsApp para retirarla.</p>}
    {message && <p role="status" className="text-xs text-orange-800">{message}</p>}
    <p className="text-xs flex flex-wrap gap-3 text-slate-600"><a className="underline" href={privacyNotice} target="_blank" rel="noreferrer">Aviso de privacidad</a>
      <a className="underline" href={stopLink} target="_blank" rel="noreferrer">Dar de baja por WhatsApp</a>
    </p>
  </section>;
}
