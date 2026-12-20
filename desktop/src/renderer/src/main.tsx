import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme.css'
import { Root } from './App'

document.documentElement.dataset.platform = window.piko.platform
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
