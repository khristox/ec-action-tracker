// src/components/actiontracker/actions/ActionDetail.jsx

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate, useParams } from 'react-router-dom';

import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  TextField,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';

import {
  ArrowBack,
  Assignment,
  AccessTime,
  Category,
  CheckCircle,
  Delete,
  Email,
  Error as ErrorIcon,
  Event,
  ExpandLess,
  ExpandMore,
  Flag,
  History,
  Info,
  Label,
  Lightbulb,
  People,
  Phone,
  PriorityHigh,
  Print,
  Refresh,
  Schedule,
  Star as StarIcon,
  TaskAlt,
} from '@mui/icons-material';

import LockIcon from '@mui/icons-material/Lock';

import {
  selectCurrentAction,
  selectActionImplementers,
  fetchActionById,
  updateActionProgress,
  deleteAction,
  clearCurrentAction,
  clearError,
  fetchActionImplementers,
} from '../../../store/slices/actionTracker/actionSlice';

import {
  fetchActionTrackerAttributes,
  selectActionStatusOptions,
} from '../../../store/slices/actionTracker/meetingSlice';

import api from '../../../services/api';

// ============================================================
// CONSTANTS
// ============================================================

const DEFAULT_PROGRESS = 0;

const PRIORITY = {
  1: {
    label: 'High',
    color: 'error',
    icon: <PriorityHigh />,
    stars: 4,
  },
  2: {
    label: 'Medium-High',
    color: 'warning',
    icon: <Schedule />,
    stars: 3,
  },
  3: {
    label: 'Medium-Low',
    color: 'info',
    icon: <Info />,
    stars: 2,
  },
  4: {
    label: 'Low',
    color: 'success',
    icon: <CheckCircle />,
    stars: 1,
  },
};

const STATUS_CONFIG = {
  pending: {
    label: 'Pending',
    color: '#92400E',
    bgColor: '#FEF3C7',
    borderColor: '#F59E0B',
    icon: <Schedule fontSize="small" />,
  },

  in_progress: {
    label: 'In Progress',
    color: '#1D4ED8',
    bgColor: '#DBEAFE',
    borderColor: '#3B82F6',
    icon: <Refresh fontSize="small" />,
  },

  completed: {
    label: 'Completed',
    color: '#047857',
    bgColor: '#D1FAE5',
    borderColor: '#10B981',
    icon: <CheckCircle fontSize="small" />,
  },

  cancelled: {
    label: 'Cancelled',
    color: '#B91C1C',
    bgColor: '#FEE2E2',
    borderColor: '#EF4444',
    icon: <ErrorIcon fontSize="small" />,
  },

  overdue: {
    label: 'Overdue',
    color: '#C2410C',
    bgColor: '#FFEDD5',
    borderColor: '#F97316',
    icon: <AccessTime fontSize="small" />,
  },
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isValidUUID = (value) =>
  typeof value === 'string' && UUID_REGEX.test(value.trim());

const clampProgress = (value) => {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return DEFAULT_PROGRESS;
  }

  return Math.min(100, Math.max(0, numericValue));
};

const formatDate = (value, fallback = '—') => {
  if (!value) {
    return fallback;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return fallback;
  }

  return date.toLocaleDateString();
};

const formatDateTime = (value, fallback = 'Recent') => {
  if (!value) {
    return fallback;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return fallback;
  }

  return date.toLocaleString();
};

const getErrorMessage = (error, fallback) => {
  if (!error) {
    return fallback;
  }

  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }

  if (typeof error?.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error?.detail === 'string' && error.detail.trim()) {
    return error.detail.trim();
  }

  if (typeof error?.response?.data?.detail === 'string') {
    return error.response.data.detail;
  }

  if (typeof error?.response?.data?.message === 'string') {
    return error.response.data.message;
  }

  return fallback;
};

const isRequestCancelled = (error) => {
  return (
    error?.code === 'ERR_CANCELED' ||
    error?.name === 'CanceledError' ||
    error?.message === 'canceled' ||
    error?.message === 'Cancel'
  );
};

const statusKey = (value) => {
  const normalized = String(value || '')
    .replace(/^action[_ ]status[_ -]*/i, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

  const aliases = {
    not_started: 'pending',
    started: 'in_progress',
    awaiting: 'in_progress',
    awaiting_approval: 'in_progress',
    in_review: 'in_progress',
    on_hold: 'in_progress',
    blocked: 'in_progress',
    closed: 'completed',
    ended: 'completed',
  };

  return aliases[normalized] || normalized;
};

const optionKey = (option) => {
  if (!option || typeof option !== 'object') {
    return '';
  }

  return statusKey(
    option.code ||
      option.short_name ||
      option.name ||
      option.label ||
      option.value
  );
};

// ============================================================
// PRIORITY STARS
// ============================================================

const PriorityStars = ({ priority }) => {
  const theme = useTheme();
  const isDarkMode = theme.palette.mode === 'dark';

  const numericPriority = Number(priority);
  const starCount = PRIORITY[numericPriority]?.stars || 0;
  const priorityLabel = PRIORITY[numericPriority]?.label || 'Unknown';

  const filledColor = isDarkMode ? '#FBBF24' : '#F59E0B';
  const emptyColor = isDarkMode
    ? 'rgba(255,255,255,0.1)'
    : '#E5E7EB';

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
      }}
      aria-label={`Priority: ${priorityLabel}`}
    >
      {[1, 2, 3, 4].map((index) => (
        <StarIcon
          key={index}
          sx={{
            fontSize: 16,
            color: index <= starCount ? filledColor : emptyColor,
          }}
        />
      ))}

      <Typography
        variant="caption"
        sx={{
          ml: 0.5,
          color: 'text.secondary',
          fontWeight: 500,
          fontSize: '0.7rem',
        }}
      >
        ({priorityLabel})
      </Typography>
    </Box>
  );
};

// ============================================================
// DETAIL FIELD
// ============================================================

