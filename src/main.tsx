import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { installGlobalErrorReporting } from './lib/errorLogs'
import { installChunkReload } from './lib/chunkReload'

registerSW({ immediate: true })
installChunkReload()
installGlobalErrorReporting()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
