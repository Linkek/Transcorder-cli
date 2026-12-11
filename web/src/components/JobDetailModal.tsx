import { useState } from 'react'
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
  Stack,
  Chip,
  Divider,
  Box,
  Tooltip,
  IconButton,
  Collapse,
  CircularProgress,
} from '@mui/material'
import Grid from '@mui/material/Grid2'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import TerminalIcon from '@mui/icons-material/Terminal'
import type { Job, LogEntry } from '../api'
import { getLogs } from '../api'
import { tokens } from '../theme'

interface Props {
  job: Job | null
  open: boolean
  onClose: () => void
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)} ${units[i]}`
}

function formatDuration(seconds: number | undefined): string {
  if (!seconds) return '—'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  if (h > 0) return `${h}h ${m}m ${s}s`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString()
}

const statusColors: Record<string, 'success' | 'error' | 'warning' | 'info' | 'default'> = {
  completed: 'success',
  failed: 'error',
  skipped: 'warning',
  pending: 'info',
  checking: 'info',
  preflight: 'info',
  transcoding: 'info',
  replacing: 'info',
}

function DetailRow({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <Grid size={{ xs: 12, sm: 6 }}>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.65rem', display: 'block', mb: 0.3 }}
      >
        {label}
      </Typography>
      <Typography
        variant="body2"
        sx={{
          fontWeight: 500,
          wordBreak: 'break-all',
          ...(mono ? { fontFamily: '"JetBrains Mono", "Fira Code", monospace', fontSize: '0.78rem' } : {}),
        }}
      >
        {value || '—'}
      </Typography>
    </Grid>
  )
}

function PathRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return <DetailRow label={label} value="—" />

  const handleCopy = () => {
    navigator.clipboard.writeText(value)
  }

  return (
    <Grid size={{ xs: 12 }}>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.65rem', display: 'block', mb: 0.3 }}
      >
        {label}
      </Typography>
      <Stack direction="row" spacing={0.5} alignItems="center">
        <Typography
          variant="body2"
          sx={{
            fontWeight: 500,
            wordBreak: 'break-all',
            fontFamily: '"JetBrains Mono", "Fira Code", monospace',
            fontSize: '0.78rem',
            flex: 1,
          }}
        >
          {value}
        </Typography>
        <Tooltip title="Copy path">
          <IconButton size="small" onClick={handleCopy} sx={{ color: tokens.textMuted, flexShrink: 0 }}>
            <ContentCopyIcon sx={{ fontSize: 14 }} />
          </IconButton>
        </Tooltip>
      </Stack>
    </Grid>
  )
}

const LEVEL_COLORS: Record<string, string> = {
  debug: tokens.textMuted,
  info: tokens.info,
  warn: tokens.warning,
  error: tokens.error,
  success: tokens.success,
}

export default function JobDetailModal({ job, open, onClose }: Props) {
  const [logs, setLogs] = useState<LogEntry[] | null>(null)
  const [logsLoading, setLogsLoading] = useState(false)
  const [logsOpen, setLogsOpen] = useState(false)

  if (!job) return null

  const elapsed = job.startedAt && job.completedAt
    ? Math.round((new Date(job.completedAt).getTime() - new Date(job.startedAt).getTime()) / 1000)
    : undefined

  const fileName = job.sourcePath.split('/').pop() || job.sourcePath

  const handleToggleLogs = async () => {
    if (logsOpen) {
      setLogsOpen(false)
      return
    }
    setLogsLoading(true)
    try {
      const entries = await getLogs(0, 500, fileName)
      setLogs(entries)
    } catch {
      setLogs([])
    } finally {
      setLogsLoading(false)
      setLogsOpen(true)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          bgcolor: tokens.bgPaper,
          border: `1px solid ${tokens.borderColor}`,
          borderRadius: `${tokens.borderRadius}px`,
        },
      }}
    >
      <DialogTitle sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1.5 }}>
        Job #{job.id}
        <Chip
          label={job.status}
          color={statusColors[job.status] || 'default'}
          size="small"
          variant="outlined"
        />
      </DialogTitle>

      <DialogContent>
        <Stack spacing={2.5}>
          {/* File Paths */}
          <Box>
            <Grid container spacing={1.5}>
              <PathRow label="Source Path" value={job.sourcePath} />
              <PathRow label="Output Path" value={job.outputPath} />
            </Grid>
          </Box>

          <Divider />

          {/* Media Info */}
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.65rem', mb: 1, display: 'block' }}>
              Media Information
            </Typography>
            <Grid container spacing={1.5}>
              <DetailRow label="Resolution" value={job.width && job.height ? `${job.width} x ${job.height}` : undefined} />
              <DetailRow label="Codec" value={job.codec} />
              <DetailRow label="HDR" value={job.isHDR ? <Chip label="HDR" size="small" color="secondary" variant="outlined" sx={{ height: 20 }} /> : 'No'} />
              <DetailRow label="File Size" value={formatBytes(job.fileSize ?? 0)} />
              <DetailRow label="Duration" value={formatDuration(job.duration)} />
              <DetailRow label="Profile" value={<Chip label={job.profileName} size="small" variant="outlined" sx={{ height: 20 }} />} />
            </Grid>
          </Box>

          <Divider />

          {/* Timing */}
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.65rem', mb: 1, display: 'block' }}>
              Timing
            </Typography>
            <Grid container spacing={1.5}>
              <DetailRow label="Created" value={formatDate(job.createdAt)} />
              <DetailRow label="Started" value={formatDate(job.startedAt)} />
              <DetailRow label="Completed" value={formatDate(job.completedAt)} />
              {elapsed !== undefined && (
                <DetailRow label="Elapsed" value={formatDuration(elapsed)} />
              )}
            </Grid>
          </Box>

          {/* Error */}
          {job.error && (
            <>
              <Divider />
              <Box>
                <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.65rem', mb: 0.5, display: 'block' }}>
                  Error
                </Typography>
                <Box
                  sx={{
                    bgcolor: 'rgba(239, 83, 80, 0.08)',
                    border: `1px solid rgba(239, 83, 80, 0.2)`,
                    borderRadius: `${tokens.borderRadiusSmall}px`,
                    p: 1.5,
                  }}
                >
                  <Typography
                    variant="body2"
                    sx={{
                      color: tokens.error,
                      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
                      fontSize: '0.78rem',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {job.error}
                  </Typography>
                </Box>
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>

      {/* Job Logs */}
      <Box sx={{ px: 3 }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={logsLoading ? <CircularProgress size={14} /> : <TerminalIcon />}
          onClick={handleToggleLogs}
          disabled={logsLoading}
          sx={{ mb: 1 }}
        >
          {logsOpen ? 'Hide Logs' : 'View Logs'}
        </Button>
        <Collapse in={logsOpen}>
          <Box
            sx={{
              bgcolor: 'rgba(0, 0, 0, 0.3)',
              border: `1px solid ${tokens.borderColor}`,
              borderRadius: `${tokens.borderRadiusSmall}px`,
              p: 1.5,
              maxHeight: 250,
              overflow: 'auto',
              fontFamily: '"JetBrains Mono", "Fira Code", monospace',
              fontSize: '0.72rem',
              lineHeight: 1.6,
              scrollbarWidth: 'thin',
              mb: 1,
            }}
          >
            {logs && logs.length === 0 && (
              <Typography variant="caption" sx={{ color: tokens.textMuted }}>
                No log entries found for this file
              </Typography>
            )}
            {logs && logs.map(entry => (
              <Box key={entry.id} sx={{ display: 'flex', gap: 0.5, py: 0.1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                <Box component="span" sx={{ color: tokens.textMuted, flexShrink: 0 }}>
                  {new Date(entry.timestamp).toLocaleTimeString('en-GB', { hour12: false })}
                </Box>
                <Box component="span" sx={{ color: LEVEL_COLORS[entry.level] || tokens.textMuted, fontWeight: 600, flexShrink: 0 }}>
                  [{entry.level.toUpperCase().slice(0, 3)}]
                </Box>
                <Box component="span" sx={{ color: entry.level === 'error' ? tokens.error : tokens.textPrimary, flex: 1 }}>
                  {entry.message}
                </Box>
              </Box>
            ))}
          </Box>
        </Collapse>
      </Box>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
