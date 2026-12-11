import { useMemo, useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  Box,
  Typography,
  Chip,
  IconButton,
  Tooltip,
  Button,
  Stack,
  Menu,
  MenuItem,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  TextField,
  InputAdornment,
} from '@mui/material'
import {
  MaterialReactTable,
  useMaterialReactTable,
  type MRT_ColumnDef,
} from 'material-react-table'
import ReplayIcon from '@mui/icons-material/Replay'
import DeleteIcon from '@mui/icons-material/Delete'
import CleaningServicesIcon from '@mui/icons-material/CleaningServices'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import SearchIcon from '@mui/icons-material/Search'
import ReplayCircleFilledIcon from '@mui/icons-material/ReplayCircleFilled'
import { getJobs, deleteJob, retryJob, clearJobs, type Job } from '../api'
import { tokens, sectionBox, pageHeaderSx } from '../theme'
import { useNotify } from './NotificationProvider'
import ConfirmDialog from './ConfirmDialog'
import JobDetailModal from './JobDetailModal'

function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
}

function formatDuration(seconds: number | undefined): string {
  if (!seconds) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function fileName(fullPath: string): string {
  return fullPath.split('/').pop() || fullPath;
}

const statusColors: Record<string, 'success' | 'error' | 'warning' | 'info' | 'default'> = {
  completed: 'success',
  failed: 'error',
  skipped: 'warning',
  pending: 'info',
  checking: 'info',
  preflight: 'info',
  transcoding: 'info',
  replacing: 'info',
};

export default function JobsTable() {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const [selectedJob, setSelectedJob] = useState<Job | null>(null);
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState<{ status?: string; label: string } | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);

  const { data: completedJobs = [], isLoading: loadingCompleted } = useQuery({
    queryKey: ['jobs', 'completed'],
    queryFn: () => getJobs('completed'),
    refetchInterval: 10_000,
  });
  const { data: pendingJobs = [], isLoading: loadingPending } = useQuery({
    queryKey: ['jobs', 'active'],
    queryFn: () => getJobs('pending,checking,preflight,transcoding,replacing'),
    refetchInterval: 3_000,
  });
  const { data: failedJobs = [], isLoading: loadingFailed } = useQuery({
    queryKey: ['jobs', 'failed'],
    queryFn: () => getJobs('failed'),
    refetchInterval: 10_000,
  });
  const { data: skippedJobs = [], isLoading: loadingSkipped } = useQuery({
    queryKey: ['jobs', 'skipped'],
    queryFn: () => getJobs('skipped'),
    refetchInterval: 10_000,
  });

  const isLoading = loadingCompleted || loadingPending || loadingFailed || loadingSkipped;

  const deleteMut = useMutation({
    mutationFn: deleteJob,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      notify('Job deleted');
    },
  });
  const retryMut = useMutation({
    mutationFn: retryJob,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      notify('Job queued for retry');
    },
  });
  const clearMut = useMutation({
    mutationFn: clearJobs,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
      notify('Jobs cleared');
      setConfirmClear(null);
    },
  });

  const handleRetryAll = async () => {
    setRetryingAll(true);
    let count = 0;
    for (const job of failedJobs) {
      try {
        await retryJob(job.id);
        count++;
      } catch { /* skip */ }
    }
    queryClient.invalidateQueries({ queryKey: ['jobs'] });
    notify(`${count} failed job(s) queued for retry`);
    setRetryingAll(false);
  };

  const [clearAnchor, setClearAnchor] = useState<null | HTMLElement>(null);

  // Filter jobs by search term
  const filterJobs = (jobs: Job[]) => {
    if (!search.trim()) return jobs;
    const term = search.toLowerCase();
    return jobs.filter(j =>
      fileName(j.sourcePath).toLowerCase().includes(term) ||
      j.profileName.toLowerCase().includes(term) ||
      (j.error && j.error.toLowerCase().includes(term))
    );
  };

  const columns = useMemo<MRT_ColumnDef<Job>[]>(() => [
    { accessorKey: 'id', header: 'ID', size: 60 },
    {
      accessorKey: 'sourcePath',
      header: 'File',
      Cell: ({ cell }) => (
        <Tooltip title={cell.getValue<string>()} arrow>
          <Typography variant="body2" noWrap sx={{ maxWidth: 300, cursor: 'pointer' }}>
            {fileName(cell.getValue<string>())}
          </Typography>
        </Tooltip>
      ),
      size: 300,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      size: 120,
      Cell: ({ cell }) => {
        const status = cell.getValue<string>();
        return <Chip label={status} color={statusColors[status] || 'default'} size="small" variant="outlined" />;
      },
    },
    { accessorKey: 'profileName', header: 'Profile', size: 110 },
    {
      accessorKey: 'width',
      header: 'Resolution',
      size: 110,
      Cell: ({ row }) => {
        const w = row.original.width;
        const h = row.original.height;
        if (!w || !h) return '—';
        return `${w}×${h}`;
      },
    },
    { accessorKey: 'codec', header: 'Codec', size: 90 },
    {
      accessorKey: 'isHDR', header: 'HDR', size: 70,
      Cell: ({ cell }) => (cell.getValue() ? <Chip label="HDR" size="small" color="secondary" variant="outlined" /> : '—'),
    },
    { accessorKey: 'fileSize', header: 'Size', size: 90, Cell: ({ cell }) => formatBytes(cell.getValue<number>()) },
    { accessorKey: 'duration', header: 'Duration', size: 90, Cell: ({ cell }) => formatDuration(cell.getValue<number>()) },
    {
      accessorKey: 'createdAt', header: 'Created', size: 160,
      Cell: ({ cell }) => { const val = cell.getValue<string>(); return val ? new Date(val).toLocaleString() : '—'; },
    },
    {
      accessorKey: 'error', header: 'Error', size: 200,
      Cell: ({ cell }) => {
        const err = cell.getValue<string | null>();
        if (!err) return '—';
        return (
          <Tooltip title={err} arrow>
            <Typography variant="body2" color="error" noWrap sx={{ maxWidth: 200 }}>{err}</Typography>
          </Tooltip>
        );
      },
    },
  ], []);

  return (
    <Box sx={sectionBox}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" mb={2} flexWrap="wrap" gap={1}>
        <Box>
          <Typography variant="h5" sx={pageHeaderSx}>Jobs</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Transcode queue and history
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          {/* Search */}
          <TextField
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name..."
            size="small"
            sx={{ width: 180, '& .MuiOutlinedInput-root': { height: 32, fontSize: '0.8rem' } }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ fontSize: 16, color: tokens.textMuted }} />
                  </InputAdornment>
                ),
              },
            }}
          />
          {/* Retry All Failed */}
          {failedJobs.length > 0 && (
            <Button
              size="small"
              variant="outlined"
              color="primary"
              startIcon={<ReplayCircleFilledIcon />}
              onClick={handleRetryAll}
              disabled={retryingAll}
            >
              {retryingAll ? 'Retrying...' : `Retry All (${failedJobs.length})`}
            </Button>
          )}
          <Button
            size="small"
            startIcon={<CleaningServicesIcon />}
            onClick={(e) => setClearAnchor(e.currentTarget)}
            variant="outlined"
            color="warning"
          >
            Clear
          </Button>
          <Menu
            anchorEl={clearAnchor}
            open={Boolean(clearAnchor)}
            onClose={() => setClearAnchor(null)}
          >
            <MenuItem onClick={() => { setConfirmClear({ status: 'completed', label: 'completed' }); setClearAnchor(null) }}>
              Clear Completed
            </MenuItem>
            <MenuItem onClick={() => { setConfirmClear({ status: 'failed', label: 'failed' }); setClearAnchor(null) }}>
              Clear Failed
            </MenuItem>
            <MenuItem onClick={() => { setConfirmClear({ status: 'skipped', label: 'skipped' }); setClearAnchor(null) }}>
              Clear Skipped
            </MenuItem>
            <MenuItem onClick={() => { setConfirmClear({ label: 'all' }); setClearAnchor(null) }}>
              Clear All
            </MenuItem>
          </Menu>
        </Stack>
      </Stack>

      {/* Completed */}
      <StatusSection
        title="Completed"
        count={filterJobs(completedJobs).length}
        color="success"
        jobs={filterJobs(completedJobs)}
        columns={columns}
        isLoading={isLoading}
        defaultExpanded
        onRowClick={setSelectedJob}
        renderRowActions={(row) => (
          <Tooltip title="Delete">
            <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); deleteMut.mutate(row.original.id) }}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      />

      {/* Pending / Active */}
      <StatusSection
        title="Pending / Active"
        count={filterJobs(pendingJobs).length}
        color="info"
        jobs={filterJobs(pendingJobs)}
        columns={columns}
        isLoading={isLoading}
        defaultExpanded
        onRowClick={setSelectedJob}
      />

      {/* Failed */}
      <StatusSection
        title="Failed"
        count={filterJobs(failedJobs).length}
        color="error"
        jobs={filterJobs(failedJobs)}
        columns={columns}
        isLoading={isLoading}
        defaultExpanded
        visibleColumns={{ error: true }}
        onRowClick={setSelectedJob}
        renderRowActions={(row) => (
          <Stack direction="row" spacing={0.5}>
            <Tooltip title="Retry">
              <IconButton size="small" color="primary" onClick={(e) => { e.stopPropagation(); retryMut.mutate(row.original.id) }}>
                <ReplayIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="Delete">
              <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); deleteMut.mutate(row.original.id) }}>
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        )}
      />

      {/* Skipped */}
      <StatusSection
        title="Skipped"
        count={filterJobs(skippedJobs).length}
        color="warning"
        jobs={filterJobs(skippedJobs)}
        columns={columns}
        isLoading={isLoading}
        defaultExpanded={false}
        onRowClick={setSelectedJob}
        renderRowActions={(row) => (
          <Tooltip title="Delete">
            <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); deleteMut.mutate(row.original.id) }}>
              <DeleteIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      />

      {/* Job Detail Modal */}
      <JobDetailModal
        job={selectedJob}
        open={selectedJob !== null}
        onClose={() => setSelectedJob(null)}
      />

      {/* Clear Confirmation */}
      <ConfirmDialog
        open={confirmClear !== null}
        title="Clear Jobs"
        message={`Are you sure you want to clear ${confirmClear?.label ?? ''} jobs? This cannot be undone.`}
        confirmLabel="Clear"
        confirmColor="warning"
        onConfirm={() => confirmClear && clearMut.mutate(confirmClear.status)}
        onCancel={() => setConfirmClear(null)}
        loading={clearMut.isPending}
      />
    </Box>
  );
}

