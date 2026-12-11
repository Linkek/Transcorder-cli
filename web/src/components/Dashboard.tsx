import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  Stack,
  Chip,
  LinearProgress,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  CircularProgress,
} from '@mui/material'
import Grid from '@mui/material/Grid2'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import ErrorIcon from '@mui/icons-material/Error'
import SkipNextIcon from '@mui/icons-material/SkipNext'
import PendingIcon from '@mui/icons-material/Pending'
import SavingsIcon from '@mui/icons-material/Savings'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import PauseIcon from '@mui/icons-material/Pause'
import StorageIcon from '@mui/icons-material/Storage'
import SpeedIcon from '@mui/icons-material/Speed'
import MemoryIcon from '@mui/icons-material/Memory'
import HdrAutoIcon from '@mui/icons-material/HdrAuto'
import SearchIcon from '@mui/icons-material/Search'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import FolderOpenIcon from '@mui/icons-material/FolderOpen'
import TimelapseIcon from '@mui/icons-material/Timelapse'
import { getStats, getWorkers, pauseQueue, resumeQueue, triggerScan, getJobs } from '../api'
import type { WorkerState, Job } from '../api'
import { tokens, sectionBox, pageHeaderSx } from '../theme'
import { useNotify } from './NotificationProvider'
import ConfirmDialog from './ConfirmDialog'
import SystemDiagnostics from './SystemDiagnostics'

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)} ${units[i]}`
}

interface StatCardProps {
  title: string
  value: string | number
  icon: React.ReactNode
  color: string
  subtitle?: string
}

function StatCard({ title, value, icon, color, subtitle }: StatCardProps) {
  return (
    <Card
      sx={{
        height: '100%',
        bgcolor: tokens.bgSurface,
        position: 'relative',
        overflow: 'hidden',
        '&::before': {
          content: '""',
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 3,
          background: color,
          opacity: 0.7,
        },
      }}
    >
      <CardContent sx={{ p: 2.5 }}>
        <Box display="flex" justifyContent="space-between" alignItems="flex-start">
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em', mb: 0.5 }}>
              {title}
            </Typography>
            <Typography variant="h4" fontWeight={700} sx={{ color, m: 0, lineHeight: 1.2 }}>
              {value}
            </Typography>
            {subtitle && (
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
                {subtitle}
              </Typography>
            )}
          </Box>
          <Box sx={{ color, opacity: 0.3, mt: 0.5, fontSize: 36, display: 'flex' }}>
            {icon}
          </Box>
        </Box>
      </CardContent>
    </Card>
  )
}

function WorkerCard({ worker }: { worker: WorkerState }) {
  const percent = worker.progress?.percent ?? 0
  const isActive = !worker.idle && worker.fileName
  const isPreflight = isActive && worker.phase === 'preflight'

  return (
    <Card
      sx={{
        bgcolor: tokens.bgSurface,
        position: 'relative',
        overflow: 'hidden',
        '&::before': {
          content: '""',
          position: 'absolute',
          top: 0, left: 0, right: 0, height: 3,
          background: isActive ? tokens.primary : tokens.borderColorLight,
          opacity: isActive ? 0.7 : 0.3,
        },
      }}
    >
      <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
        <Box display="flex" justifyContent="space-between" alignItems="center" mb={isActive ? 1.5 : 0}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Box sx={{ color: isActive ? tokens.primary : tokens.textMuted, opacity: isActive ? 1 : 0.4, display: 'flex' }}>
              <MemoryIcon fontSize="small" />
            </Box>
            <Typography variant="body2" fontWeight={600} sx={{ color: isActive ? tokens.textPrimary : tokens.textMuted }}>
              Worker {worker.slot + 1}
            </Typography>
            {isActive && worker.hdr && (
              <Chip
                icon={<HdrAutoIcon />}
                label={worker.removeHDR ? 'HDR→SDR' : 'HDR'}
                size="small"
                sx={{
                  height: 20, fontSize: '0.65rem',
                  bgcolor: worker.removeHDR ? 'rgba(255, 167, 38, 0.15)' : 'rgba(0, 229, 255, 0.15)',
                  color: worker.removeHDR ? tokens.warning : tokens.secondary,
                  '& .MuiChip-icon': { fontSize: 14, color: 'inherit' },
                }}
              />
            )}
          </Stack>
          <Chip
            label={isActive ? (isPreflight ? 'Preflight' : 'Active') : 'Idle'}
            size="small"
            sx={{
              height: 20, fontSize: '0.65rem', fontWeight: 600,
              bgcolor: isActive
                ? isPreflight ? 'rgba(171, 71, 188, 0.15)' : 'rgba(124, 77, 255, 0.15)'
                : 'rgba(148, 163, 184, 0.1)',
              color: isActive ? (isPreflight ? '#AB47BC' : tokens.primary) : tokens.textMuted,
            }}
          />
        </Box>

        {isActive && (
          <>
            <Typography variant="body2" sx={{ color: tokens.textPrimary, fontSize: '0.8rem', mb: 0.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {worker.fileName}
            </Typography>
            <Typography variant="caption" sx={{ color: tokens.textMuted, display: 'block', mb: 1.5 }}>
              {isPreflight ? 'Testing GPU pipeline...' : `${worker.srcRes} → ${worker.targetRes}`}
            </Typography>
            <Box sx={{ mb: 1 }}>
              <LinearProgress
                variant="determinate"
                value={percent}
                sx={{
                  height: 6, borderRadius: 3, bgcolor: 'rgba(124, 77, 255, 0.1)',
                  '& .MuiLinearProgress-bar': { borderRadius: 3, background: `linear-gradient(90deg, ${tokens.primaryDark}, ${tokens.primary})` },
                }}
              />
            </Box>
            <Box display="flex" justifyContent="space-between" alignItems="center">
              <Typography variant="caption" sx={{ color: tokens.primary, fontWeight: 600 }}>
                {Math.round(percent)}%
              </Typography>
              <Stack direction="row" spacing={1.5}>
                {worker.progress && worker.progress.fps > 0 && (
                  <Typography variant="caption" sx={{ color: tokens.textMuted }}>{worker.progress.fps.toFixed(0)} fps</Typography>
                )}
                {worker.progress && worker.progress.speed > 0 && (
                  <Typography variant="caption" sx={{ color: tokens.textMuted }}>{worker.progress.speed.toFixed(1)}x</Typography>
                )}
                {worker.progress && worker.progress.eta > 0 && (
                  <Typography variant="caption" sx={{ color: tokens.textMuted }}>ETA {formatEta(worker.progress.eta)}</Typography>
                )}
              </Stack>
            </Box>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function formatEta(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m}m ${s}s`
}

