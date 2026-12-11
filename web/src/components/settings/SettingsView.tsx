import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Typography,
  Card,
  CardContent,
  Chip,
  Stack,
  Divider,
  Button,
  LinearProgress,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  IconButton,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
} from '@mui/material'
import Grid from '@mui/material/Grid2'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import AddIcon from '@mui/icons-material/Add'
import EditIcon from '@mui/icons-material/Edit'
import DeleteIcon from '@mui/icons-material/Delete'
import SettingsIcon from '@mui/icons-material/Settings'
import SpeedIcon from '@mui/icons-material/Speed'
import FolderIcon from '@mui/icons-material/Folder'
import {
  getConfig,
  createProfile,
  updateProfile,
  deleteProfile,
  updateGlobalConfig,
  getProfileStats,
  type Profile,
  type GlobalConfig,
  type ConfigPayload,
  type ProfileStats,
} from '../../api'
import { tokens, sectionBox, pageHeaderSx } from '../../theme'
import { useNotify } from '../NotificationProvider'
import ProfileEditor from './ProfileEditor'
import GlobalConfigEditor from './GlobalConfigEditor'
import BenchmarkPanel from './BenchmarkPanel'

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)} ${units[i]}`
}

function ProfileCard({
  profile,
  stats,
  onEdit,
  onDelete,
}: {
  profile: Profile
  stats?: ProfileStats
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <Card sx={{ bgcolor: tokens.bgSurface }}>
      <CardContent sx={{ p: 2.5 }}>
        <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
          <Typography variant="h6" sx={{ mb: 0, fontWeight: 600 }}>
            {profile.name}
          </Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            {stats && (stats.completed > 0 || stats.failed > 0 || stats.pending > 0) && (
              <>
                {stats.completed > 0 && (
                  <Chip label={`${stats.completed} done`} size="small" color="success" variant="outlined" />
                )}
                {stats.failed > 0 && (
                  <Chip label={`${stats.failed} failed`} size="small" color="error" variant="outlined" />
                )}
                {stats.pending > 0 && (
                  <Chip label={`${stats.pending} pending`} size="small" color="info" variant="outlined" />
                )}
                {stats.savedBytes > 0 && (
                  <Chip label={`${formatBytes(stats.savedBytes)} saved`} size="small" color="secondary" variant="outlined" />
                )}
              </>
            )}
            <Chip
              label={`Priority ${profile.priority}`}
              size="small"
              variant="outlined"
              sx={{ borderColor: tokens.borderColorLight }}
            />
            <Tooltip title="Edit profile">
              <IconButton size="small" onClick={onEdit} sx={{ color: tokens.primary }}>
                <EditIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="Delete profile">
              <IconButton size="small" onClick={onDelete} sx={{ color: tokens.error }}>
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        </Box>

        <Divider sx={{ mb: 2 }} />

        <Grid container spacing={2}>
          <Grid size={{ xs: 12 }}>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem' }}
            >
              Source Folders
            </Typography>
            <Stack spacing={0.5} mt={0.5}>
              {profile.sourceFolders.map((f, i) => (
                <Stack key={i} direction="row" spacing={0.5} alignItems="center">
                  <FolderIcon fontSize="small" sx={{ color: tokens.primary, fontSize: 16 }} />
                  <Typography variant="body2" noWrap sx={{ color: tokens.textPrimary }}>
                    {f}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Grid>

          {([
            ['Max Resolution', `${profile.maxWidth}x${profile.maxHeight}`],
            ['Output Format', `.${profile.outputFormat}`],
            ['NVENC Preset', profile.nvencPreset],
            ['CQ Value', String(profile.cqValue)],
            ['Min Size Reduction', `${profile.minSizeReduction}%`],
          ] as const).map(([label, value]) => (
            <Grid key={label} size={{ xs: 6, sm: 3 }}>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ textTransform: 'uppercase', letterSpacing: '0.05em', fontSize: '0.7rem' }}
              >
                {label}
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {value}
              </Typography>
            </Grid>
          ))}

          <Grid size={{ xs: 12 }}>
            <Stack direction="row" spacing={1} mt={1} flexWrap="wrap" useFlexGap>
              {profile.recursive && <Chip label="Recursive" size="small" variant="outlined" />}
              {profile.replaceFile && (
                <Chip label="Replace Original" size="small" color="error" variant="outlined" />
              )}
              {profile.downscaleToMax && (
                <Chip label="Downscale" size="small" color="info" variant="outlined" />
              )}
              {profile.renameFiles && <Chip label="Rename Files" size="small" variant="outlined" />}
              {profile.removeHDR && (
                <Chip label="Remove HDR" size="small" color="secondary" variant="outlined" />
              )}
              {profile.log && <Chip label="Logging" size="small" variant="outlined" />}
            </Stack>
          </Grid>
        </Grid>
      </CardContent>
    </Card>
  )
}

export default function SettingsView() {
  const queryClient = useQueryClient()
  const notify = useNotify()
  const [editProfile, setEditProfile] = useState<Profile | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [editorError, setEditorError] = useState<string | null>(null)
  const [globalError, setGlobalError] = useState<string | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['config'],
    queryFn: getConfig,
    refetchInterval: 30000,
  })

  const { data: profileStatsData } = useQuery({
    queryKey: ['profileStats'],
    queryFn: getProfileStats,
    refetchInterval: 15000,
  })

  const profileStatsMap = new Map(
    (profileStatsData ?? []).map(s => [s.profileName, s])
  )

  const profiles = data?.profiles ?? []
  const globalConfig = data?.global

  // Profile mutations
  const createMutation = useMutation({
    mutationFn: (profile: Profile) => createProfile(profile),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['config'] })
      queryClient.invalidateQueries({ queryKey: ['profiles'] })
      setEditorOpen(false)
      setEditorError(null)
      notify('Profile created')
    },
    onError: (err: Error) => setEditorError(err.message),
  })

  const updateMutation = useMutation({
    mutationFn: ({ name, profile }: { name: string; profile: Profile }) =>
      updateProfile(name, profile),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['config'] })
      queryClient.invalidateQueries({ queryKey: ['profiles'] })
      setEditorOpen(false)
      setEditorError(null)
      notify('Profile updated')
    },
    onError: (err: Error) => setEditorError(err.message),
  })

  const deleteMutation = useMutation({
    mutationFn: (name: string) => deleteProfile(name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['config'] })
      queryClient.invalidateQueries({ queryKey: ['profiles'] })
      setDeleteTarget(null)
      notify('Profile deleted')
    },
  })

  const globalMutation = useMutation({
    mutationFn: (config: GlobalConfig) => updateGlobalConfig(config),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['config'] })
      setGlobalError(null)
      notify('Global settings saved')
    },
    onError: (err: Error) => {
      setGlobalError(err.message)
      notify(err.message, 'error')
    },
  })

  const handleOpenCreate = () => {
    setEditProfile(null)
    setEditorError(null)
    setEditorOpen(true)
  }

  const handleOpenEdit = (profile: Profile) => {
    setEditProfile(profile)
    setEditorError(null)
    setEditorOpen(true)
  }

  const handleSaveProfile = async (profile: Profile) => {
    if (editProfile) {
      await updateMutation.mutateAsync({ name: editProfile.name, profile })
    } else {
      await createMutation.mutateAsync(profile)
    }
  }

  const handleSaveGlobal = async (config: GlobalConfig) => {
    await globalMutation.mutateAsync(config)
  }

  return (
    <Box sx={sectionBox}>
      {/* Header */}
      <Box mb={3}>
        <Typography variant="h5" sx={pageHeaderSx}>
          Settings
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Manage profiles and global configuration
        </Typography>
      </Box>

      {isLoading && <LinearProgress sx={{ borderRadius: 1, mb: 2 }} />}

      {/* Global Config */}
      {globalConfig && (
        <Accordion defaultExpanded={false} sx={{ mb: 3 }}>
          <AccordionSummary expandIcon={<ExpandMoreIcon />}>
            <Stack direction="row" spacing={1} alignItems="center">
              <SettingsIcon fontSize="small" sx={{ color: tokens.primary }} />
              <Typography variant="subtitle1" fontWeight={600}>
                Global Configuration
              </Typography>
            </Stack>
          </AccordionSummary>
          <AccordionDetails>
            <GlobalConfigEditor
              config={globalConfig}
              onSave={handleSaveGlobal}
              saving={globalMutation.isPending}
              error={globalError}
            />
          </AccordionDetails>
        </Accordion>
      )}

      {/* Benchmarks */}
      <Accordion defaultExpanded={false} sx={{ mb: 3 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Stack direction="row" spacing={1} alignItems="center">
            <SpeedIcon fontSize="small" sx={{ color: tokens.secondary }} />
            <Typography variant="subtitle1" fontWeight={600}>
              GPU Benchmarks & Time Estimation
            </Typography>
          </Stack>
        </AccordionSummary>
        <AccordionDetails>
          <BenchmarkPanel />
        </AccordionDetails>
      </Accordion>

      {/* Profiles */}
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
        <Typography variant="subtitle1" fontWeight={600}>
          Profiles
        </Typography>
        <Button
          variant="outlined"
          size="small"
          startIcon={<AddIcon />}
          onClick={handleOpenCreate}
        >
          Add Profile
        </Button>
      </Box>

      <Stack spacing={tokens.gridSpacing}>
        {profiles.map((p) => (
          <ProfileCard
            key={p.name}
            profile={p}
            stats={profileStatsMap.get(p.name)}
            onEdit={() => handleOpenEdit(p)}
            onDelete={() => setDeleteTarget(p.name)}
          />
        ))}
      </Stack>

      {!isLoading && profiles.length === 0 && (
        <Typography color="text.secondary" textAlign="center" py={4}>
          No profiles configured
        </Typography>
      )}

      {/* Profile Editor Dialog */}
      <ProfileEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        onSave={handleSaveProfile}
        profile={editProfile}
        saving={createMutation.isPending || updateMutation.isPending}
        error={editorError}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        PaperProps={{
          sx: {
            bgcolor: tokens.bgPaper,
            border: `1px solid ${tokens.borderColor}`,
            borderRadius: `${tokens.borderRadius}px`,
          },
        }}
      >
        <DialogTitle>Delete Profile</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Are you sure you want to delete profile "{deleteTarget}"? This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
            disabled={deleteMutation.isPending}
          >
            {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}
