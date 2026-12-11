import { useRef, useEffect, useState } from 'react'
import {
  Box,
  Typography,
  Stack,
  IconButton,
  Chip,
  Tooltip,
} from '@mui/material'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
import Grid from '@mui/material/Grid2'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import PauseIcon from '@mui/icons-material/Pause'
import { tokens } from '../../theme'

interface Props {
  sourceUrl: string
  outputUrl: string
  outputSize: number
  sourceSize?: number
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function VideoComparison({ sourceUrl, outputUrl, outputSize, sourceSize }: Props) {
  const sourceRef = useRef<HTMLVideoElement>(null)
  const outputRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const syncRef = useRef(false)

  // Sync playback between both videos
  const handlePlay = () => {
    sourceRef.current?.play()
    outputRef.current?.play()
    setPlaying(true)
  }

  const handlePause = () => {
    sourceRef.current?.pause()
    outputRef.current?.pause()
    setPlaying(false)
  }

  const handleToggle = () => {
    playing ? handlePause() : handlePlay()
  }

  // Auto-play both videos on mount (muted, so browsers allow it)
  useEffect(() => {
    const timer = setTimeout(() => {
      sourceRef.current?.play()
      outputRef.current?.play()
      setPlaying(true)
    }, 300)
    return () => clearTimeout(timer)
  }, [])

  // Sync seek: when one video seeks, sync the other
  useEffect(() => {
    const source = sourceRef.current
    const output = outputRef.current
    if (!source || !output) return

    const syncFromSource = () => {
      if (syncRef.current) return
      syncRef.current = true
      if (Math.abs(output.currentTime - source.currentTime) > 0.1) {
        output.currentTime = source.currentTime
      }
      syncRef.current = false
    }

    const syncFromOutput = () => {
      if (syncRef.current) return
      syncRef.current = true
      if (Math.abs(source.currentTime - output.currentTime) > 0.1) {
        source.currentTime = output.currentTime
      }
      syncRef.current = false
    }

    source.addEventListener('seeked', syncFromSource)
    output.addEventListener('seeked', syncFromOutput)

    return () => {
      source.removeEventListener('seeked', syncFromSource)
      output.removeEventListener('seeked', syncFromOutput)
    }
  }, [])

  const savings = sourceSize && sourceSize > 0
    ? Math.round(((sourceSize - outputSize) / sourceSize) * 100)
    : null

  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="center" mb={1}>
        <IconButton onClick={handleToggle} size="small" sx={{ color: tokens.primary }}>
          {playing ? <PauseIcon /> : <PlayArrowIcon />}
        </IconButton>
        <Typography variant="body2" color="text.secondary">
          Synchronized playback
        </Typography>
        {savings !== null && savings > 0 && (
          <Chip
            label={`${savings}% smaller`}
            size="small"
            sx={{ bgcolor: tokens.success + '22', color: tokens.success, fontWeight: 600 }}
          />
        )}
        <Tooltip title="Preview uses H.264 for browser compatibility. Your actual transcode will use HEVC — visual quality is identical, only file size differs. All settings (resolution, CQ, preset, filters) match your profile exactly." arrow>
          <InfoOutlinedIcon sx={{ fontSize: 16, color: tokens.textMuted, cursor: 'help' }} />
        </Tooltip>
      </Stack>

      <Grid container spacing={2}>
        {/* Source */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Box
            sx={{
              border: `1px solid ${tokens.borderColor}`,
              borderRadius: `${tokens.borderRadiusSmall}px`,
              overflow: 'hidden',
              bgcolor: '#000',
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center" px={1.5} py={0.5} bgcolor={tokens.bgSurface}>
              <Typography variant="caption" fontWeight={600}>Original</Typography>
              {sourceSize && (
                <Typography variant="caption" color="text.secondary">
                  {formatSize(sourceSize)}
                </Typography>
              )}
              <Typography variant="caption" color="text.secondary" sx={{ opacity: 0.6, fontSize: '0.65rem' }}>
                (stream copy)
              </Typography>
            </Stack>
            <video
              ref={sourceRef}
              src={sourceUrl}
              controls
              loop
              muted
              style={{ width: '100%', display: 'block' }}
              onPlay={handlePlay}
              onPause={handlePause}
            />
          </Box>
        </Grid>

        {/* Output */}
        <Grid size={{ xs: 12, md: 6 }}>
          <Box
            sx={{
              border: `1px solid ${tokens.primary}44`,
              borderRadius: `${tokens.borderRadiusSmall}px`,
              overflow: 'hidden',
              bgcolor: '#000',
            }}
          >
            <Stack direction="row" spacing={1} alignItems="center" px={1.5} py={0.5} bgcolor={tokens.bgSurface}>
              <Typography variant="caption" fontWeight={600} color="primary">Transcoded</Typography>
              <Typography variant="caption" color="text.secondary">
                {formatSize(outputSize)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ opacity: 0.6, fontSize: '0.65rem' }}>
                (H.264 preview)
              </Typography>
            </Stack>
            <video
              ref={outputRef}
              src={outputUrl}
              controls
              loop
              muted
              style={{ width: '100%', display: 'block' }}
              onPlay={handlePlay}
              onPause={handlePause}
            />
          </Box>
        </Grid>
      </Grid>
    </Box>
  )
}