export default function Dashboard() {
  const queryClient = useQueryClient()
  const notify = useNotify()
  const [confirmPause, setConfirmPause] = useState(false)
  const [scanning, setScanning] = useState(false)

  const { data: stats, isLoading, dataUpdatedAt } = useQuery({ queryKey: ['stats'], queryFn: getStats, refetchInterval: 3000 })
  const { data: workers } = useQuery({ queryKey: ['workers'], queryFn: getWorkers, refetchInterval: 1000 })
  // Fetch recent completed jobs for ETA calculation
  const { data: recentCompleted } = useQuery({
    queryKey: ['jobs', 'completed-recent'],
    queryFn: () => getJobs('completed'),
    refetchInterval: 30000,
    select: (jobs: Job[]) => jobs.slice(-20), // last 20
  })

  const pauseMut = useMutation({
    mutationFn: pauseQueue,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stats'] })
      notify('Queue paused', 'warning')
      setConfirmPause(false)
    },
  })
  const resumeMut = useMutation({
    mutationFn: resumeQueue,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stats'] })
      notify('Queue resumed', 'success')
    },
  })

  const handleScan = async () => {
    setScanning(true)
    try {
      const result = await triggerScan()
      queryClient.invalidateQueries({ queryKey: ['stats'] })
      queryClient.invalidateQueries({ queryKey: ['jobs'] })
      notify(`Scan complete: ${result.scanned} files scanned, ${result.queued} queued`, 'success')
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setScanning(false)
    }
  }

  const updatedAgo = dataUpdatedAt ? Math.max(0, Math.round((Date.now() - dataUpdatedAt) / 1000)) : null

  // Estimate remaining queue time from average completed job duration
  const queueEta = (() => {
    if (!stats || stats.pending === 0 || !recentCompleted || recentCompleted.length === 0) return null
    const durations = recentCompleted
      .filter((j: Job) => j.startedAt && j.completedAt)
      .map((j: Job) => (new Date(j.completedAt!).getTime() - new Date(j.startedAt!).getTime()) / 1000)
    if (durations.length === 0) return null
    const avgDuration = durations.reduce((a: number, b: number) => a + b, 0) / durations.length
    const activeWorkers = Math.max(stats.active, 1)
    const remainingSeconds = (stats.pending * avgDuration) / activeWorkers
    if (remainingSeconds < 60) return `~${Math.round(remainingSeconds)}s`
    if (remainingSeconds < 3600) return `~${Math.round(remainingSeconds / 60)}m`
    const h = Math.floor(remainingSeconds / 3600)
    const m = Math.round((remainingSeconds % 3600) / 60)
    return `~${h}h ${m}m`
  })()

  if (isLoading || !stats) {
    return <Box sx={sectionBox}><LinearProgress sx={{ borderRadius: 1 }} /></Box>
  }

  const isEmpty = stats.total === 0 && stats.completed === 0 && stats.failed === 0

  return (
    <Box sx={sectionBox}>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={3} flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h5" sx={pageHeaderSx}>Dashboard</Typography>
          <Stack direction="row" spacing={1} alignItems="center" mt={0.5}>
            <Typography variant="body2" color="text.secondary">
              Transcoding queue overview and controls
            </Typography>
            {updatedAgo !== null && (
              <Typography variant="caption" sx={{ color: tokens.textMuted, fontSize: '0.65rem' }}>
                Updated {updatedAgo < 5 ? 'just now' : `${updatedAgo}s ago`}
              </Typography>
            )}
          </Stack>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
          <Button
            variant="outlined"
            size="small"
            startIcon={scanning ? <CircularProgress size={14} /> : <SearchIcon />}
            onClick={handleScan}
            disabled={scanning}
          >
            {scanning ? 'Scanning...' : 'Scan Now'}
          </Button>
          <Chip
            label={stats.paused ? 'Paused' : 'Running'}
            color={stats.paused ? 'warning' : 'success'}
            size="small"
            sx={{ fontWeight: 600 }}
          />
          {stats.paused ? (
            <Button variant="contained" color="success" size="small" startIcon={<PlayArrowIcon />} onClick={() => resumeMut.mutate()} disabled={resumeMut.isPending}>
              Resume
            </Button>
          ) : (
            <Button variant="outlined" color="warning" size="small" startIcon={<PauseIcon />} onClick={() => setConfirmPause(true)} disabled={pauseMut.isPending}>
              Pause
            </Button>
          )}
        </Stack>
      </Box>

      {/* Empty State */}
      {isEmpty && (
        <Box sx={{ textAlign: 'center', py: 6, px: 3, bgcolor: tokens.bgSurface, borderRadius: `${tokens.borderRadiusSmall}px`, border: `1px solid ${tokens.borderColor}`, mb: 3 }}>
          <FolderOpenIcon sx={{ fontSize: 48, color: tokens.textMuted, opacity: 0.4, mb: 1 }} />
          <Typography variant="h6" color="text.secondary" gutterBottom>No jobs yet</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 400, mx: 'auto', mb: 2 }}>
            Configure your profiles in Settings, then click "Scan Now" to discover media files that need transcoding.
          </Typography>
          <Button variant="contained" startIcon={scanning ? <CircularProgress size={14} /> : <SearchIcon />} onClick={handleScan} disabled={scanning}>
            {scanning ? 'Scanning...' : 'Scan Media Folders'}
          </Button>
        </Box>
      )}

      {/* Stat Cards */}
      <Grid container spacing={tokens.gridSpacing}>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Completed" value={stats.completed} icon={<CheckCircleIcon fontSize="inherit" />} color={tokens.success} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Failed" value={stats.failed} icon={<ErrorIcon fontSize="inherit" />} color={tokens.error} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Skipped" value={stats.skipped} icon={<SkipNextIcon fontSize="inherit" />} color={tokens.warning} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Space Saved" value={formatBytes(stats.savedBytes)} icon={<SavingsIcon fontSize="inherit" />} color={tokens.secondary} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Active Workers" value={stats.active} icon={<SpeedIcon fontSize="inherit" />} color={tokens.primary} subtitle="GPU encoding slots" />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Pending" value={stats.pending} icon={<PendingIcon fontSize="inherit" />} color={tokens.info} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 3 }}>
          <StatCard title="Total Jobs" value={stats.total} icon={<StorageIcon fontSize="inherit" />} color={tokens.textMuted} />
        </Grid>
      </Grid>

      {/* Queue Progress */}
      {!isEmpty && stats.total > 0 && (
        <Box sx={{ mt: 3 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
            <Stack direction="row" spacing={1} alignItems="center">
              <TimelapseIcon fontSize="small" sx={{ color: tokens.textMuted, fontSize: 16 }} />
              <Typography variant="subtitle2" sx={{ color: tokens.textMuted, textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.75rem' }}>
                Queue Progress
              </Typography>
            </Stack>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography variant="caption" sx={{ color: tokens.textMuted }}>
                {stats.completed + stats.failed + stats.skipped} / {stats.total} processed
                {stats.pending > 0 && ` — ${stats.pending} remaining`}
              </Typography>
              {queueEta && (
                <Chip
                  icon={<TimelapseIcon sx={{ fontSize: '14px !important' }} />}
                  label={`ETA: ${queueEta}`}
                  size="small"
                  variant="outlined"
                  sx={{ height: 22, fontSize: '0.7rem', borderColor: tokens.borderColorLight, color: tokens.textMuted }}
                />
              )}
            </Stack>
          </Stack>
          <LinearProgress
            variant="determinate"
            value={stats.total > 0 ? ((stats.completed + stats.failed + stats.skipped) / stats.total) * 100 : 0}
            sx={{
              height: 8,
              borderRadius: 4,
              bgcolor: 'rgba(124, 77, 255, 0.1)',
              '& .MuiLinearProgress-bar': {
                borderRadius: 4,
                background: `linear-gradient(90deg, ${tokens.primaryDark}, ${tokens.primary})`,
              },
            }}
          />
          <Stack direction="row" spacing={2} mt={0.5}>
            <Typography variant="caption" sx={{ color: tokens.success }}>
              {stats.completed} completed
            </Typography>
            {stats.failed > 0 && (
              <Typography variant="caption" sx={{ color: tokens.error }}>
                {stats.failed} failed
              </Typography>
            )}
            {stats.skipped > 0 && (
              <Typography variant="caption" sx={{ color: tokens.warning }}>
                {stats.skipped} skipped
              </Typography>
            )}
          </Stack>
        </Box>
      )}

      {/* Worker Cards */}
      {workers && workers.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="subtitle2" sx={{ color: tokens.textMuted, mb: 1.5, textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.75rem' }}>
            Workers
          </Typography>
          <Grid container spacing={tokens.gridSpacing}>
            {workers.map((w) => (
              <Grid key={w.slot} size={{ xs: 12, md: 6 }}>
                <WorkerCard worker={w} />
              </Grid>
            ))}
          </Grid>
        </Box>
      )}

      {/* System Diagnostics */}
      <Accordion defaultExpanded={false} sx={{ mt: 3 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Stack direction="row" spacing={1} alignItems="center">
            <InfoOutlinedIcon fontSize="small" sx={{ color: tokens.secondary }} />
            <Typography variant="subtitle1" fontWeight={600}>System Diagnostics</Typography>
          </Stack>
        </AccordionSummary>
        <AccordionDetails>
          <SystemDiagnostics />
        </AccordionDetails>
      </Accordion>

      {/* Pause Confirmation */}
      <ConfirmDialog
        open={confirmPause}
        title="Pause Queue"
        message="Pause the transcoding queue? Active jobs will finish, but no new jobs will start."
        confirmLabel="Pause"
        confirmColor="warning"
        onConfirm={() => pauseMut.mutate()}
        onCancel={() => setConfirmPause(false)}
        loading={pauseMut.isPending}
      />
    </Box>
  )
}
