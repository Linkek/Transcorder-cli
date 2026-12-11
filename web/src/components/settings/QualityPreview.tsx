import { useMemo } from 'react'
import {
  Box,
  Typography,
  Stack,
  LinearProgress,
  Chip,
} from '@mui/material'
import SpeedIcon from '@mui/icons-material/Speed'
import HighQualityIcon from '@mui/icons-material/HighQuality'
import CompressIcon from '@mui/icons-material/Compress'
import {
  estimateOutputSize,
  getCqZone,
  getSpeedLabel,
  getSizeReduction,
  formatBytes,
} from '../../lib/quality-model'
import { tokens } from '../../theme'

interface Props {
  /** Source file size in bytes (0 if unknown) */
  sourceSizeBytes: number
  sourceW: number
  sourceH: number
  targetW: number
  targetH: number
  cqValue: number
  preset: string
  isHDR?: boolean
  /** Historical calibration ratio from /api/stats/compression */
  calibrationRatio?: number
}

/**
 * Live preview panel showing estimated output size, quality, and speed
 * based on the current profile settings. Updates in real-time as sliders move.
 */
export default function QualityPreview({
  sourceSizeBytes,
  sourceW,
  sourceH,
  targetW,
  targetH,
  cqValue,
  preset,
  isHDR = false,
  calibrationRatio,
}: Props) {
  const cqZone = getCqZone(cqValue)
  const speedLabel = getSpeedLabel(preset)

  const estimated = useMemo(() => {
    if (sourceSizeBytes <= 0 || sourceW <= 0 || sourceH <= 0) return null
    const size = estimateOutputSize(
      sourceSizeBytes,
      sourceW,
      sourceH,
      targetW,
      targetH,
      cqValue,
      preset,
      isHDR,
      calibrationRatio,
    )
    const reduction = getSizeReduction(sourceSizeBytes, size)
    return { size, reduction }
  }, [sourceSizeBytes, sourceW, sourceH, targetW, targetH, cqValue, preset, isHDR, calibrationRatio])

  // Speed score: p1=100%, p7=14%
  const presetNum = parseInt(preset.replace('p', '') || '4')
  const speedPercent = Math.round(((8 - presetNum) / 7) * 100)

  // Quality score: CQ 0=100%, CQ 51=0%
  const qualityPercent = Math.round(((51 - cqValue) / 51) * 100)

  return (
    <Box
      sx={{
        bgcolor: tokens.bgSurface,
        border: `1px solid ${tokens.borderColor}`,
        borderRadius: `${tokens.borderRadiusSmall}px`,
        p: 2,
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem', mb: 1.5, display: 'block' }}>
        Quality Preview
      </Typography>

      <Stack spacing={2}>
        {/* Size Estimate */}
        {estimated && (
          <Box>
            <Stack direction="row" spacing={1} alignItems="center" mb={0.5}>
              <CompressIcon sx={{ fontSize: 16, color: tokens.secondary }} />
              <Typography variant="body2" fontWeight={600}>
                Estimated Output
              </Typography>
            </Stack>
            <Box sx={{ position: 'relative', mb: 0.5 }}>
              <LinearProgress
                variant="determinate"
                value={Math.max(0, Math.min(100, 100 - estimated.reduction))}
                sx={{
                  height: 12,
                  borderRadius: 6,
                  bgcolor: 'rgba(255,255,255,0.06)',
                  '& .MuiLinearProgress-bar': {
                    borderRadius: 6,
                    bgcolor:
                      estimated.reduction > 50
                        ? tokens.success
                        : estimated.reduction > 20
                          ? tokens.info
                          : estimated.reduction > 0
                            ? tokens.warning
                            : tokens.error,
                  },
                }}
              />
            </Box>
            <Stack direction="row" justifyContent="space-between">
              <Typography variant="caption" color="text.secondary">
                {formatBytes(estimated.size)} ({estimated.reduction > 0 ? `${estimated.reduction}% smaller` : 'larger than original'})
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Source: {formatBytes(sourceSizeBytes)}
              </Typography>
            </Stack>
          </Box>
        )}

        {/* Quality Gauge */}
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" mb={0.5}>
            <HighQualityIcon sx={{ fontSize: 16, color: cqZone.color }} />
            <Typography variant="body2" fontWeight={600}>
              Perceptual Quality
            </Typography>
            <Chip
              label={cqZone.label}
              size="small"
              sx={{
                bgcolor: cqZone.color + '22',
                color: cqZone.color,
                fontWeight: 600,
                height: 20,
                fontSize: '0.7rem',
              }}
            />
          </Stack>
          <LinearProgress
            variant="determinate"
            value={qualityPercent}
            sx={{
              height: 8,
              borderRadius: 4,
              bgcolor: 'rgba(255,255,255,0.06)',
              '& .MuiLinearProgress-bar': {
                borderRadius: 4,
                bgcolor: cqZone.color,
              },
            }}
          />
          <Stack direction="row" justifyContent="space-between" mt={0.3}>
            <Typography variant="caption" color="text.secondary">Worst</Typography>
            <Typography variant="caption" color="text.secondary">CQ {cqValue}</Typography>
            <Typography variant="caption" color="text.secondary">Best</Typography>
          </Stack>
        </Box>

        {/* Speed Gauge */}
        <Box>
          <Stack direction="row" spacing={1} alignItems="center" mb={0.5}>
            <SpeedIcon sx={{ fontSize: 16, color: tokens.secondary }} />
            <Typography variant="body2" fontWeight={600}>
              Encode Speed
            </Typography>
            <Chip
              label={speedLabel}
              size="small"
              sx={{
                bgcolor: tokens.secondary + '22',
                color: tokens.secondary,
                fontWeight: 600,
                height: 20,
                fontSize: '0.7rem',
              }}
            />
          </Stack>
          <LinearProgress
            variant="determinate"
            value={speedPercent}
            sx={{
              height: 8,
              borderRadius: 4,
              bgcolor: 'rgba(255,255,255,0.06)',
              '& .MuiLinearProgress-bar': {
                borderRadius: 4,
                background: `linear-gradient(90deg, ${tokens.primaryDark}, ${tokens.secondary})`,
              },
            }}
          />
          <Stack direction="row" justifyContent="space-between" mt={0.3}>
            <Typography variant="caption" color="text.secondary">Slowest</Typography>
            <Typography variant="caption" color="text.secondary">{preset}</Typography>
            <Typography variant="caption" color="text.secondary">Fastest</Typography>
          </Stack>
        </Box>

        {/* Resolution info */}
        <Typography variant="caption" color="text.secondary" textAlign="center">
          {sourceW > 0
            ? `${sourceW}x${sourceH} → ${targetW}x${targetH}`
            : `Target: ${targetW}x${targetH}`}
          {isHDR && ' | HDR → SDR'}
        </Typography>
      </Stack>
    </Box>
  )
}
