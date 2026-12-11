import { createContext, useContext, useState, useMemo, useCallback, type ReactNode } from 'react'
import { ThemeProvider as MuiThemeProvider, CssBaseline } from '@mui/material'
import { createAppTheme, type AppTokens } from '../theme'

type ThemeMode = 'dark' | 'light'

const STORAGE_KEY = 'transcorder-theme'

interface ThemeModeContextValue {
  mode: ThemeMode
  toggleTheme: () => void
  tokens: AppTokens
}

const ThemeModeContext = createContext<ThemeModeContextValue | null>(null)

function getStoredMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') {
      return stored
    }
  } catch {
    // localStorage may be unavailable
  }
  return 'dark'
}

export function useThemeMode(): ThemeModeContextValue {
  const ctx = useContext(ThemeModeContext)
  if (!ctx) {
    throw new Error('useThemeMode must be used within an AppThemeProvider')
  }
  return ctx
}

interface AppThemeProviderProps {
  children: ReactNode
}

export default function AppThemeProvider({ children }: AppThemeProviderProps) {
  const [mode, setMode] = useState<ThemeMode>(getStoredMode)

  const toggleTheme = useCallback(() => {
    setMode((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark'
      try {
        localStorage.setItem(STORAGE_KEY, next)
      } catch {
        // localStorage may be unavailable
      }
      return next
    })
  }, [])

  const { theme, tokens } = useMemo(() => createAppTheme(mode), [mode])

  const contextValue = useMemo<ThemeModeContextValue>(
    () => ({ mode, toggleTheme, tokens }),
    [mode, toggleTheme, tokens],
  )

  return (
    <ThemeModeContext.Provider value={contextValue}>
      <MuiThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </MuiThemeProvider>
    </ThemeModeContext.Provider>
  )
}
