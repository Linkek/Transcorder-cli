import { useForm, Controller } from 'react-hook-form'
import {
  Box,
  TextField,
  Switch,
  FormControlLabel,
  Button,
  Stack,
  Typography,
  Alert,
  Slider,
  Chip,
  Tooltip,
} from '@mui/material'
import HelpOutlineIcon from '@mui/icons-material/HelpOutline'
import SaveIcon from '@mui/icons-material/Save'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import type { GlobalConfig } from '../../api'
import { tokens } from '../../theme'

function FieldLabel({ label, tooltip }: { label: string; tooltip: string }) {
  return (
    <Stack direction="row" spacing={0.5} alignItems="center" mb={1}>
      <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem' }}>
        {label}
      </Typography>
      <Tooltip title={tooltip} arrow placement="right">
        <HelpOutlineIcon sx={{ fontSize: 14, color: tokens.textMuted, cursor: 'help' }} />
      </Tooltip>
    </Stack>
  )
}

interface Props {
  config: GlobalConfig
  onSave: (config: GlobalConfig) => Promise<void>
  saving: boolean
  error: string | null
}

export default function GlobalConfigEditor({ config, onSave, saving, error }: Props) {
  const { control, handleSubmit, watch } = useForm<GlobalConfig>({
    defaultValues: config,
  })

  const currentPort = watch('webuiPort')
  const portChanged = currentPort !== config.webuiPort

  return (
    <Box component="form" onSubmit={handleSubmit(onSave)}>
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Stack spacing={3}>
        {/* Workers */}
        <Box>
          <FieldLabel label="Concurrent Workers" tooltip="Number of simultaneous GPU encoding slots. Each worker uses one NVENC session. Most GPUs support 2-3 concurrent sessions; consumer GPUs may be limited to 2." />
          <Controller
            name="workers"
            control={control}
            render={({ field }) => (
              <Box sx={{ px: 1 }}>
                <Slider
                  {...field}
                  min={1}
                  max={8}
                  step={1}
                  marks={[
                    { value: 1, label: '1' },
                    { value: 2, label: '2' },
                    { value: 4, label: '4' },
                    { value: 8, label: '8' },
                  ]}
                  valueLabelDisplay="auto"
                  sx={{ maxWidth: 400 }}
                />
              </Box>
            )}
          />
        </Box>

        {/* Port */}
        <Box>
          <Controller
            name="webuiPort"
            control={control}
            render={({ field }) => (
              <TextField
                {...field}
                label="Web UI Port"
                type="number"
                size="small"
                helperText="TCP port for the web dashboard"
                slotProps={{ htmlInput: { min: 1, max: 65535 } }}
                sx={{ width: 200 }}
                onChange={(e) => field.onChange(parseInt(e.target.value) || 9800)}
              />
            )}
          />
          {portChanged && (
            <Stack direction="row" spacing={0.5} alignItems="center" mt={0.5}>
              <WarningAmberIcon sx={{ fontSize: 14, color: tokens.warning }} />
              <Typography variant="caption" color="warning.main">
                Port change requires daemon restart
              </Typography>
            </Stack>
          )}
        </Box>

        {/* Rescan Interval */}
        <Controller
          name="rescanIntervalHours"
          control={control}
          render={({ field }) => (
            <TextField
              {...field}
              label="Rescan Interval (hours)"
              type="number"
              size="small"
              helperText="How often to automatically scan source folders for new files. 0 = disabled."
              slotProps={{ htmlInput: { min: 0 } }}
              sx={{ width: 200 }}
              onChange={(e) => field.onChange(parseInt(e.target.value) || 0)}
            />
          )}
        />

        {/* Auth */}
        <Stack direction="row" spacing={2}>
          <Controller
            name="webuiUsername"
            control={control}
            render={({ field }) => (
              <TextField {...field} label="Username" size="small" sx={{ width: 200 }} />
            )}
          />
          <Controller
            name="webuiPassword"
            control={control}
            render={({ field }) => (
              <TextField {...field} label="Password" type="password" size="small" sx={{ width: 200 }} />
            )}
          />
        </Stack>

        {/* Boolean toggles */}
        <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
          <Tooltip title="Skip login when accessing the web UI from localhost (127.0.0.1). Useful for local setups, but disable if the machine is shared." arrow>
            <Controller
              name="localAllow"
              control={control}
              render={({ field }) => (
                <FormControlLabel
                  control={<Switch checked={field.value} onChange={field.onChange} />}
                  label="Localhost bypass auth"
                />
              )}
            />
          </Tooltip>
          <Tooltip title="Start the queue in paused state when the daemon launches. No jobs will process until you manually resume." arrow>
            <Controller
              name="pauseOnStartup"
              control={control}
              render={({ field }) => (
                <FormControlLabel
                  control={<Switch checked={field.value} onChange={field.onChange} />}
                  label="Pause on startup"
                />
              )}
            />
          </Tooltip>
        </Stack>

        <Box>
          <Button
            type="submit"
            variant="contained"
            startIcon={<SaveIcon />}
            disabled={saving}
            sx={{ mt: 1 }}
          >
            {saving ? 'Saving...' : 'Save Global Settings'}
          </Button>
        </Box>
      </Stack>
    </Box>
  )
}
