import { useState, useEffect, useRef } from 'react'
import {
  Box,
  Typography,
  Button,
  Stack,
  LinearProgress,
  Alert,
  Chip,
  Divider,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
} from '@mui/material'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import StopIcon from '@mui/icons-material/Stop'
import ScienceIcon from '@mui/icons-material/Science'
import {
  startTestTranscode,
  getTestTranscodeStatus,
  cancelTestTranscode as cancelApi,
  ensureSampleVideo,
  type TestTranscodeResult,
  type FileEntry,
} from '../../api'
import { tokens } from '../../theme'
import FileSelector from './FileSelector'
import VideoComparison from './VideoComparison'

interface Props {
  profileName: string
  sourceFolders: string[]
  /** Current form values — the test transcode will use these instead of saved profile */
  liveSettings?: Record<string, unknown>
}

export default function TestTranscodePanel({ profileName, sourceFolders, liveSettings }: Props) {
  const [selectedFile, setSelectedFile] = useState<FileEntry | null>(null)
  const [testId, setTestId] = useState<string | null>(null)
  const [result, setResult] = useState<TestTranscodeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [generatingSample, setGeneratingSample] = useState(false)
  const [duration, setDuration] = useState(12)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Poll for test status
  useEffect(() => {
    if (!testId) return

    const poll = async () => {
      try {
        const status = await getTestTranscodeStatus(testId)
        setResult(status)
        if (status.status !== 'running') {
          if (pollRef.current) clearInterval(pollRef.current)
          pollRef.current = null
          setLoading(false)
          if (status.status === 'failed') {
            setError(status.error || 'Test transcode failed')
          }
        }
      } catch {
        if (pollRef.current) clearInterval(pollRef.current)
        pollRef.current = null
        setLoading(false)
      }
    }

    pollRef.current = setInterval(poll, 500)
    poll()

    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
    }
  }, [testId])

  const handleStart = async () => {
    if (!selectedFile) return
    setError(null)
    setResult(null)
    setLoading(true)

    try {
      const { id } = await startTestTranscode(selectedFile.path, profileName, undefined, duration, liveSettings)
      setTestId(id)
    } catch (err) {
      setError((err as Error).message)
      setLoading(false)
    }
  }

  const handleUseSample = async () => {
    setGeneratingSample(true)
    setError(null)
    try {
      const result = await ensureSampleVideo(profileName)
      setSelectedFile({
        path: result.path,
        name: result.name,
        size: result.size,
      })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setGeneratingSample(false)
    }
  }

  const handleCancel = async () => {
    if (!testId) return
    try {
      await cancelApi(testId)
    } catch {
      // ignore
    }
    if (pollRef.current) clearInterval(pollRef.current)
    pollRef.current = null
    setTestId(null)
    setResult(null)
    setLoading(false)
  }

  const progress = result?.progress
  const isComplete = result?.status === 'completed'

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
        Test Transcode Preview
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* File Selection */}
      {!loading && !isComplete && (
        <Box mb={2}>
          <Stack direction="row" spacing={1} alignItems="center" mb={1.5}>
            <Button
              variant="outlined"
              size="small"
              startIcon={generatingSample ? undefined : <ScienceIcon />}
              onClick={handleUseSample}
              disabled={generatingSample || loading}
            >
              {generatingSample ? 'Generating...' : 'Use Sample Video'}
            </Button>
            {generatingSample && <LinearProgress sx={{ flex: 1, borderRadius: 4, height: 4 }} />}
            <Typography variant="caption" color="text.secondary">
              or select a file below
            </Typography>
          </Stack>

          <Divider sx={{ mb: 1.5 }} />

          <FileSelector
            folders={sourceFolders}
            onSelect={setSelectedFile}
            selectedPath={selectedFile?.path ?? null}
          />
        </Box>
      )}

      {/* Duration selector */}
      {!loading && !isComplete && (
        <Stack direction="row" spacing={1} alignItems="center" mb={1.5}>
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.7rem' }}>
            Clip duration:
          </Typography>
          <ToggleButtonGroup
            value={duration}
            exclusive
            onChange={(_, v) => v !== null && setDuration(v)}
            size="small"
            sx={{
              '& .MuiToggleButton-root': {
                height: 26, fontSize: '0.7rem', fontWeight: 600, px: 1.5,
                textTransform: 'none',
              },
            }}
          >
            <ToggleButton value={5}>5s</ToggleButton>
            <ToggleButton value={12}>12s</ToggleButton>
            <ToggleButton value={30}>30s</ToggleButton>
            <ToggleButton value={60}>60s</ToggleButton>
          </ToggleButtonGroup>
          <Tooltip title="Longer clips give a more accurate quality preview but take longer to encode" arrow>
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem', cursor: 'help' }}>
              ?
            </Typography>
          </Tooltip>
        </Stack>
      )}

      {/* Controls */}
      {!isComplete && (
        <Stack direction="row" spacing={1} alignItems="center" mb={loading ? 2 : 0}>
          {!loading ? (
            <Button
              variant="contained"
              size="small"
              startIcon={<PlayArrowIcon />}
              onClick={handleStart}
              disabled={!selectedFile}
            >
              Generate Preview ({duration}s clip)
            </Button>
          ) : (
            <Button
              variant="outlined"
              size="small"
              color="error"
              startIcon={<StopIcon />}
              onClick={handleCancel}
            >
              Cancel
            </Button>
          )}

          {selectedFile && !loading && (
            <Chip
              label={selectedFile.name}
              size="small"
              variant="outlined"
              onDelete={() => setSelectedFile(null)}
            />
          )}
        </Stack>
      )}

      {/* Progress */}
      {loading && progress && (
        <Box>
          <LinearProgress
            variant="determinate"
            value={progress.percent}
            sx={{
              height: 8,
              borderRadius: 4,
              bgcolor: 'rgba(255,255,255,0.06)',
              '& .MuiLinearProgress-bar': {
                borderRadius: 4,
                background: `linear-gradient(90deg, ${tokens.primaryDark}, ${tokens.primary})`,
              },
            }}
          />
          <Stack direction="row" spacing={2} mt={0.5}>
            <Typography variant="caption" color="text.secondary">
              {Math.round(progress.percent)}%
            </Typography>
            {progress.fps > 0 && (
              <Typography variant="caption" color="text.secondary">
                {progress.fps.toFixed(0)} fps
              </Typography>
            )}
            {progress.eta > 0 && (
              <Typography variant="caption" color="text.secondary">
                ETA: {Math.round(progress.eta)}s
              </Typography>
            )}
          </Stack>
        </Box>
      )}

      {loading && !progress && (
        <LinearProgress sx={{ borderRadius: 4, height: 8 }} />
      )}

      {/* Comparison View */}
      {isComplete && result.outputUrl && result.sourceUrl && (
        <Box mt={2}>
          <VideoComparison
            sourceUrl={result.sourceUrl}
            outputUrl={result.outputUrl}
            outputSize={result.outputSize}
            sourceSize={selectedFile?.size}
          />
          <Box mt={1} textAlign="center">
            <Button
              size="small"
              variant="outlined"
              onClick={() => {
                setTestId(null)
                setResult(null)
              }}
            >
              New Test
            </Button>
          </Box>
        </Box>
      )}
    </Box>
  )
}
