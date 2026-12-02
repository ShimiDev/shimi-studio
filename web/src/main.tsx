import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StoreProvider } from './store'
import { App } from './App'
import { AuthGate } from './Login'
import './styles.css'
import './colors.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate><StoreProvider><App /></StoreProvider></AuthGate>
  </StrictMode>,
)