const DetailField = ({
  label,
  value,
  icon,
  isDarkMode,
}) => (
  <Box
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      py: 1,
      borderBottom: `1px solid ${
        isDarkMode
          ? 'rgba(255,255,255,0.06)'
          : '#F3F4F6'
      }`,
      '&:last-child': {
        borderBottom: 'none',
      },
    }}
  >
    <Box
      sx={{
        color: isDarkMode
          ? 'rgba(255,255,255,0.4)'
          : '#9CA3AF',
        display: 'flex',
        alignItems: 'center',
        minWidth: 20,
      }}
    >
      {React.isValidElement(icon)
        ? React.cloneElement(icon, {
            fontSize: 'small',
          })
        : <Info fontSize="small" />}
    </Box>

    <Typography
      variant="body2"
      component="span"
      sx={{
        color: isDarkMode
          ? 'rgba(255,255,255,0.5)'
          : '#6B7280',
        fontWeight: 500,
        minWidth: 100,
        flexShrink: 0,
        fontSize: '0.8rem',
      }}
    >
      {label}
    </Typography>

    <Box
      component="div"
      sx={{
        color: isDarkMode
          ? '#FFFFFF'
          : '#111827',
        fontWeight: 500,
        wordBreak: 'break-word',
        overflowWrap: 'anywhere',
        flex: 1,
        fontSize: '0.85rem',
        minWidth: 0,
      }}
    >
      {value || '—'}
    </Box>
  </Box>
);

// ============================================================
// IMPLEMENTER CARD
// ============================================================

const ImplementerCard = ({
  person,
  isDarkMode,
}) => {
  const safePerson =
    person && typeof person === 'object'
      ? person
      : {};

  const name =
    typeof safePerson.name === 'string' &&
    safePerson.name.trim()
      ? safePerson.name.trim()
      : 'Unknown implementer';

  const email =
    typeof safePerson.email === 'string'
      ? safePerson.email.trim()
      : '';

  const phone =
    typeof safePerson.phone === 'string'
      ? safePerson.phone.trim()
      : '';

  const getInitials = (value) => {
    const cleanName = String(value || '').trim();

    if (!cleanName) {
      return '?';
    }

    const parts = cleanName
      .split(/\s+/)
      .filter(Boolean);

    if (parts.length >= 2) {
      return (
        `${parts[0][0]}${parts[1][0]}`
      ).toUpperCase();
    }

    return parts[0]?.[0]?.toUpperCase() || '?';
  };

  return (
    <Box
      sx={{
        p: 1.5,
        borderRadius: 1.5,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
        bgcolor: isDarkMode
          ? 'rgba(255,255,255,0.02)'
          : '#F9FAFB',
        border: isDarkMode
          ? '1px solid rgba(255,255,255,0.06)'
          : '1px solid #E5E7EB',
        transition: 'all 0.2s',
        '&:hover': {
          bgcolor: isDarkMode
            ? 'rgba(255,255,255,0.05)'
            : '#F3F4F6',
        },
      }}
    >
      <Stack
        direction="row"
        alignItems="center"
        spacing={1.5}
        sx={{
          minWidth: 0,
          flex: 1,
        }}
      >
        <Avatar
          sx={{
            width: 32,
            height: 32,
            fontSize: '0.75rem',
            bgcolor: 'primary.main',
            flexShrink: 0,
          }}
        >
          {getInitials(name)}
        </Avatar>

        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant="body2"
            fontWeight={600}
            sx={{
              color: isDarkMode
                ? '#fff'
                : 'text.primary',
              overflowWrap: 'anywhere',
            }}
          >
            {name}
          </Typography>

          {(email || phone) && (
            <Stack
              direction="row"
              spacing={1.5}
              alignItems="center"
              flexWrap="wrap"
              useFlexGap
            >
              {email && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                    overflowWrap: 'anywhere',
                  }}
                >
                  <Email sx={{ fontSize: 12 }} />
                  {email}
                </Typography>
              )}

              {phone && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.5,
                  }}
                >
                  <Phone sx={{ fontSize: 12 }} />
                  {phone}
                </Typography>
              )}
            </Stack>
          )}
        </Box>
      </Stack>

      {safePerson.is_private === true && (
        <Chip
          label="Private"
          size="small"
          icon={
            <LockIcon
              sx={{
                fontSize: '10px !important',
              }}
            />
          }
          sx={{
            height: 20,
            fontSize: '0.6rem',
            fontWeight: 600,
            flexShrink: 0,
          }}
        />
      )}
    </Box>
  );
};

// ============================================================
// COMPONENT
// ============================================================

