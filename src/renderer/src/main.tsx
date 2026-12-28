import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ContextMenuProvider } from './components/common/ContextMenu'
import { LeftAloneProvider } from './hooks/useLeftAlone'
import { applyTheme, storedTheme } from './lib/theme'
import { trackFocusMode } from './lib/focusMode'
import './lib/bridge'
import './index.css'

// Before the first paint, so a dark window never flashes light.
applyTheme(storedTheme())
trackFocusMode()

const root = document.getElementById('root')
if (root)
  createRoot(root).render(
    <LeftAloneProvider>
      <ContextMenuProvider>
        <App />
      </ContextMenuProvider>
    </LeftAloneProvider>
  )
