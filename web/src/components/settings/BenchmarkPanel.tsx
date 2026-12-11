import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Typography,
  Button,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  CircularProgress,
  Chip,
  Alert,
} from '@mui/material'
import SpeedIcon from '@mui/icons-material/Speed'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import {
  runBenchmark,
  getBenchmarkResults,
  type BenchmarkEntry,
} from '../../api'
import { tokens } from '../../theme'

const PRESETS = ['p1', 'p4', 'p7']
const RESOLUTIONS = ['720p', '1080p', '4K']

function formatFps(fps: number): string {
  return fps.toFixed(1)
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return `${m}m ${s}s`
}

export default function BenchmarkPanel() {
  const queryClient = useQueryClient()
  const [runningKey, setRunningKey] = useState<string | null>(null)
  const [autoRunning, setAutoRunning] = useState(false)

  const { data: benchmarks = [] } = useQuery({
    queryKey: ['benchmarks'],
    queryFn: getBenchmarkResults,
    refetchInterval: autoRunning ? 3000 : false,
  })

  const mutation = useMutation({
    mutationFn: ({ preset, resolution }: { preset: string; resolution: string }) =>
      runBenchmark(preset, resolution, true),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['benchmarks'] })
      setRunningKey(null)
    },
    onError: () => {
      setRunningKey(null)
    },
  })

  const handleRun = (preset: string, resolution: string) => {
    const key = `${preset}-${resolution}`
    setRunningKey(key)
    mutation.mutate({ preset, resolution })
  }

  const handleAutoRun = async () => {
    setAutoRunning(true)
    for (const preset of PRESETS) {
      for (const resolution of RESOLUTIONS) {
        const key = `${preset}-${resolution}`
        setRunningKey(key)
        try {
          await runBenchmark(preset, resolution, true)
          queryClient.invalidateQueries({ queryKey: ['benchmarks'] })
        } catch {
          // continue with next
        }
      }
    }
    setRunningKey(null)
    setAutoRunning(false)
    queryClient.invalidateQueries({ queryKey: ['benchmarks'] })
  }

  // Build lookup for quick access
  const benchLookup = new Map<string, BenchmarkEntry>()
  for (const b of benchmarks) {
    benchLookup.set(`${b.preset}-${b.resolutionTier}`, b)
  }

  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" mb={2}>
        <SpeedIcon sx={{ color: tokens.secondary }} />
        <Typography variant="subtitle1" fontWeight={600}>
          GPU Benchmarks
        </Typography>
        <Button
          variant="outlined"
          size="small"
          startIcon={autoRunning ? <CircularProgress size={14} /> : <PlayArrowIcon />}
          onClick={handleAutoRun}
          disabled={autoRunning}
        >
          {autoRunning ? 'Running...' : 'Auto-Benchmark All'}
        </Button>
      </Stack>

      <Typography variant="body2" color="text.secondary" mb={2}>
        Run benchmarks to calibrate time estimates. Uses a synthetic test pattern — no real files needed.
      </Typography>

      {mutation.isError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          Benchmark failed: {(mutation.error as Error).message}
        </Alert>
      )}

      <TableContainer
        sx={{
          bgcolor: tokens.bgSurface,
          border: `1px solid ${tokens.borderColor}`,
          borderRadius: `${tokens.borderRadiusSmall}px`,
        }}
      >
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 600, width: 100 }}>Preset</TableCell>
              {RESOLUTIONS.map(r => (
                <TableCell key={r} align="center" sx={{ fontWeight: 600 }}>
                  {r}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {PRESETS.map(preset => (
              <TableRow key={preset}>
                <TableCell>
                  <Chip
                    label={preset}
                    size="small"
                    variant="outlined"
                    sx={{ fontWeight: 600 }}
                  />
                </TableCell>
                {RESOLUTIONS.map(resolution => {
                  const key = `${preset}-${resolution}`
                  const bench = benchLookup.get(key)
                  const isRunning = runningKey === key

                  return (
                    <TableCell key={resolution} align="center">
                      {isRunning ? (
                        <CircularProgress size={18} />
                      ) : bench ? (
                        <Stack alignItems="center" spacing={0.3}>
                          <Typography variant="body2" fontWeight={600} sx={{ color: tokens.secondary }}>
                            {formatFps(bench.fps)} fps
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatDate(bench.createdAt)}
                          </Typography>
                        </Stack>
                      ) : (
                        <Button
                          size="small"
                          variant="text"
                          onClick={() => handleRun(preset, resolution)}
                          disabled={!!runningKey}
                          sx={{ fontSize: '0.7rem' }}
                        >
                          Run
                        </Button>
                      )}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      {benchmarks.length > 0 && (
        <Typography variant="caption" color="text.secondary" mt={1} display="block">
          {benchmarks.length} benchmark(s) stored. Time estimates use these values to predict encode duration.
        </Typography>
      )}
    </Box>
  )
}
