import { useForm, Controller, useFieldArray } from 'react-hook-form'
import {
  Box,
  TextField,
  Switch,
  FormControlLabel,
  Button,
  Stack,
  Typography,
  Slider,
  Select,
  MenuItem,
  IconButton,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Divider,
  InputLabel,
  FormControl,
  Alert,
  Tooltip,
} from '@mui/material'
import Grid from '@mui/material/Grid2'
import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/Delete'
import FolderIcon from '@mui/icons-material/Folder'
import SaveIcon from '@mui/icons-material/Save'
import HelpOutlineIcon from '@mui/icons-material/HelpOutline'
import type { Profile } from '../../api'
import { tokens } from '../../theme'
import QualityPreview from './QualityPreview'
import TestTranscodePanel from './TestTranscodePanel'

interface Props {
  open: boolean
  onClose: () => void
  onSave: (profile: Profile) => Promise<void>
  profile: Profile | null // null = create mode
  saving: boolean
  error: string | null
}

const RESOLUTION_PRESETS = [
  { label: '720p', w: 1280, h: 720 },
  { label: '1080p', w: 1920, h: 1080 },
  { label: '1440p', w: 2560, h: 1440 },
  { label: '4K', w: 3840, h: 2160 },
]

const NVENC_MARKS = [
  { value: 1, label: 'p1' },
  { value: 2, label: 'p2' },
  { value: 3, label: 'p3' },
  { value: 4, label: 'p4' },
  { value: 5, label: 'p5' },
  { value: 6, label: 'p6' },
  { value: 7, label: 'p7' },
]

const CQ_ZONES = [
  { min: 0, max: 15, label: 'Visually Lossless', color: tokens.success },
  { min: 16, max: 22, label: 'High Quality', color: tokens.info },
  { min: 23, max: 28, label: 'Balanced', color: tokens.primary },
  { min: 29, max: 35, label: 'Moderate', color: tokens.warning },
  { min: 36, max: 51, label: 'Low Quality', color: tokens.error },
]

function getCqZone(value: number) {
  return CQ_ZONES.find(z => value >= z.min && value <= z.max) ?? CQ_ZONES[2]
}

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

const DEFAULT_PROFILE: Profile = {
  name: '',
  sourceFolders: [''],
  recursive: true,
  replaceFile: false,
  outputFolder: '',
  outputFormat: 'mkv',
  cacheFolder: 'cache',
  maxWidth: 1920,
  maxHeight: 1080,
  downscaleToMax: true,
  renameFiles: true,
  removeHDR: false,
  nvencPreset: 'p4',
  cqValue: 23,
  log: true,
  priority: 5,
  minSizeReduction: 2,
}

