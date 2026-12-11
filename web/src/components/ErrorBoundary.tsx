import { Component, type ReactNode } from 'react'
import { Box, Typography, Button } from '@mui/material'
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  error: Error | null
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (this.state.hasError) {
      return (
        <Box
          display="flex"
          flexDirection="column"
          alignItems="center"
          justifyContent="center"
          minHeight="60vh"
          p={4}
          textAlign="center"
        >
          <ErrorOutlineIcon sx={{ fontSize: 64, color: '#ef5350', opacity: 0.6, mb: 2 }} />
          <Typography variant="h5" fontWeight={700} gutterBottom>
            Something went wrong
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 500, mb: 1 }}>
            An unexpected error occurred in the UI. You can try reloading or resetting the view.
          </Typography>
          {this.state.error && (
            <Box
              sx={{
                bgcolor: 'rgba(239, 83, 80, 0.08)',
                border: '1px solid rgba(239, 83, 80, 0.2)',
                borderRadius: 2,
                p: 2,
                mt: 1,
                mb: 2,
                maxWidth: 600,
                width: '100%',
              }}
            >
              <Typography
                variant="body2"
                sx={{
                  fontFamily: '"JetBrains Mono", "Fira Code", monospace',
                  fontSize: '0.78rem',
                  color: '#ef5350',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                {this.state.error.message}
              </Typography>
            </Box>
          )}
          <Box display="flex" gap={1}>
            <Button variant="contained" onClick={this.handleReset}>
              Try Again
            </Button>
            <Button variant="outlined" onClick={() => window.location.reload()}>
              Reload Page
            </Button>
          </Box>
        </Box>
      )
    }

    return this.props.children
  }
}
