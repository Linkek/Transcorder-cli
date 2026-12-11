import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  Box,
  Typography,
  IconButton,
  Chip,
  Tooltip,
  FormControlLabel,
  Switch,
  TextField,
  InputAdornment,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material'
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep'
import VerticalAlignBottomIcon from '@mui/icons-material/VerticalAlignBottom'
import SearchIcon from '@mui/icons-material/Search'
import { tokens, sectionBox } from '../theme'
import type { LogEntry } from '../api'

const LEVEL_COLORS: Record<string, string> = {
  debug: tokens.textMuted,
  info: tokens.info,
  warn: tokens.warning,
  error: tokens.error,
  success: tokens.success,
}

const LEVEL_LABELS: Record<string, string> = {
  debug: 'DBG',
  info: 'INF',
  warn: 'WRN',
  error: 'ERR',
  success: 'OK',
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleTimeString('en-GB', { hour12: false }) +
    '.' + String(d.getMilliseconds()).padStart(3, '0')
}

export default function LogsView() {
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [autoScroll, setAutoScroll] = useState(true)
  const [showDebug, setShowDebug] = useState(false)
  const [search, setSearch] = useState('')
  const [levelFilter, setLevelFilter] = useState<string[]>([])
  const containerRef = useRef<HTMLDivElement>(null)
  const isAtBottomRef = useRef(true)

  // SSE connection for real-time log streaming (with credentials for auth)
  useEffect(() => {
    let aborted = false
    const controller = new AbortController()

    async function connectSSE() {
      while (!aborted) {
        try {
          const res = await fetch('/api/logs/stream', {
            credentials: 'include',
            signal: controller.signal,
          })
          if (!res.ok || !res.body) break
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''

          while (!aborted) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''
            for (const line of lines) {
              if (!line.startsWith('data: ')) continue
              try {
                const entry: LogEntry = JSON.parse(line.slice(6))
                setEntries(prev => {
                  if (prev.length > 0 && prev[prev.length - 1].id >= entry.id) return prev
                  const updated = [...prev, entry]
                  return updated.length > 2000 ? updated.slice(-1500) : updated
                })
              } catch { /* ignore parse errors */ }
            }
          }
        } catch (err) {
          if (aborted) break
        }
        // Reconnect after 2s on disconnect
        if (!aborted) await new Promise(r => setTimeout(r, 2000))
      }
    }

    connectSSE()

    return () => {
      aborted = true
      controller.abort()
    }
  }, [])

  // Auto-scroll to bottom when new entries arrive
  useEffect(() => {
    if (autoScroll && isAtBottomRef.current && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
    }
  }, [entries, autoScroll])

  const handleScroll = useCallback(() => {
    if (!containerRef.current) return
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current
    isAtBottomRef.current = scrollHeight - scrollTop - clientHeight < 40
  }, [])

  const scrollToBottom = useCallback(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight
      isAtBottomRef.current = true
    }
  }, [])

  const clearLogs = useCallback(() => {
    setEntries([])
  }, [])

  const filtered = useMemo(() => {
    let result = entries

    // Level filter
    if (!showDebug) {
      result = result.filter(e => e.level !== 'debug')
    }
    if (levelFilter.length > 0) {
      result = result.filter(e => levelFilter.includes(e.level))
    }

    // Search filter
    if (search.trim()) {
      const term = search.toLowerCase()
      result = result.filter(e => e.message.toLowerCase().includes(term))
    }

    return result
  }, [entries, showDebug, levelFilter, search])

  // Count by level for badges
  const levelCounts = useMemo(() => {
    const counts: Record<string, number> = { error: 0, warn: 0, info: 0, success: 0 }
    for (const e of entries) {
      if (e.level in counts) counts[e.level]++
    }
    return counts
  }, [entries])

  const handleLevelFilter = (_: React.MouseEvent, newLevels: string[]) => {
    setLevelFilter(newLevels)
  }

  return (
    <Box sx={{ ...sectionBox, p: 0, display: 'flex', flexDirection: 'column', height: 'calc(100vh - 140px)' }}>
      {/* Toolbar */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          px: 2,
          py: 1,
          borderBottom: `1px solid ${tokens.borderColor}`,
          flexShrink: 0,
          flexWrap: 'wrap',
        }}
      >
        <Typography variant="subtitle2" sx={{ fontWeight: 600, mr: 1 }}>
          Live Logs
        </Typography>

        {/* Search */}
        <TextField
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search logs..."
          size="small"
          sx={{
            width: 200,
            '& .MuiOutlinedInput-root': { height: 30, fontSize: '0.78rem' },
          }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ fontSize: 16, color: tokens.textMuted }} />
                </InputAdornment>
              ),
            },
          }}
        />

        {/* Level filter toggles */}
        <ToggleButtonGroup
          value={levelFilter}
          onChange={handleLevelFilter}
          size="small"
          sx={{
            '& .MuiToggleButton-root': {
              height: 26,
              fontSize: '0.65rem',
              fontWeight: 600,
              px: 1,
              textTransform: 'none',
              border: `1px solid ${tokens.borderColorLight}`,
            },
          }}
        >
          <ToggleButton value="error" sx={{ color: tokens.error, '&.Mui-selected': { bgcolor: 'rgba(239,83,80,0.15)', color: tokens.error } }}>
            ERR {levelCounts.error > 0 && `(${levelCounts.error})`}
          </ToggleButton>
          <ToggleButton value="warn" sx={{ color: tokens.warning, '&.Mui-selected': { bgcolor: 'rgba(255,167,38,0.15)', color: tokens.warning } }}>
            WRN {levelCounts.warn > 0 && `(${levelCounts.warn})`}
          </ToggleButton>
          <ToggleButton value="info" sx={{ color: tokens.info, '&.Mui-selected': { bgcolor: 'rgba(66,165,245,0.15)', color: tokens.info } }}>
            INF
          </ToggleButton>
          <ToggleButton value="success" sx={{ color: tokens.success, '&.Mui-selected': { bgcolor: 'rgba(102,187,106,0.15)', color: tokens.success } }}>
            OK
          </ToggleButton>
        </ToggleButtonGroup>

        <Box sx={{ flex: 1 }} />

        <Chip
          label={`${filtered.length} / ${entries.length}`}
          size="small"
          variant="outlined"
          sx={{ borderColor: tokens.borderColorLight, color: tokens.textMuted, fontSize: '0.65rem', height: 22 }}
        />

        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={showDebug}
              onChange={(_, v) => setShowDebug(v)}
              sx={{ '& .MuiSwitch-switchBase.Mui-checked': { color: tokens.primary } }}
            />
          }
          label={<Typography variant="caption" sx={{ color: tokens.textMuted, fontSize: '0.7rem' }}>Debug</Typography>}
          sx={{ m: 0 }}
        />

        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={autoScroll}
              onChange={(_, v) => setAutoScroll(v)}
              sx={{ '& .MuiSwitch-switchBase.Mui-checked': { color: tokens.primary } }}
            />
          }
          label={<Typography variant="caption" sx={{ color: tokens.textMuted, fontSize: '0.7rem' }}>Auto-scroll</Typography>}
          sx={{ m: 0 }}
        />

        <Tooltip title="Scroll to bottom">
          <IconButton size="small" onClick={scrollToBottom} sx={{ color: tokens.textMuted }}>
            <VerticalAlignBottomIcon fontSize="small" />
          </IconButton>
        </Tooltip>

        <Tooltip title="Clear log view">
          <IconButton size="small" onClick={clearLogs} sx={{ color: tokens.textMuted }}>
            <DeleteSweepIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>

      {/* Log entries */}
      <Box
        ref={containerRef}
        onScroll={handleScroll}
        sx={{
          flex: 1,
          overflow: 'auto',
          fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", monospace',
          fontSize: '0.78rem',
          lineHeight: 1.7,
          px: 2,
          py: 1,
          scrollbarWidth: 'thin',
          scrollbarColor: `${tokens.borderColorLight} transparent`,
        }}
      >
        {filtered.length === 0 ? (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
            <Typography variant="body2" sx={{ color: tokens.textMuted }}>
              {search ? 'No matching log entries' : 'Waiting for log entries...'}
            </Typography>
          </Box>
        ) : (
          filtered.map(entry => {
            // Highlight search match
            const msg = entry.message
            let content: React.ReactNode = msg
            if (search.trim()) {
              const idx = msg.toLowerCase().indexOf(search.toLowerCase())
              if (idx >= 0) {
                content = (
                  <>
                    {msg.slice(0, idx)}
                    <Box component="span" sx={{ bgcolor: 'rgba(255, 235, 59, 0.25)', borderRadius: '2px', px: '2px' }}>
                      {msg.slice(idx, idx + search.length)}
                    </Box>
                    {msg.slice(idx + search.length)}
                  </>
                )
              }
            }

            return (
              <Box
                key={entry.id}
                sx={{
                  display: 'flex',
                  gap: 1,
                  py: 0.15,
                  '&:hover': { bgcolor: 'rgba(255, 255, 255, 0.02)' },
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                }}
              >
                <Box
                  component="span"
                  sx={{ color: tokens.textMuted, flexShrink: 0, userSelect: 'none' }}
                >
                  {formatTimestamp(entry.timestamp)}
                </Box>
                <Box
                  component="span"
                  sx={{
                    color: LEVEL_COLORS[entry.level] || tokens.textMuted,
                    fontWeight: 600,
                    flexShrink: 0,
                    minWidth: '2.5em',
                    userSelect: 'none',
                  }}
                >
                  [{LEVEL_LABELS[entry.level] || entry.level.toUpperCase()}]
                </Box>
                <Box
                  component="span"
                  sx={{
                    color: entry.level === 'error' ? tokens.error
                      : entry.level === 'warn' ? tokens.warning
                      : tokens.textPrimary,
                    flex: 1,
                  }}
                >
                  {content}
                </Box>
              </Box>
            )
          })
        )}
      </Box>
    </Box>
  )
}
