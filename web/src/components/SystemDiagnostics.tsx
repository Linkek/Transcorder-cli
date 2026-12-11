import { useQuery } from '@tanstack/react-query'
import {
  Box,
  Typography,
  Stack,
  Chip,
  LinearProgress,
  Skeleton,
} from '@mui/material'
import Grid from '@mui/material/Grid2'
import GpuIcon from '@mui/icons-material/Memory'
import StorageIcon from '@mui/icons-material/Storage'
import TimerIcon from '@mui/icons-material/Timer'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import CancelIcon from '@mui/icons-material/Cancel'
import { getSystemInfo } from '../api'
import { tokens } from '../theme'

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)} ${units[i]}`
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function DiskBar({ label, freeBytes, totalBytes }: { label: string; freeBytes: number; totalBytes: number }) {
  const usedPct = totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0
  const color = usedPct > 90 ? tokens.error : usedPct > 75 ? tokens.warning : tokens.success

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" mb={0.3}>
        <Typography variant="caption" color="text.secondary">{label}</Typography>
        <Typography variant="caption" color="text.secondary">
          {formatBytes(freeBytes)} free / {formatBytes(totalBytes)}
        </Typography>
      </Stack>
      <LinearProgress
        variant="determinate"
        value={usedPct}
        sx={{
          height: 6,
          borderRadius: 3,
          bgcolor: 'rgba(255,255,255,0.06)',
          '& .MuiLinearProgress-bar': { borderRadius: 3, bgcolor: color },
        }}
      />
    </Box>
  )
}

function StatusChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <Chip
      icon={ok ? <CheckCircleIcon /> : <CancelIcon />}
      label={label}
      size="small"
      sx={{
        bgcolor: ok ? 'rgba(102, 187, 106, 0.12)' : 'rgba(239, 83, 80, 0.12)',
        color: ok ? tokens.success : tokens.error,
        '& .MuiChip-icon': { color: 'inherit', fontSize: 16 },
        fontWeight: 600,
        fontSize: '0.7rem',
      }}
    />
  )
}

export default function SystemDiagnostics() {
  const { data: info, isLoading } = useQuery({
    queryKey: ['system'],
    queryFn: getSystemInfo,
    refetchInterval: 30000,
    retry: 1,
  })

  if (isLoading) {
    return (
      <Stack spacing={1.5}>
        <Skeleton variant="rounded" height={24} width={200} />
        <Skeleton variant="rounded" height={60} />
        <Skeleton variant="rounded" height={40} />
      </Stack>
    )
  }

  if (!info) {
    return (
      <Typography variant="body2" color="text.secondary">
        System information unavailable
      </Typography>
    )
  }

  return (
    <Stack spacing={2}>
      {/* GPU & NVENC */}
      <Box>
        <Stack direction="row" spacing={1} alignItems="center" mb={1}>
          <GpuIcon sx={{ fontSize: 18, color: tokens.primary }} />
          <Typography variant="body2" fontWeight={600}>GPU & Encoder</Typography>
        </Stack>
        <Grid container spacing={1.5}>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">GPU</Typography>
              <Typography variant="body2" fontWeight={500}>
                {info.gpu.available ? info.gpu.name : 'Not detected'}
              </Typography>
              {info.gpu.available && info.gpu.driver && (
                <Typography variant="caption" color="text.secondary">
                  Driver: {info.gpu.driver}
                </Typography>
              )}
            </Stack>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">Status</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <StatusChip ok={info.gpu.available} label="GPU" />
                <StatusChip ok={info.nvenc.available} label="NVENC" />
                <StatusChip ok={info.nvenc.hevc} label="HEVC" />
              </Stack>
            </Stack>
          </Grid>
        </Grid>
      </Box>

      {/* Disk */}
      {Object.keys(info.disk).length > 0 && (
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" mb={1}>
            <StorageIcon sx={{ fontSize: 18, color: tokens.secondary }} />
            <Typography variant="body2" fontWeight={600}>Storage</Typography>
          </Stack>
          <Stack spacing={1}>
            {Object.entries(info.disk).map(([label, disk]) => (
              <DiskBar
                key={label}
                label={`${label} (${disk.path})`}
                freeBytes={disk.freeBytes}
                totalBytes={disk.totalBytes}
              />
            ))}
          </Stack>
        </Box>
      )}

      {/* Uptime & Version */}
      <Stack direction="row" spacing={2} alignItems="center">
        <Stack direction="row" spacing={0.5} alignItems="center">
          <TimerIcon sx={{ fontSize: 14, color: tokens.textMuted }} />
          <Typography variant="caption" color="text.secondary">
            Uptime: {formatUptime(info.uptime)}
          </Typography>
        </Stack>
        <Chip
          label={`v${info.version}`}
          size="small"
          variant="outlined"
          sx={{ height: 20, fontSize: '0.65rem', borderColor: tokens.borderColorLight, color: tokens.textMuted }}
        />
      </Stack>
    </Stack>
  )
}
