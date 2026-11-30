import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { firebaseConfigurationError } from './firebase.js'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {firebaseConfigurationError ? <main role="alert" className="min-h-screen bg-slate-100 p-8 text-slate-900">
      <h1 className="text-xl font-bold">TRIPLOGIX · Entorno de pruebas bloqueado</h1>
      <p className="mt-3">{firebaseConfigurationError}</p>
    </main> : <App />}
  </StrictMode>,
)