export default function ProfileEditor({ open, onClose, onSave, profile, saving, error }: Props) {
  const isEdit = profile !== null
  const { control, handleSubmit, watch, setValue } = useForm<Profile>({
    defaultValues: profile ?? DEFAULT_PROFILE,
  })

  const { fields, append, remove } = useFieldArray({
    control,
    // sourceFolders is string[], react-hook-form needs object array — we use a wrapper
    name: 'sourceFolders' as never,
  })

  const cqValue = watch('cqValue')
  const cqZone = getCqZone(cqValue)
  const nvencPreset = watch('nvencPreset')
  const presetNum = parseInt(nvencPreset?.replace('p', '') || '4')

  const onSubmit = (data: Profile) => {
    // Clean up empty source folders
    data.sourceFolders = data.sourceFolders.filter(f => f.trim() !== '')
    if (data.sourceFolders.length === 0) data.sourceFolders = ['']
    onSave(data)
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      PaperProps={{
        sx: {
          bgcolor: tokens.bgPaper,
          border: `1px solid ${tokens.borderColor}`,
          borderRadius: `${tokens.borderRadius}px`,
        },
      }}
    >
      <DialogTitle sx={{ fontWeight: 700 }}>
        {isEdit ? `Edit Profile: ${profile.name}` : 'New Profile'}
      </DialogTitle>

      <DialogContent>
        {error && (
          <Alert severity="error" sx={{ mb: 2, mt: 1 }}>
            {error}
          </Alert>
        )}

        <Box component="form" id="profile-form" onSubmit={handleSubmit(onSubmit)} sx={{ mt: 1 }}>
          <Stack spacing={3}>
            {/* Name */}
            <Controller
              name="name"
              control={control}
              rules={{ required: 'Name is required' }}
              render={({ field, fieldState }) => (
                <TextField
                  {...field}
                  label="Profile Name"
                  size="small"
                  disabled={isEdit}
                  error={!!fieldState.error}
                  helperText={fieldState.error?.message || (isEdit ? 'Cannot rename profiles' : '')}
                  sx={{ maxWidth: 300 }}
                />
              )}
            />

            <Divider />

            {/* Source Folders */}
            <Box>
              <FieldLabel label="Source Folders" tooltip="Directories to scan for video files. All supported video formats will be discovered and evaluated against this profile's criteria." />
              <Stack spacing={1}>
                {fields.map((field, index) => (
                  <Stack key={field.id} direction="row" spacing={1} alignItems="center">
                    <FolderIcon fontSize="small" sx={{ color: tokens.primary }} />
                    <Controller
                      name={`sourceFolders.${index}`}
                      control={control}
                      render={({ field: f }) => (
                        <TextField
                          {...f}
                          size="small"
                          placeholder="/path/to/media"
                          fullWidth
                        />
                      )}
                    />
                    {fields.length > 1 && (
                      <IconButton size="small" onClick={() => remove(index)} color="error">
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    )}
                  </Stack>
                ))}
                <Button
                  size="small"
                  startIcon={<AddIcon />}
                  onClick={() => append('' as never)}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  Add Folder
                </Button>
              </Stack>
            </Box>

            <Divider />

            {/* Resolution */}
            <Box>
              <FieldLabel label="Max Resolution" tooltip="Videos exceeding these dimensions will be downscaled (if 'Downscale to Max' is on). Aspect ratio is always preserved — the video is scaled to fit within this box." />
              <Stack direction="row" spacing={2} alignItems="center">
                <Controller
                  name="maxWidth"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      label="Width"
                      type="number"
                      size="small"
                      sx={{ width: 120 }}
                      onChange={(e) => field.onChange(parseInt(e.target.value) || 1)}
                    />
                  )}
                />
                <Typography color="text.secondary">x</Typography>
                <Controller
                  name="maxHeight"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      label="Height"
                      type="number"
                      size="small"
                      sx={{ width: 120 }}
                      onChange={(e) => field.onChange(parseInt(e.target.value) || 1)}
                    />
                  )}
                />
              </Stack>
              <Stack direction="row" spacing={1} mt={1}>
                {RESOLUTION_PRESETS.map(p => (
                  <Chip
                    key={p.label}
                    label={p.label}
                    size="small"
                    variant="outlined"
                    onClick={() => {
                      setValue('maxWidth', p.w)
                      setValue('maxHeight', p.h)
                    }}
                    sx={{
                      cursor: 'pointer',
                      '&:hover': { borderColor: tokens.primary },
                    }}
                  />
                ))}
              </Stack>
            </Box>

            {/* Quality Controls */}
            <Grid container spacing={3}>
              {/* NVENC Preset */}
              <Grid size={{ xs: 12, sm: 6 }}>
                <FieldLabel label="NVENC Preset" tooltip="Controls the speed/quality tradeoff of the NVIDIA GPU encoder. p1 is fastest but lowest quality. p7 is slowest but best compression. p4 is a good balance for most use cases." />
                <Box sx={{ px: 1 }}>
                  <Slider
                    value={presetNum}
                    onChange={(_, v) => setValue('nvencPreset', `p${v as number}`)}
                    min={1}
                    max={7}
                    step={1}
                    marks={NVENC_MARKS}
                    valueLabelDisplay="off"
                  />
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="caption" color="text.secondary">Fastest</Typography>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: tokens.primary }}>
                      {nvencPreset}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">Best Quality</Typography>
                  </Stack>
                </Box>
              </Grid>

              {/* CQ Value */}
              <Grid size={{ xs: 12, sm: 6 }}>
                <FieldLabel label="CQ Value (Constant Quality)" tooltip="Lower = higher quality, larger files. Higher = lower quality, smaller files. 0-15: Visually lossless. 16-22: High quality. 23-28: Balanced (recommended). 29-35: Moderate. 36+: Noticeable artifacts." />
                <Box sx={{ px: 1 }}>
                  <Controller
                    name="cqValue"
                    control={control}
                    render={({ field }) => (
                      <Slider
                        {...field}
                        min={0}
                        max={51}
                        step={1}
                        valueLabelDisplay="auto"
                        sx={{
                          '& .MuiSlider-thumb': { bgcolor: cqZone.color },
                          '& .MuiSlider-track': { bgcolor: cqZone.color },
                        }}
                      />
                    )}
                  />
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="caption" color="text.secondary">Best (0)</Typography>
                    <Chip
                      label={`${cqValue} — ${cqZone.label}`}
                      size="small"
                      sx={{ bgcolor: cqZone.color + '22', color: cqZone.color, fontWeight: 600 }}
                    />
                    <Typography variant="caption" color="text.secondary">Worst (51)</Typography>
                  </Stack>
                </Box>
              </Grid>
            </Grid>

            {/* Quality Preview */}
            <QualityPreview
              sourceSizeBytes={1500 * 1024 * 1024}
              sourceW={1920}
              sourceH={1080}
              targetW={watch('maxWidth')}
              targetH={watch('maxHeight')}
              cqValue={cqValue}
              preset={nvencPreset}
              isHDR={watch('removeHDR')}
            />

            <Divider />

            {/* Output Settings */}
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, sm: 3 }}>
                <Tooltip title="MKV supports all subtitle formats (PGS, VobSub, ASS). MP4 is more compatible but cannot hold bitmap subtitles — they will be dropped during transcode." arrow>
                  <Controller
                    name="outputFormat"
                    control={control}
                    render={({ field }) => (
                      <FormControl size="small" fullWidth>
                        <InputLabel>Format</InputLabel>
                        <Select {...field} label="Format">
                          <MenuItem value="mkv">MKV</MenuItem>
                          <MenuItem value="mp4">MP4</MenuItem>
                        </Select>
                      </FormControl>
                    )}
                  />
                </Tooltip>
              </Grid>

              <Grid size={{ xs: 6, sm: 3 }}>
                <Controller
                  name="priority"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      label="Priority"
                      type="number"
                      size="small"
                      fullWidth
                      helperText="Higher = processed first"
                      slotProps={{ htmlInput: { min: 1, max: 10 } }}
                      onChange={(e) => field.onChange(parseInt(e.target.value) || 5)}
                    />
                  )}
                />
              </Grid>

              <Grid size={{ xs: 6, sm: 3 }}>
                <Controller
                  name="minSizeReduction"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      label="Min Size Reduction %"
                      type="number"
                      size="small"
                      fullWidth
                      helperText="Skip if output isn't at least this much smaller"
                      slotProps={{ htmlInput: { min: 0, max: 100 } }}
                      onChange={(e) => field.onChange(parseInt(e.target.value) || 0)}
                    />
                  )}
                />
              </Grid>

              <Grid size={{ xs: 12, sm: 6 }}>
                <Controller
                  name="cacheFolder"
                  control={control}
                  render={({ field }) => (
                    <TextField {...field} label="Cache Folder" size="small" fullWidth helperText="Temp directory for in-progress transcodes" />
                  )}
                />
              </Grid>

              <Grid size={{ xs: 12, sm: 6 }}>
                <Controller
                  name="outputFolder"
                  control={control}
                  render={({ field }) => (
                    <TextField
                      {...field}
                      value={field.value ?? ''}
                      label="Output Folder (optional)"
                      size="small"
                      fullWidth
                      helperText="Used when 'Replace Original' is off"
                    />
                  )}
                />
              </Grid>
            </Grid>

            <Divider />

            {/* Feature Flags */}
            <Box>
              <FieldLabel label="Options" tooltip="Toggle features for this profile. Hover over each option for details." />
              <Grid container spacing={0}>
                {([
                  ['recursive', 'Recursive Scan', 'Scan subdirectories within source folders, not just the top level.'],
                  ['replaceFile', 'Replace Original', 'Delete the original file after a successful transcode and replace it with the output. If off, output goes to the Output Folder.'],
                  ['downscaleToMax', 'Downscale to Max', 'Resize videos that exceed the max resolution. If off, oversized videos are only re-encoded without downscaling.'],
                  ['renameFiles', 'Rename Files', 'Append resolution tag (e.g. .720p) to the output filename for easy identification.'],
                  ['removeHDR', 'Remove HDR', 'Tone-map HDR (PQ/HLG) content to SDR. Useful when target displays do not support HDR. Dolby Vision profile 5 cannot be tone-mapped.'],
                  ['log', 'Enable Logging', 'Write per-file transcode logs for this profile. Useful for debugging but increases disk usage.'],
                ] as const).map(([name, label, tip]) => (
                  <Grid key={name} size={{ xs: 6, sm: 4 }}>
                    <Tooltip title={tip} arrow placement="top">
                      <Controller
                        name={name}
                        control={control}
                        render={({ field }) => (
                          <FormControlLabel
                            control={<Switch checked={field.value} onChange={field.onChange} size="small" />}
                            label={<Typography variant="body2">{label}</Typography>}
                          />
                        )}
                      />
                    </Tooltip>
                  </Grid>
                ))}
              </Grid>
            </Box>
            {/* Test Transcode (edit mode only) */}
            {isEdit && (
              <>
                <Divider />
                <TestTranscodePanel
                  profileName={profile.name}
                  sourceFolders={profile.sourceFolders}
                  liveSettings={watch() as unknown as Record<string, unknown>}
                />
              </>
            )}
          </Stack>
        </Box>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="profile-form"
          variant="contained"
          startIcon={<SaveIcon />}
          disabled={saving}
        >
          {saving ? 'Saving...' : isEdit ? 'Update Profile' : 'Create Profile'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
