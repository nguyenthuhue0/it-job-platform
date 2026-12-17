import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { startI18n } from './i18n'
import { startEffects } from './theme/effects'

// a dictionary that fails to load must never keep the site from opening
startI18n()
  .catch((e) => console.error('i18n:', e))
  .finally(() => {
    createRoot(document.getElementById('root')).render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
    startEffects()
  })
