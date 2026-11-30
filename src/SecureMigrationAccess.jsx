import React,{useEffect,useRef,useState} from 'react';
import {onAuthStateChanged,createUserWithEmailAndPassword,signInWithEmailAndPassword,
  sendEmailVerification,sendPasswordResetEmail,signOut} from 'firebase/auth';
import {auth,usingStagingFirebase} from './firebase.js';
import {apiEndpoint} from './triplogixApi.js';

/**
 * Piloto de acceso seguro, exclusivamente en Preview con feature flag.
 * El correo verificado NO basta para tomar un expediente: se requiere
 * invitación temporal emitida tras validación humana por el operador.
 * No usa las contraseñas heredadas ni ID/telefono enviados como identidad.
 */
export default function SecureMigrationAccess({role,onLinked}){
  const callback=useRef(onLinked);
  useEffect(()=>{callback.current=onLinked;},[onLinked]);
  const [user,setUser]=useState(null);
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [invite,setInvite]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [opened,setOpened]=useState(false);
  const endpoint=(path)=>apiEndpoint('/api/auth-migration/'+path,'auth');
  const loadProfile=async(current)=>{
    if(!current?.emailVerified)return false;
    const token=await current.getIdToken();
    const res=await fetch(endpoint('me?role='+encodeURIComponent(role)),{
      headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',credentials:'omit'
    });
    if(res.status===404)return false;
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||'No se pudo recuperar el expediente');
    if(data.role!==role||!data.profile?.id)throw new Error('El expediente pertenece a otra aplicación');
    callback.current?.(data.profile);
    return true;
  };
  useEffect(()=>{
    if(!usingStagingFirebase)return undefined;
    let alive=true;
    const unsubscribe=onAuthStateChanged(auth,async next=>{
      if(!alive)return;
      setUser(next);
      if(next?.emailVerified){
        try{await loadProfile(next);}catch(err){if(alive)setError(err.message);}
      }
    });
    return ()=>{alive=false;unsubscribe();};
    // Cada app monta este componente únicamente mientras muestra su login.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[role]);
  const run=async action=>{
    setBusy(true);setError('');setNotice('');
    try{await action();}
    catch(e){
      const friendly={
        'auth/email-already-in-use':'Ese correo ya existe. Utiliza Iniciar sesión.',
        'auth/invalid-credential':'Correo o contraseña incorrectos.',
        'auth/weak-password':'Usa una contraseña segura y diferente de la anterior.',
        'auth/too-many-requests':'Demasiados intentos; inténtalo más tarde.'
      };
      setError(friendly[e.code]||e.message||'No fue posible completar el acceso seguro');
    }finally{setBusy(false);}
  };
  const register=()=>run(async()=>{
    if(password.length<12)throw new Error('La contraseña nueva debe tener al menos 12 caracteres.');
    const result=await createUserWithEmailAndPassword(auth,email.trim(),password);
    await sendEmailVerification(result.user);
    setNotice('Revisa tu correo y abre el enlace de verificación. Después pulsa «Ya verifiqué».');
    setPassword('');
  });
  const login=()=>run(async()=>{
    const credential=await signInWithEmailAndPassword(auth,email.trim(),password);
    setPassword('');
    await credential.user.reload();
    if(credential.user.emailVerified){
      if(!await loadProfile(credential.user))
        setNotice('Identidad verificada. Solicita a administración una invitación para vincular tu expediente existente.');
    }else setNotice('Debes verificar el correo antes de vincular la cuenta.');
  });
  const reload=()=>run(async()=>{
    const current=auth.currentUser;
    if(!current)throw new Error('Inicia sesión con Firebase primero');
    await current.reload();
    await current.getIdToken(true);
    setUser(auth.currentUser);
    if(current.emailVerified){
      if(!await loadProfile(current))setNotice('Correo verificado. Introduce la invitación del administrador.');
    }else setNotice('Stripe seguirá bloqueado hasta confirmar tu correo electrónico.');
  });
  const link=()=>run(async()=>{
    const current=auth.currentUser;
    if(!current?.emailVerified)throw new Error('Primero confirma tu correo electrónico');
    if(!invite.trim())throw new Error('Introduzca la invitación privada');
    const token=await current.getIdToken(true);
    const res=await fetch(endpoint('claim'),{
      method:'POST',redirect:'error',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({role,invite:invite.trim()})
    });
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw new Error(data.error||'No se pudo vincular el expediente');
    setInvite('');
    await loadProfile(current);
  });
  const reset=()=>run(async()=>{
    if(!email.trim())throw new Error('Escribe primero tu correo electrónico');
    await sendPasswordResetEmail(auth,email.trim());
    setNotice('Si el correo está registrado, recibirás instrucciones para restablecer la contraseña de Firebase.');
  });
  if(!usingStagingFirebase)return <div className="mt-4 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
    El acceso seguro de prueba está bloqueado hasta configurar un proyecto Firebase staging independiente. Ningún usuario se creará en Firebase de producción.
  </div>;
  return <section className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-left space-y-3">
    <button type="button" onClick={()=>setOpened(prev=>!prev)}
      className="w-full flex items-center justify-between text-xs font-black text-blue-900">
      <span>🔐 Acceso seguro Firebase · Piloto de migración</span><span>{opened?'−':'+'}</span>
    </button>
    {opened&&<>
      <p className="text-[11px] text-slate-600">Conserva tus viajes y expediente. Para activar el acceso verificado, debes confirmar tu correo y recibir una invitación de administración. No utilices la contraseña anterior.</p>
      {!user&&<>
        <input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)}
          placeholder="Correo personal verificado" className="w-full p-3 rounded-xl border text-sm"/>
        <input type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}
          placeholder="Contraseña nueva (mínimo 12 caracteres)" className="w-full p-3 rounded-xl border text-sm"/>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={login} className="rounded-xl bg-slate-800 text-white text-xs font-bold p-3 disabled:opacity-40">Iniciar sesión</button>
          <button type="button" disabled={busy} onClick={register} className="rounded-xl bg-blue-700 text-white text-xs font-bold p-3 disabled:opacity-40">Crear acceso</button>
        </div>
        <button type="button" disabled={busy} onClick={reset} className="text-xs text-blue-800 font-bold">Recuperar contraseña de Firebase</button>
      </>}
      {user&&<>
        <p className="text-xs text-slate-700">Correo: <b>{user.email}</b></p>
        <p className={'text-xs font-bold '+(user.emailVerified?'text-green-700':'text-amber-800')}>
          {user.emailVerified?'✓ Correo verificado':'Correo pendiente de confirmar'}
        </p>
        {!user.emailVerified&&<button type="button" disabled={busy} onClick={()=>run(async()=>{
          await sendEmailVerification(auth.currentUser);setNotice('Enviamos otro correo de verificación.');
        })} className="text-xs text-blue-700 font-bold">Reenviar verificación</button>}
        <button type="button" disabled={busy} onClick={reload} className="block text-xs text-blue-800 font-bold">Ya verifiqué / recuperar expediente vinculado</button>
        {user.emailVerified&&<>
          <textarea rows={2} value={invite} onChange={e=>setInvite(e.target.value)}
            placeholder="Pega aquí la invitación privada y temporal entregada por administración"
            className="w-full p-3 rounded-xl border text-xs"/>
          <button type="button" disabled={busy} onClick={link} className="w-full rounded-xl bg-blue-700 text-white text-xs font-black p-3 disabled:opacity-40">
            Vincular mi expediente existente
          </button>
        </>}
        <button type="button" disabled={busy} onClick={()=>run(async()=>{await signOut(auth);setUser(null);})}
          className="text-xs text-slate-600 font-bold">Salir de Firebase</button>
      </>}
      {notice&&<p role="status" className="text-xs text-green-700">{notice}</p>}
      {error&&<p role="alert" className="text-xs text-red-700">{error}</p>}
    </>}
  </section>;
}
