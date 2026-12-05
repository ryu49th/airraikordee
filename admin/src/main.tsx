import '@fontsource/ibm-plex-sans-thai/400.css'
import '@fontsource/ibm-plex-sans-thai/500.css'
import '@fontsource/ibm-plex-sans-thai/600.css'
import '@fontsource/ibm-plex-sans-thai/700.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { demoSnapshot } from './demo'
import './styles.css'

createRoot(document.getElementById('root')!).render(<App snapshot={demoSnapshot()} demo />)
