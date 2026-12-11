import { createContext, useContext, useState, useCallback, type ReactNode } from 'react'
import { Snackbar, Alert, Stack } from '@mui/material'
import { tokens } from '../theme'

type Severity = 'success' | 'error' | 'warning' | 'info'

interface Notification {
  id: number
  message: string
  severity: Severity
}

type NotifyFn = (message: string, severity?: Severity) => void

const NotificationContext = createContext<NotifyFn>(() => {})

export function useNotify(): NotifyFn {
  return useContext(NotificationContext)
}

let nextId = 0

export default function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([])

  const notify = useCallback<NotifyFn>((message, severity = 'success') => {
    const id = nextId++
    setNotifications(prev => [...prev.slice(-2), { id, message, severity }])
    setTimeout(() => {
      setNotifications(prev => prev.filter(n => n.id !== id))
    }, 4000)
  }, [])

  const handleClose = (id: number) => {
    setNotifications(prev => prev.filter(n => n.id !== id))
  }

  return (
    <NotificationContext.Provider value={notify}>
      {children}
      <Stack
        spacing={1}
        sx={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          zIndex: 9999,
          maxWidth: 400,
        }}
      >
        {notifications.map(n => (
          <Snackbar
            key={n.id}
            open
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            sx={{ position: 'static' }}
          >
            <Alert
              severity={n.severity}
              variant="filled"
              onClose={() => handleClose(n.id)}
              sx={{
                width: '100%',
                boxShadow: `0 4px 20px rgba(0,0,0,0.4)`,
                border: `1px solid ${tokens.borderColorLight}`,
              }}
            >
              {n.message}
            </Alert>
          </Snackbar>
        ))}
      </Stack>
    </NotificationContext.Provider>
  )
}
