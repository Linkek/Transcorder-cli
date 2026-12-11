import { createTheme, type SxProps, type Theme } from '@mui/material/styles'

// ─── Token type (shared shape for both dark and light modes) ────────────────
export interface AppTokens {
  // Core colors
  primary: string
  primaryLight: string
  primaryDark: string
  secondary: string
  secondaryLight: string
  secondaryDark: string

  // Status colors
  success: string
  error: string
  warning: string
  info: string

  // Backgrounds
  bgDefault: string
  bgPaper: string
  bgSurface: string
  bgGradient: string

  // Borders & dividers
  borderColor: string
  borderColorLight: string

  // Neutral / text
  textMuted: string
  textPrimary: string

  // Radii
  borderRadius: number
  borderRadiusSmall: number

  // Grid
  gridSpacing: number

  // Shadows
  glowPrimary: string
  glowSecondary: string
  cardShadow: string
}

// ─── Shared tokens (identical across both modes) ────────────────────────────
const sharedTokens = {
  // Core colors
  primary: '#7c4dff',
  primaryLight: '#b47cff',
  primaryDark: '#3f1dcb',
  secondary: '#00e5ff',
  secondaryLight: '#6effff',
  secondaryDark: '#00b2cc',

  // Status colors
  success: '#66bb6a',
  error: '#ef5350',
  warning: '#ffa726',
  info: '#42a5f5',

  // Radii
  borderRadius: 16,
  borderRadiusSmall: 10,

  // Grid
  gridSpacing: 2.5,

  // Shadows (glow effects)
  glowPrimary: '0 0 20px rgba(124, 77, 255, 0.15)',
  glowSecondary: '0 0 20px rgba(0, 229, 255, 0.1)',
} as const

// ─── Dark mode tokens ───────────────────────────────────────────────────────
const darkTokens: AppTokens = {
  ...sharedTokens,
  bgDefault: '#0a0e1a',
  bgPaper: '#111827',
  bgSurface: '#151c2e',
  bgGradient: 'linear-gradient(135deg, #0a0e1a 0%, #1a1040 100%)',
  borderColor: 'rgba(255, 255, 255, 0.06)',
  borderColorLight: 'rgba(255, 255, 255, 0.12)',
  textMuted: '#94a3b8',
  textPrimary: '#f1f5f9',
  cardShadow: '0 4px 24px rgba(0, 0, 0, 0.25)',
}

// ─── Light mode tokens ──────────────────────────────────────────────────────
const lightTokens: AppTokens = {
  ...sharedTokens,
  bgDefault: '#f5f5f9',
  bgPaper: '#ffffff',
  bgSurface: '#f8f9fc',
  bgGradient: 'linear-gradient(135deg, #f5f5f9 0%, #e8e0f0 100%)',
  borderColor: 'rgba(0, 0, 0, 0.08)',
  borderColorLight: 'rgba(0, 0, 0, 0.15)',
  textMuted: '#64748b',
  textPrimary: '#1e293b',
  cardShadow: '0 2px 12px rgba(0, 0, 0, 0.08)',
}

// ─── Get tokens for a given mode ────────────────────────────────────────────
export function getTokens(mode: 'dark' | 'light'): AppTokens {
  return mode === 'dark' ? darkTokens : lightTokens
}

// ─── Create MUI theme for a given mode ──────────────────────────────────────
export function createAppTheme(mode: 'dark' | 'light'): { theme: Theme; tokens: AppTokens } {
  const t = getTokens(mode)

  const muiTheme = createTheme({
    palette: {
      mode,
      primary: {
        main: t.primary,
        light: t.primaryLight,
        dark: t.primaryDark,
      },
      secondary: {
        main: t.secondary,
        light: t.secondaryLight,
        dark: t.secondaryDark,
      },
      background: {
        default: t.bgDefault,
        paper: t.bgPaper,
      },
      success: { main: t.success },
      error: { main: t.error },
      warning: { main: t.warning },
      info: { main: t.info },
      divider: t.borderColor,
      text: {
        primary: t.textPrimary,
        secondary: t.textMuted,
      },
    },
    typography: {
      fontFamily: '"Inter", "Roboto", "Helvetica", "Arial", sans-serif',
      h4: {
        fontWeight: 700,
      },
      h5: {
        fontWeight: 700,
      },
      h6: {
        fontWeight: 600,
      },
    },
    shape: {
      borderRadius: t.borderRadiusSmall,
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            scrollbarWidth: 'thin',
            scrollbarColor: `${t.borderColorLight} transparent`,
          },
        },
      },
      MuiCardContent: {
        styleOverrides: {
          root: {
            width: '100%',
            '&:last-child': { paddingBottom: 16 },
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            borderRadius: t.borderRadius,
            border: `1px solid ${t.borderColor}`,
            boxShadow: t.cardShadow,
            transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
            '&:hover': {
              borderColor: t.borderColorLight,
            },
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
          },
        },
      },
      MuiAccordion: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            background: t.bgSurface,
            border: `1px solid ${t.borderColor}`,
            borderRadius: `${t.borderRadiusSmall}px !important`,
            overflow: 'hidden',
            '&:before': { display: 'none' },
            transition: 'border-color 0.2s ease',
            '&:hover': {
              borderColor: t.borderColorLight,
            },
          },
        },
      },
      MuiAccordionSummary: {
        styleOverrides: {
          root: {
            minHeight: 52,
            '&.Mui-expanded': { minHeight: 52 },
          },
          content: {
            '&.Mui-expanded': { margin: '12px 0' },
          },
        },
      },
      MuiDivider: {
        styleOverrides: {
          root: {
            borderColor: t.borderColor,
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            fontWeight: 500,
            borderRadius: 8,
          },
        },
      },
      MuiButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 600,
            borderRadius: t.borderRadiusSmall,
          },
        },
      },
      MuiTableContainer: {
        styleOverrides: {
          root: {
            borderRadius: t.borderRadiusSmall,
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 500,
            fontSize: '0.9rem',
            minHeight: 48,
          },
        },
      },
    },
  })

  return { theme: muiTheme, tokens: t }
}

// ─── Backward-compatible static exports (dark theme defaults) ───────────────
// These ensure existing `import { tokens } from '../theme'` keep working.
const tokens = darkTokens

const sectionBox: SxProps<Theme> = {
  bgcolor: tokens.bgPaper,
  border: `1px solid ${tokens.borderColor}`,
  borderRadius: `${tokens.borderRadius}px`,
  p: { xs: 2, sm: 3 },
  boxShadow: tokens.cardShadow,
}

const pageHeaderSx: SxProps<Theme> = {
  mb: 0,
  fontSize: { xs: '1.25rem', sm: '1.5rem' },
  fontWeight: 700,
  letterSpacing: '-0.02em',
  background: `linear-gradient(135deg, ${tokens.textPrimary} 0%, ${tokens.textMuted} 100%)`,
  WebkitBackgroundClip: 'text',
  WebkitTextFillColor: 'transparent',
}

export { tokens, sectionBox, pageHeaderSx }

// Static dark theme for backward compatibility (used in main.tsx fallback)
export const theme = createAppTheme('dark').theme