const ActionDetail = () => {
  const { id } = useParams();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const theme = useTheme();

  const isDarkMode =
    theme.palette.mode === 'dark';

  const isMobile = useMediaQuery(
    theme.breakpoints.down('md')
  );

  const {
    currentAction,
    loading,
    error: reduxError,
  } = useSelector(
    (state) => state.actions || {}
  );

  const statusOptions = useSelector(
    selectActionStatusOptions
  );

  const currentUser = useSelector(
    (state) => state.auth?.user
  );

  const implementers = useSelector(
    selectActionImplementers
  );

  const [history, setHistory] = useState([]);
  const [progress, setProgress] = useState(
    DEFAULT_PROGRESS
  );
  const [localError, setLocalError] = useState('');
  const [historyExpanded, setHistoryExpanded] =
    useState(false);
  const [showCompleteConfirm, setShowCompleteConfirm] =
    useState(false);
  const [statusChangeRemarks, setStatusChangeRemarks] =
    useState('');
  const [showDeleteTaskDialog, setShowDeleteTaskDialog] =
    useState(false);
  const [deletingTask, setDeletingTask] =
    useState(false);
  const [isActionInProgress, setIsActionInProgress] =
    useState(false);

  const historyCancelRef = useRef(null);
  const historyFetchedForId = useRef(null);
  const implementersFetchedForId = useRef(null);
  const mountedRef = useRef(false);

  // ==========================================================
  // NORMALIZED DATA
  // ==========================================================

  const displayImplementers = useMemo(() => {
    const embedded =
      Array.isArray(currentAction?.persons_implementing)
        ? currentAction.persons_implementing
        : [];

    if (embedded.length > 0) {
      return embedded;
    }

    return Array.isArray(implementers)
      ? implementers
      : [];
  }, [
    currentAction?.persons_implementing,
    implementers,
  ]);

  const safeStatusOptions = useMemo(
    () =>
      Array.isArray(statusOptions)
        ? statusOptions
        : [],
    [statusOptions]
  );

  // ==========================================================
  // NAVIGATION
  // ==========================================================

  const handleGoBack = useCallback(() => {
    if (window.history.length > 2) {
      window.history.back();
      return;
    }

    navigate('/meetings', {
      replace: true,
    });
  }, [navigate]);

  // ==========================================================
  // INVALID ID HANDLING
  // ==========================================================

  useEffect(() => {
    if (!id) {
      navigate('/meetings', {
        replace: true,
      });
      return;
    }

    if (!isValidUUID(id)) {
      navigate('/meetings', {
        replace: true,
      });
    }
  }, [id, navigate]);

  // ==========================================================
  // LOAD ACTION
  // ==========================================================

  useEffect(() => {
    mountedRef.current = true;

    if (!id || !isValidUUID(id)) {
      return () => {
        mountedRef.current = false;
      };
    }

    setLocalError('');
    setHistory([]);
    setProgress(DEFAULT_PROGRESS);

    historyFetchedForId.current = null;
    implementersFetchedForId.current = null;

    dispatch(fetchActionById(id));
    dispatch(fetchActionTrackerAttributes());

    return () => {
      mountedRef.current = false;

      if (historyCancelRef.current) {
        historyCancelRef.current.cancel(
          'Action detail unmounted'
        );
        historyCancelRef.current = null;
      }

      dispatch(clearCurrentAction());
      dispatch(clearError());
    };
  }, [id, dispatch]);

  // ==========================================================
  // LOAD IMPLEMENTERS
  // ==========================================================

  useEffect(() => {
    if (!currentAction?.id) {
      return;
    }

    if (currentAction.id !== id) {
      return;
    }

    const embeddedPersons = Array.isArray(
      currentAction.persons_implementing
    )
      ? currentAction.persons_implementing
      : [];

    if (embeddedPersons.length > 0) {
      return;
    }

    if (
      implementersFetchedForId.current ===
      currentAction.id
    ) {
      return;
    }

    implementersFetchedForId.current =
      currentAction.id;

    dispatch(
      fetchActionImplementers(
        currentAction.id
      )
    );
  }, [
    currentAction?.id,
    currentAction?.persons_implementing,
    id,
    dispatch,
  ]);

  // ==========================================================
  // FETCH HISTORY
  // ==========================================================

  const fetchHistory = useCallback(
    async (actionId) => {
      if (
        !actionId ||
        !isValidUUID(actionId)
      ) {
        return;
      }

      if (historyCancelRef.current) {
        historyCancelRef.current.cancel(
          'Replacing history request'
        );
        historyCancelRef.current = null;
      }

      const source =
        api.CancelToken?.source?.();

      historyCancelRef.current = source || null;

      try {
        const response = await api.get(
          `/action-tracker/actions/${actionId}/history`,
          source
            ? {
                cancelToken: source.token,
              }
            : undefined
        );

        if (!mountedRef.current) {
          return;
        }

        const responseData =
          Array.isArray(response?.data)
            ? response.data
            : [];

        const historyData =
          responseData.map((entry, index) => {
            const safeEntry =
              entry &&
              typeof entry === 'object'
                ? entry
                : {};

            return {
              ...safeEntry,
              _renderKey:
                safeEntry.id ||
                `${actionId}-history-${index}`,
              created_by_name:
                safeEntry.created_by_name ||
                safeEntry.created_by?.username ||
                safeEntry.created_by?.full_name ||
                'System',
            };
          });

        setHistory(historyData);
      } catch (error) {
        if (
          isRequestCancelled(error) ||
          !mountedRef.current
        ) {
          return;
        }

        setHistory([]);
      } finally {
        if (
          historyCancelRef.current === source
        ) {
          historyCancelRef.current = null;
        }
      }
    },
    []
  );

  useEffect(() => {
    if (
      !currentAction?.id ||
      currentAction.id !== id
    ) {
      return;
    }

    if (
      historyFetchedForId.current ===
      currentAction.id
    ) {
      return;
    }

    historyFetchedForId.current =
      currentAction.id;

    fetchHistory(currentAction.id);
  }, [
    currentAction?.id,
    id,
    fetchHistory,
  ]);

  // ==========================================================
  // PROGRESS
  // ==========================================================

  useEffect(() => {
    if (!currentAction) {
      return;
    }

    setProgress(
      clampProgress(
        currentAction.overall_progress_percentage
      )
    );
  }, [
    currentAction?.overall_progress_percentage,
  ]);

  // ==========================================================
  // REFRESH
  // ==========================================================

  const refreshAction = useCallback(() => {
    if (
      !id ||
      !isValidUUID(id) ||
      isActionInProgress
    ) {
      return;
    }

    setLocalError('');
    dispatch(fetchActionById(id));

    historyFetchedForId.current = null;
  }, [
    id,
    dispatch,
    isActionInProgress,
  ]);

   // ==========================================================
  // DERIVED STATE
  // ==========================================================

  const isCompleted = useMemo(
    () =>
      Boolean(
        currentAction?.completed_at ||
        clampProgress(
          currentAction?.overall_progress_percentage
        ) === 100
      ),
    [
      currentAction?.completed_at,
      currentAction?.overall_progress_percentage,
    ]
  );

  const currentStatusConfig = useMemo(() => {
    if (isCompleted) {
      return STATUS_CONFIG.completed;
    }

    if (currentAction?.is_overdue) {
      return STATUS_CONFIG.overdue;
    }

    const normalizedStatus = statusKey(
      currentAction?.overall_status_name ||
        currentAction?.status ||
        'pending'
    );

    return (
      STATUS_CONFIG[normalizedStatus] ||
      STATUS_CONFIG.pending
    );
  }, [
    isCompleted,
    currentAction?.is_overdue,
    currentAction?.overall_status_name,
    currentAction?.status,
  ]);

  const activePriority =
    PRIORITY[
      Number(currentAction?.priority)
    ] || PRIORITY[2];

  const canDeleteTask = useMemo(() => {
    if (
      !currentUser ||
      !currentAction
    ) {
      return false;
    }

    return Boolean(
      currentUser.is_admin ||
      (
        currentAction.created_by_id &&
        currentAction.created_by_id ===
          currentUser.id
      )
    );
  }, [
    currentUser,
    currentAction,
  ]);

  const getHistoryStatus = useCallback(
    (entry) => {
      const safeEntry =
        entry &&
        typeof entry === 'object'
          ? entry
          : {};

      const optionById =
        safeStatusOptions.find(
          (option) =>
            option?.id ===
            safeEntry.individual_status_id
        );

      const name =
        safeEntry.status_name ||
        optionById?.label ||
        optionById?.short_name ||
        optionById?.name ||
        null;

      const config =
        STATUS_CONFIG[
          statusKey(
            safeEntry.status_code ||
              optionById?.code ||
              name
          )
        ] || null;

      return {
        name,
        config,
      };
    },
    [safeStatusOptions]
  );


  // ==========================================================
  // MARK COMPLETE
  // ==========================================================

  const handleMarkAsCompleted = useCallback(async () => {
    if (
      !id ||
      !isValidUUID(id) ||
      isActionInProgress ||
      isCompleted
    ) {
      return;
    }

    const remarks = statusChangeRemarks.trim();

    if (!remarks) {
      setLocalError(
        'Please describe what you have done before completing the task.'
      );
      return;
    }

    if (remarks.length < 3) {
      setLocalError(
        'Please provide a meaningful description of what you have done.'
      );
      return;
    }

    const completedStatus = safeStatusOptions.find(
      (status) => {
        if (!status) {
          return false;
        }

        const key = optionKey(status);

        return (
          key === 'completed' ||
          key === 'action_status_completed'
        );
      }
    );

    if (!completedStatus?.id) {
      setLocalError(
        'Completed status could not be found. Please refresh and try again.'
      );
      return;
    }

    setIsActionInProgress(true);
    setLocalError('');

    try {
      const payload = {
        progress_percentage: 100,
        individual_status_id: completedStatus.id,
        remarks,
      };

      await dispatch(
        updateActionProgress({
          id,
          progressData: payload,
        })
      ).unwrap();

      if (!mountedRef.current) {
        return;
      }

      setProgress(100);
      setStatusChangeRemarks('');
      setShowCompleteConfirm(false);

      await dispatch(
        fetchActionById(id)
      );

      historyFetchedForId.current = null;

      await fetchHistory(id);
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }

      setLocalError(
        getErrorMessage(
          error,
          'Failed to mark the task as completed.'
        )
      );
    } finally {
      if (mountedRef.current) {
        setIsActionInProgress(false);
      }
    }
  }, [
    id,
    dispatch,
    fetchHistory,
    isActionInProgress,
    isCompleted,
    safeStatusOptions,
    statusChangeRemarks,
  ]);

  // =========================================================
  // PRINT
  // ==========================================================

  const handlePrintHistory = useCallback(() => {
    if (!history.length) {
      setLocalError('There is no progress history available to print.');
      return;
    }

    window.print();
  }, [history.length]);

  // ==========================================================
  // DELETE
  // ==========================================================

  const handleDeleteTask =
    useCallback(async () => {
      if (
        !id ||
        !isValidUUID(id) ||
        isActionInProgress ||
        deletingTask
      ) {
        return;
      }

      setIsActionInProgress(true);
      setDeletingTask(true);
      setLocalError('');

      try {
        await dispatch(
          deleteAction(id)
        ).unwrap();

        if (!mountedRef.current) {
          return;
        }

        setShowDeleteTaskDialog(false);

        if (window.history.length > 2) {
          window.history.back();
        } else {
          navigate('/meetings', {
            replace: true,
          });
        }
      } catch (error) {
        if (!mountedRef.current) {
          return;
        }

        setLocalError(
          getErrorMessage(
            error,
            'Failed to delete the task.'
          )
        );

        setShowDeleteTaskDialog(false);
      } finally {
        if (mountedRef.current) {
          setIsActionInProgress(false);
          setDeletingTask(false);
        }
      }
    }, [
      id,
      dispatch,
      navigate,
      isActionInProgress,
      deletingTask,
    ]);

 
  // ==========================================================
  // LOADING STATE
  // ==========================================================

  if (
    loading &&
    !currentAction
  ) {
    return (
      <Box
        sx={{
          width: '100%',
          minHeight: '80vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          px: 2,
        }}
      >
        <CircularProgress
          sx={{
            color:
              theme.palette.primary.main,
          }}
        />

        <Typography
          sx={{
            ml: 2,
            color:
              theme.palette.text.secondary,
          }}
        >
          Loading task details...
        </Typography>
      </Box>
    );
  }

  // ==========================================================
  // NOT FOUND
  // ==========================================================

  if (!currentAction) {
    return (
      <Box
        sx={{
          width: '100%',
          p: 4,
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <Paper
          sx={{
            p: 4,
            textAlign: 'center',
            borderRadius: 2,
            maxWidth: 500,
            width: '100%',
          }}
        >
          <ErrorIcon
            sx={{
              fontSize: 56,
              color: 'error.main',
              mb: 2,
            }}
          />

          <Typography
            variant="h6"
            fontWeight={700}
          >
            Task Not Found
          </Typography>

          <Typography
            variant="body2"
            color="text.secondary"
            sx={{
              mt: 1,
              mb: 3,
            }}
          >
            The task you're looking for
            doesn't exist or has been removed.
          </Typography>

          <Button
            variant="contained"
            startIcon={<ArrowBack />}
            onClick={handleGoBack}
          >
            Go Back
          </Button>
        </Paper>
      </Box>
    );
  }

  // ==========================================================
  // MAIN UI
  // ==========================================================

  return (
    <Box
      sx={{
        width: '100%',
        minHeight: '100vh',
        bgcolor: isDarkMode
          ? '#0F172A'
          : '#F3F4F6',
        p: {
          xs: 1.5,
          sm: 3,
        },
      }}
    >
      {/* ======================================================
          STICKY HEADER
          ====================================================== */}

      <Paper
        elevation={0}
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          p: {
            xs: 2,
            sm: 2.5,
          },
          borderRadius: 2,
          bgcolor: isDarkMode
            ? 'rgba(30, 41, 59, 0.95)'
            : '#FFFFFF',
          border: isDarkMode
            ? '1px solid rgba(255,255,255,0.08)'
            : '1px solid #E5E7EB',
          backdropFilter: 'blur(8px)',
          mb: 2,
        }}
      >
        <Stack spacing={1.5}>

          {/* Row 1 */}

          <Stack
            direction="row"
            alignItems="center"
            spacing={1.5}
            flexWrap="wrap"
            useFlexGap
          >
            <Tooltip title="Go back">
              <IconButton
                onClick={handleGoBack}
                size="small"
                aria-label="Go back"
                sx={{
                  color: isDarkMode
                    ? 'rgba(255,255,255,0.6)'
                    : '#6B7280',
                }}
              >
                <ArrowBack />
              </IconButton>
            </Tooltip>

            <Box
              sx={{
                flex: 1,
                minWidth: 0,
              }}
            >
              <Typography
                variant="h6"
                fontWeight={700}
                sx={{
                  color: isDarkMode
                    ? '#FFFFFF'
                    : '#111827',
                  fontSize: {
                    xs: '1rem',
                    sm: '1.15rem',
                  },
                  lineHeight: 1.25,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {currentAction.title ||
                  currentAction.description ||
                  'Action Tracker Form'}
              </Typography>
            </Box>

            <Stack
              direction="row"
              spacing={1}
              alignItems="center"
              sx={{
                flexShrink: 0,
              }}
            >
              <Chip
                icon={activePriority.icon}
                label={activePriority.label}
                color={activePriority.color}
                size="small"
                sx={{
                  height: 24,
                  fontSize: '0.7rem',
                }}
              />

              <Chip
                icon={
                  currentStatusConfig.icon
                }
                label={
                  currentStatusConfig.label
                }
                size="small"
                sx={{
                  bgcolor:
                    currentStatusConfig.bgColor,
                  border: `1px solid ${currentStatusConfig.borderColor}`,
                  color:
                    currentStatusConfig.color,
                  fontWeight: 600,
                  height: 24,
                  fontSize: '0.7rem',
                  '& .MuiChip-icon': {
                    color:
                      currentStatusConfig.color,
                  },
                }}
              />

              <Tooltip title="Refresh">
                <span>
                  <IconButton
                    size="small"
                    onClick={refreshAction}
                    disabled={
                      isActionInProgress
                    }
                    aria-label="Refresh action"
                    sx={{
                      color: isDarkMode
                        ? 'rgba(255,255,255,0.6)'
                        : '#6B7280',
                    }}
                  >
                    <Refresh fontSize="small" />
                  </IconButton>
                </span>
              </Tooltip>
            </Stack>
          </Stack>

          {/* Row 2 — Progress */}

          <Stack
            direction="row"
            alignItems="center"
            spacing={1.5}
          >
            <Typography
              variant="caption"
              fontWeight={600}
              sx={{
                color: isDarkMode
                  ? 'rgba(255,255,255,0.55)'
                  : '#6B7280',
                minWidth: 56,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                fontSize: '0.65rem',
              }}
            >
              Progress
            </Typography>

            <LinearProgress
              variant="determinate"
              value={progress}
              aria-label={`Action progress: ${progress}%`}
              sx={{
                flex: 1,
                height: 6,
                borderRadius: 3,
                bgcolor: isDarkMode
                  ? 'rgba(255,255,255,0.1)'
                  : '#E5E7EB',
                '& .MuiLinearProgress-bar': {
                  bgcolor: isCompleted
                    ? '#34D399'
                    : '#3B82F6',
                  borderRadius: 3,
                },
              }}
            />

            <Typography
              variant="caption"
              fontWeight={700}
              sx={{
                color: isDarkMode
                  ? '#FFFFFF'
                  : '#111827',
                minWidth: 36,
                textAlign: 'right',
              }}
            >
              {progress}%
            </Typography>
          </Stack>

          {/* Row 3 — Actions */}

          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            justifyContent="space-between"
            flexWrap="wrap"
            useFlexGap
            sx={{
              pt: 0.5,
              rowGap: 1,
            }}
          >
            {/* Delete */}

            {canDeleteTask &&
            !isCompleted ? (
              <Button
                variant="text"
                size="small"
                color="error"
                onClick={() =>
                  setShowDeleteTaskDialog(
                    true
                  )
                }
                disabled={
                  isActionInProgress
                }
                startIcon={
                  <Delete fontSize="small" />
                }
                sx={{
                  borderRadius: 1.5,
                  fontWeight: 500,
                  fontSize: '0.75rem',
                  textTransform: 'none',
                  letterSpacing: 0,
                  px: 1.5,
                  py: 0.5,
                }}
              >
                Delete Task
              </Button>
            ) : (
              <Box sx={{ minHeight: 32 }} />
            )}

            {/* Complete */}

            {!isCompleted && (
              <Button
                variant="contained"
                size="small"
                onClick={() =>
                  setShowCompleteConfirm(
                    true
                  )
                }
                disabled={
                  isActionInProgress
                }
                startIcon={
                  <CheckCircle fontSize="small" />
                }
                sx={{
                  borderRadius: 1.5,
                  fontWeight: 600,
                  fontSize: '0.75rem',
                  textTransform: 'none',
                  letterSpacing: 0,
                  px: 2,
                  py: 0.5,
                  bgcolor: '#10B981',
                  '&:hover': {
                    bgcolor: '#059669',
                  },
                }}
              >
                Complete
              </Button>
            )}
          </Stack>
        </Stack>
      </Paper>

      {/* ======================================================
          ERROR
          ====================================================== */}

      {(localError || reduxError) && (
        <Alert
          severity="error"
          sx={{
            mb: 2,
            borderRadius: 1.5,
          }}
          onClose={() => {
            setLocalError('');
            dispatch(clearError());
          }}
        >
          {localError ||
            getErrorMessage(
              reduxError,
              'An unexpected error occurred.'
            )}
        </Alert>
      )}

      {/* ======================================================
          COMPLETED NOTICE
          ====================================================== */}

      {isCompleted && (
        <Alert
          severity="success"
          icon={<TaskAlt />}
          sx={{
            mb: 2,
            borderRadius: 1.5,
          }}
        >
          Completed on{' '}
          {formatDate(
            currentAction.completed_at,
            'recently'
          )}
        </Alert>
      )}

      {/* ======================================================
          MAIN CONTENT
          ====================================================== */}

      <Paper
        elevation={0}
        sx={{
          borderRadius: 2,
          bgcolor: isDarkMode
            ? 'rgba(30, 41, 59, 0.4)'
            : '#FFFFFF',
          border: isDarkMode
            ? '1px solid rgba(255,255,255,0.08)'
            : '1px solid #E5E7EB',
          overflow: 'hidden',
        }}
      >
        <Box
          sx={{
            p: {
              xs: 2,
              sm: 3,
            },
          }}
        >
          <Grid
            container
            spacing={3}
          >
            {/* ==================================================
                LEFT COLUMN
                ================================================== */}

            <Grid
              size={{
                xs: 12,
                md: 6,
              }}
            >
              <Typography
                variant="subtitle2"
                fontWeight={600}
                sx={{
                  color: isDarkMode
                    ? 'rgba(255,255,255,0.6)'
                    : '#6B7280',
                  mb: 1.5,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  fontSize: '0.7rem',
                }}
              >
                Details
              </Typography>

              <Box>
                <DetailField
                  label="Category"
                  value={currentAction.title}
                  icon={<Category />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Key Action"
                  value={
                    currentAction.is_key_action
                      ? 'Yes'
                      : 'No'
                  }
                  icon={<Lightbulb />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Issue"
                  value={
                    currentAction.issue_challenge
                  }
                  icon={<ErrorIcon />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Type"
                  value={
                    currentAction.type_of_action
                  }
                  icon={<Info />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Action"
                  value={
                    currentAction.description
                  }
                  icon={<Assignment />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Priority"
                  value={
                    <PriorityStars
                      priority={
                        currentAction.priority
                      }
                    />
                  }
                  icon={<Flag />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Initiated"
                  value={formatDate(
                    currentAction.date_initiated
                  )}
                  icon={<Event />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Due Date"
                  value={formatDate(
                    currentAction.due_date
                  )}
                  icon={<AccessTime />}
                  isDarkMode={isDarkMode}
                />

                <DetailField
                  label="Tags"
                  value={
                    Array.isArray(
                      currentAction.tags
                    )
                      ? currentAction.tags
                          .filter(
                            (tag) =>
                              typeof tag ===
                              'string' &&
                              tag.trim()
                          )
                          .join(', ')
                      : ''
                  }
                  icon={<Label />}
                  isDarkMode={isDarkMode}
                />
              </Box>

              {/* =================================================
                  HISTORY
                  ================================================= */}

              <Box sx={{ mt: 3 }}>
                <Box
                  component="button"
                  type="button"
                  onClick={() =>
                    setHistoryExpanded(
                      (value) => !value
                    )
                  }
                  aria-expanded={
                    historyExpanded
                  }
                  aria-controls="action-history"
                  sx={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent:
                      'space-between',
                    cursor: 'pointer',
                    px: 1.5,
                    py: 1,
                    borderRadius: 1.5,
                    border: 'none',
                    textAlign: 'left',
                    color: 'inherit',
                    font: 'inherit',
                    bgcolor: isDarkMode
                      ? 'rgba(255,255,255,0.03)'
                      : '#F9FAFB',
                    border:
                      isDarkMode
                        ? '1px solid rgba(255,255,255,0.08)'
                        : '1px solid #E5E7EB',
                    transition:
                      'background-color 0.15s ease',
                    '&:hover': {
                      bgcolor:
                        isDarkMode
                          ? 'rgba(255,255,255,0.06)'
                          : '#F3F4F6',
                    },
                    '&:focus-visible': {
                      outline:
                        `2px solid ${theme.palette.primary.main}`,
                      outlineOffset: 2,
                    },
                  }}
                >
                  <Stack
                    direction="row"
                    alignItems="center"
                    spacing={1}
                  >
                    <History
                      sx={{
                        fontSize: 18,
                        color: isDarkMode
                          ? 'rgba(255,255,255,0.6)'
                          : '#6B7280',
                      }}
                    />

                    <Typography
                      variant="subtitle2"
                      fontWeight={600}
                      sx={{
                        color: isDarkMode
                          ? 'rgba(255,255,255,0.75)'
                          : '#374151',
                        textTransform:
                          'uppercase',
                        letterSpacing:
                          '0.05em',
                        fontSize: '0.7rem',
                      }}
                    >
                      History{' '}
                      {history.length >
                        0 &&
                        `(${history.length})`}
                    </Typography>
                  </Stack>

                  {historyExpanded ? (
                    <ExpandLess
                      fontSize="small"
                      aria-hidden="true"
                    />
                  ) : (
                    <ExpandMore
                      fontSize="small"
                      aria-hidden="true"
                    />
                  )}
                </Box>

                <Collapse
                  id="action-history"
                  in={historyExpanded}
                  timeout="auto"
                  unmountOnExit
                >
                  <Box sx={{ pt: 1.5 }}>
                    {history.length > 0 && (
                      <Box
                        sx={{
                          display: 'flex',
                          justifyContent: 'flex-end',
                          mb: 1.5,
                        }}
                      >
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<Print fontSize="small" />}
                          onClick={handlePrintHistory}
                          sx={{
                            textTransform: 'none',
                            borderRadius: 1.5,
                          }}
                        >
                          Print History
                        </Button>
                      </Box>
                    )}

                    {history.length === 0 ? (
                      <Box
                        sx={{
                          p: 3,
                          textAlign: 'center',
                          border:
                            `2px dashed ${
                              isDarkMode
                                ? 'rgba(255,255,255,0.1)'
                                : '#E5E7EB'
                            }`,
                          borderRadius: 2,
                        }}
                      >
                        <History
                          sx={{
                            fontSize: 32,
                            color: isDarkMode
                              ? 'rgba(255,255,255,0.2)'
                              : '#D1D5DB',
                            mb: 1,
                          }}
                        />

                        <Typography
                          variant="body2"
                          color="text.secondary"
                        >
                          No update logs
                          recorded yet.
                        </Typography>
                      </Box>
                    ) : (
                      <List disablePadding>
                        {history.map(
                          (
                            entry,
                            index
                          ) => {
                            const {
                              name:
                                statusName,
                              config:
                                historyStatusConfig,
                            } =
                              getHistoryStatus(
                                entry
                              );

                            const safeConfig =
                              historyStatusConfig ||
                              STATUS_CONFIG.pending;

                            const progressValue =
                              clampProgress(
                                entry?.progress_percentage
                              );

                            return (
                              <React.Fragment
                                key={
                                  entry?._renderKey ||
                                  entry?.id ||
                                  `${id}-history-${index}`
                                }
                              >
                                <ListItem
                                  alignItems="flex-start"
                                  sx={{
                                    px: 0,
                                    py: 1.5,
                                  }}
                                >
                                  <ListItemText
                                    primary={
                                      <Stack
                                        direction="row"
                                        spacing={1}
                                        alignItems="center"
                                        flexWrap="wrap"
                                        useFlexGap
                                      >
                                        {statusName && (
                                          <Chip
                                            label={
                                              statusName
                                            }
                                            size="small"
                                            icon={
                                              safeConfig.icon
                                            }
                                            sx={{
                                              height: 22,
                                              fontSize:
                                                '0.7rem',
                                              bgcolor:
                                                safeConfig.bgColor,
                                              border:
                                                `1px solid ${safeConfig.borderColor}`,
                                              color:
                                                safeConfig.color,
                                              fontWeight:
                                                600,
                                              '& .MuiChip-icon':
                                                {
                                                  color:
                                                    safeConfig.color,
                                                },
                                            }}
                                          />
                                        )}

                                        <Typography
                                          variant="caption"
                                          fontWeight={
                                            600
                                          }
                                          color="text.secondary"
                                        >
                                          {
                                            progressValue
                                          }
                                          % completed
                                        </Typography>
                                      </Stack>
                                    }
                                    secondary={
                                      <Box
                                        sx={{
                                          mt: 0.75,
                                        }}
                                      >
                                        {entry?.remarks && (
                                          <Typography
                                            variant="body2"
                                            sx={{
                                              color:
                                                isDarkMode
                                                  ? 'rgba(255,255,255,0.85)'
                                                  : 'text.primary',
                                              mb: 0.5,
                                              fontSize:
                                                '0.85rem',
                                              overflowWrap:
                                                'anywhere',
                                            }}
                                          >
                                            {
                                              entry.remarks
                                            }
                                          </Typography>
                                        )}

                                        <Stack
                                          direction="row"
                                          spacing={1.5}
                                          alignItems="center"
                                          flexWrap="wrap"
                                        >
                                          <Typography
                                            variant="caption"
                                            color="text.secondary"
                                          >
                                            By{' '}
                                            {entry?.created_by_name ||
                                              'System'}
                                          </Typography>

                                          <span
                                            aria-hidden="true"
                                          >
                                            •
                                          </span>

                                          <Typography
                                            variant="caption"
                                            color="text.secondary"
                                          >
                                            {formatDateTime(
                                              entry?.created_at
                                            )}
                                          </Typography>
                                        </Stack>
                                      </Box>
                                    }
                                  />
                                </ListItem>

                                {index <
                                  history.length -
                                    1 && (
                                  <Divider
                                    component="li"
                                    sx={{
                                      opacity: 0.5,
                                    }}
                                  />
                                )}
                              </React.Fragment>
                            );
                          }
                        )}
                      </List>
                    )}
                  </Box>
                </Collapse>
              </Box>
              
            </Grid>

            {/* ==================================================
                RIGHT COLUMN — IMPLEMENTERS
                ================================================== */}

            <Grid
              size={{
                xs: 12,
                md: 6,
              }}
            >
              <Typography
                variant="subtitle2"
                fontWeight={600}
                sx={{
                  color: isDarkMode
                    ? 'rgba(255,255,255,0.6)'
                    : '#6B7280',
                  mb: 1.5,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  fontSize: '0.7rem',
                }}
              >
                Implementers{' '}
                {displayImplementers.length >
                  0 &&
                  `(${displayImplementers.length})`}
              </Typography>

              {displayImplementers.length ===
              0 ? (
                <Box
                  sx={{
                    p: 3,
                    textAlign: 'center',
                    border:
                      `2px dashed ${
                        isDarkMode
                          ? 'rgba(255,255,255,0.1)'
                          : '#E5E7EB'
                      }`,
                    borderRadius: 2,
                  }}
                >
                  <People
                    sx={{
                      fontSize: 40,
                      color: isDarkMode
                        ? 'rgba(255,255,255,0.2)'
                        : '#D1D5DB',
                      mb: 1,
                    }}
                  />

                  <Typography
                    variant="body2"
                    color="text.secondary"
                  >
                    No implementers assigned
                  </Typography>
                </Box>
              ) : (
                <Stack spacing={1.5}>
                  {displayImplementers.map(
                    (person, index) => (
                      <ImplementerCard
                        key={
                          person?.id ||
                          person?.user_id ||
                          person?.email ||
                          `${person?.name || 'implementer'}-${index}`
                        }
                        person={person}
                        isDarkMode={
                          isDarkMode
                        }
                      />
                    )
                  )}
                </Stack>
              )}
            </Grid>
          </Grid>
        </Box>
      </Paper>

      <Box
        className="action-history-print-report"
        sx={{
          display: 'none',
        }}
      >
        <div className="action-history-print-header">
          <h1>ELECTORAL COMMISSION</h1>
          <h2>ACTION TRACKER</h2>
          <h3>ACTION PROGRESS HISTORY</h3>
        </div>

        <div className="action-history-print-summary">
          <div>
            <strong>Action:</strong>
            <span>{currentAction?.title || '—'}</span>
          </div>

          <div>
            <strong>Description:</strong>
            <span>{currentAction?.description || '—'}</span>
          </div>

          <div>
            <strong>Current Status:</strong>
            <span>{currentStatusConfig?.label || '—'}</span>
          </div>

          <div>
            <strong>Current Progress:</strong>
            <span>{clampProgress(progress)}%</span>
          </div>

          <div>
            <strong>Priority:</strong>
            <span>{activePriority?.label || '—'}</span>
          </div>

          <div>
            <strong>Due Date:</strong>
            <span>
              {currentAction?.due_date
                ? formatDate(currentAction.due_date)
                : '—'}
            </span>
          </div>
        </div>

        <div className="action-history-print-section">
          <h4>Progress History</h4>

          {history.length === 0 ? (
            <p>No progress history recorded.</p>
          ) : (
            history.map((entry, index) => {
              const historyStatus = getHistoryStatus(entry);
              const historyProgress = clampProgress(
                entry?.progress_percentage
              );

              return (
                <div
                  key={entry._renderKey || entry.id || index}
                  className="action-history-print-entry"
                >
                  <div className="action-history-print-entry-header">
                    <span>
                      <strong>#{index + 1}</strong>
                    </span>

                    <span>
                      {formatDateTime(entry.created_at)}
                    </span>
                  </div>

                  <div className="action-history-print-entry-status">
                    <strong>Status:</strong>{' '}
                    {historyStatus?.name || '—'}
                    {'  |  '}
                    <strong>Progress:</strong>{' '}
                    {historyProgress}%
                  </div>

                  <div className="action-history-print-entry-remarks">
                    <strong>Remarks:</strong>
                    <p>
                      {entry.remarks || '—'}
                    </p>
                  </div>

                  <div className="action-history-print-entry-user">
                    <strong>Updated by:</strong>{' '}
                    {entry.created_by_name || 'System'}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="action-history-print-footer">
          Generated: {formatDateTime(new Date())}
        </div>
      </Box>

      <style>
        {`
          @media print {
            @page {
              size: A4;
              margin: 12mm;
            }

            body * {
              visibility: hidden !important;
            }

            .action-history-print-report,
            .action-history-print-report * {
              visibility: visible !important;
            }

            .action-history-print-report {
              display: block !important;
              position: fixed !important;
              left: 0 !important;
              top: 0 !important;
              width: 100% !important;
              min-height: 100vh !important;
              padding: 0 !important;
              margin: 0 !important;
              background: #fff !important;
              color: #000 !important;
              font-family: Arial, Helvetica, sans-serif !important;
            }

            .action-history-print-header {
              text-align: center;
              border-bottom: 2px solid #000;
              padding-bottom: 12px;
              margin-bottom: 20px;
            }

            .action-history-print-header h1 {
              font-size: 18px;
              margin: 0 0 4px;
            }

            .action-history-print-header h2 {
              font-size: 15px;
              margin: 0 0 8px;
            }

            .action-history-print-header h3 {
              font-size: 14px;
              margin: 0;
            }

            .action-history-print-summary {
              border: 1px solid #999;
              padding: 12px;
              margin-bottom: 20px;
            }

            .action-history-print-summary > div {
              display: flex;
              gap: 8px;
              margin-bottom: 7px;
              font-size: 11px;
            }

            .action-history-print-summary > div:last-child {
              margin-bottom: 0;
            }

            .action-history-print-summary strong {
              min-width: 110px;
            }

            .action-history-print-section h4 {
              font-size: 14px;
              margin: 0 0 12px;
              border-bottom: 1px solid #999;
              padding-bottom: 6px;
            }

            .action-history-print-entry {
              border: 1px solid #aaa;
              padding: 10px;
              margin-bottom: 12px;
              page-break-inside: avoid;
              break-inside: avoid;
            }

            .action-history-print-entry-header {
              display: flex;
              justify-content: space-between;
              font-size: 10px;
              margin-bottom: 7px;
            }

            .action-history-print-entry-status {
              font-size: 11px;
              margin-bottom: 8px;
            }

            .action-history-print-entry-remarks {
              font-size: 11px;
              margin-bottom: 8px;
            }

            .action-history-print-entry-remarks p {
              margin: 5px 0 0;
              line-height: 1.5;
              white-space: pre-wrap;
            }

            .action-history-print-entry-user {
              font-size: 10px;
            }

            .action-history-print-footer {
              margin-top: 20px;
              padding-top: 8px;
              border-top: 1px solid #999;
              font-size: 9px;
              text-align: right;
            }
          }
        `}
      </style>

      {/* ======================================================
          COMPLETE CONFIRMATION
          ====================================================== */}

      <Dialog
        open={showCompleteConfirm}
        onClose={() => {
          if (isActionInProgress) {
            return;
          }

          setShowCompleteConfirm(false);
          setStatusChangeRemarks('');
        }}
        aria-labelledby="complete-task-title"
        PaperProps={{
          sx: {
            borderRadius: 2,
            p: 0,
            maxWidth: 360,
            width: 'calc(100% - 32px)',
          },
        }}
      >
        <DialogTitle
          id="complete-task-title"
          fontWeight={700}
          sx={{
            px: 3,
            pt: 2.5,
            pb: 1,
          }}
        >
          Complete Task?
        </DialogTitle>

        <DialogContent
          sx={{
            px: 3,
            py: 1,
          }}
        >
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mb: 2 }}
          >
            Please describe what you have done before
            marking this task as completed.
          </Typography>

          <TextField
            fullWidth
            multiline
            minRows={4}
            maxRows={8}
            label="Completion remarks"
            placeholder="Describe the work completed, outcome achieved, or action taken..."
            value={statusChangeRemarks}
            onChange={(event) => {
              setStatusChangeRemarks(
                event.target.value
              );

              if (localError) {
                setLocalError('');
              }
            }}
            required
            error={
              Boolean(localError) &&
              !statusChangeRemarks.trim()
            }
            helperText={
              'Required. Describe what you have done.'
            }
            disabled={isActionInProgress}
            inputProps={{
              maxLength: 2000,
            }}
          />

        </DialogContent>

        <DialogActions
          sx={{
            px: 3,
            pb: 2.5,
            pt: 1.5,
          }}
        >
          <Button
            onClick={() => {
            if (isActionInProgress) {
              return;
            }

            setShowCompleteConfirm(false);
            setStatusChangeRemarks('');
            setLocalError('');
          }}
            disabled={isActionInProgress}
            size="small"
          >
            Cancel
          </Button>

          <Button
            color="success"
            variant="contained"
            onClick={
              handleMarkAsCompleted
            }
            disabled={
              isActionInProgress ||
              !statusChangeRemarks.trim()
            }
            size="small"
          >
            {isActionInProgress
              ? 'Completing...'
              : 'Confirm'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ======================================================
          DELETE CONFIRMATION
          ====================================================== */}

      <Dialog
        open={showDeleteTaskDialog}
        onClose={() => {
          if (!deletingTask) {
            setShowDeleteTaskDialog(
              false
            );
          }
        }}
        aria-labelledby="delete-task-title"
        PaperProps={{
          sx: {
            borderRadius: 2,
            p: 0,
            maxWidth: 360,
            width: 'calc(100% - 32px)',
          },
        }}
      >
        <DialogTitle
          id="delete-task-title"
          fontWeight={700}
          color="error"
          sx={{
            px: 3,
            pt: 2.5,
            pb: 1,
          }}
        >
          Delete Task
        </DialogTitle>

        <DialogContent
          sx={{
            px: 3,
            py: 1,
          }}
        >
          <Typography
            variant="body2"
            color="text.secondary"
          >
            Are you sure you want to delete
            this action item permanently?
          </Typography>
        </DialogContent>

        <DialogActions
          sx={{
            px: 3,
            pb: 2.5,
            pt: 1.5,
          }}
        >
          <Button
            onClick={() =>
              setShowDeleteTaskDialog(
                false
              )
            }
            disabled={deletingTask}
            size="small"
          >
            Cancel
          </Button>

          <Button
            color="error"
            variant="contained"
            onClick={handleDeleteTask}
            disabled={deletingTask}
            size="small"
          >
            {deletingTask
              ? 'Deleting...'
              : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default ActionDetail;