// ─── Status Section Sub-Component ─────────────────────────────────────────────

interface StatusSectionProps {
  title: string;
  count: number;
  color: 'success' | 'error' | 'warning' | 'info';
  jobs: Job[];
  columns: MRT_ColumnDef<Job>[];
  isLoading: boolean;
  defaultExpanded?: boolean;
  visibleColumns?: Record<string, boolean>;
  onRowClick?: (job: Job) => void;
  renderRowActions?: (row: { original: Job }) => React.ReactNode;
}

function StatusSection({
  title,
  count,
  color,
  jobs,
  columns,
  isLoading,
  defaultExpanded = true,
  visibleColumns,
  onRowClick,
  renderRowActions,
}: StatusSectionProps) {
  const table = useMaterialReactTable({
    columns,
    data: jobs,
    enableRowActions: !!renderRowActions,
    positionActionsColumn: 'last',
    renderRowActions: renderRowActions ? ({ row }) => renderRowActions(row) : undefined,
    state: { isLoading },
    initialState: {
      sorting: [{ id: 'id', desc: true }],
      density: 'compact',
      columnVisibility: { error: false, status: false, ...visibleColumns },
    },
    enableColumnResizing: true,
    enableStickyHeader: true,
    enableRowVirtualization: true,
    enablePagination: false,
    enableTopToolbar: false,
    enableBottomToolbar: false,
    muiTablePaperProps: {
      sx: { border: 'none', boxShadow: 'none', background: 'transparent' },
    },
    muiTableContainerProps: { sx: { maxHeight: 500 } },
    muiTableBodyRowProps: onRowClick
      ? ({ row }) => ({
          onClick: () => onRowClick(row.original),
          sx: { cursor: 'pointer', '&:hover': { bgcolor: 'rgba(124, 77, 255, 0.05)' } },
        })
      : undefined,
  });

  return (
    <Accordion defaultExpanded={defaultExpanded} sx={{ mb: 1.5 }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Typography fontWeight={600}>{title}</Typography>
          <Chip label={count} size="small" color={color} variant="outlined" />
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ p: 0 }}>
        <MaterialReactTable table={table} />
      </AccordionDetails>
    </Accordion>
  );
}
