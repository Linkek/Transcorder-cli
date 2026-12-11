import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Box,
  Typography,
  List,
  ListItemButton,
  ListItemText,
  ListItemIcon,
  TextField,
  CircularProgress,
  Stack,
  Chip,
} from '@mui/material'
import VideoFileIcon from '@mui/icons-material/VideoFile'
import { getSourceFiles, type FileEntry } from '../../api'
import { tokens } from '../../theme'

interface Props {
  folders: string[]
  onSelect: (file: FileEntry) => void
  selectedPath: string | null
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function FileSelector({ folders, onSelect, selectedPath }: Props) {
  const [activeFolder, setActiveFolder] = useState(folders[0] || '')
  const [search, setSearch] = useState('')

  const { data, isLoading } = useQuery({
    queryKey: ['source-files', activeFolder],
    queryFn: () => getSourceFiles(activeFolder, 100),
    enabled: activeFolder.length > 0,
    refetchInterval: false,
  })

  const files = (data?.files ?? []).filter(f =>
    search ? f.name.toLowerCase().includes(search.toLowerCase()) : true,
  )

  return (
    <Box>
      {/* Folder tabs */}
      {folders.length > 1 && (
        <Stack direction="row" spacing={1} mb={1} flexWrap="wrap" useFlexGap>
          {folders.map(f => (
            <Chip
              key={f}
              label={f.split('/').pop() || f}
              size="small"
              variant={activeFolder === f ? 'filled' : 'outlined'}
              onClick={() => setActiveFolder(f)}
              sx={{
                cursor: 'pointer',
                ...(activeFolder === f && { bgcolor: tokens.primary + '33' }),
              }}
            />
          ))}
        </Stack>
      )}

      {/* Search */}
      <TextField
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search files..."
        size="small"
        fullWidth
        sx={{ mb: 1 }}
      />

      {/* File list */}
      <Box
        sx={{
          maxHeight: 300,
          overflow: 'auto',
          bgcolor: tokens.bgSurface,
          border: `1px solid ${tokens.borderColor}`,
          borderRadius: `${tokens.borderRadiusSmall}px`,
        }}
      >
        {isLoading && (
          <Box textAlign="center" py={3}>
            <CircularProgress size={24} />
          </Box>
        )}

        {!isLoading && files.length === 0 && (
          <Typography variant="body2" color="text.secondary" textAlign="center" py={3}>
            No video files found
          </Typography>
        )}

        <List dense disablePadding>
          {files.map(file => (
            <ListItemButton
              key={file.path}
              selected={file.path === selectedPath}
              onClick={() => onSelect(file)}
              sx={{
                '&.Mui-selected': { bgcolor: tokens.primary + '22' },
              }}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <VideoFileIcon fontSize="small" sx={{ color: tokens.primary }} />
              </ListItemIcon>
              <ListItemText
                primary={file.name}
                secondary={formatSize(file.size)}
                primaryTypographyProps={{ variant: 'body2', noWrap: true }}
                secondaryTypographyProps={{ variant: 'caption' }}
              />
            </ListItemButton>
          ))}
        </List>
      </Box>
    </Box>
  )
}
