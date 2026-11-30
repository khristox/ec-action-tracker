// src/components/actiontracker/meetings/components/AddActionDialog.jsx

import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback
} from 'react';

import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Button,
  LinearProgress,
  Alert,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  useMediaQuery,
  useTheme,
  IconButton,
  Typography,
  Stack,
  Box,
  Divider,
  Autocomplete,
  alpha,
  Tooltip,
  Slide,
} from '@mui/material';

import Close from '@mui/icons-material/Close';
import DescriptionIcon from '@mui/icons-material/Description';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import FlagIcon from '@mui/icons-material/Flag';
import TaskIcon from '@mui/icons-material/AssignmentTurnedIn';
import PersonIcon from '@mui/icons-material/Person';
import LinkIcon from '@mui/icons-material/Link';
import ChatBubbleOutlineIcon from '@mui/icons-material/Comment';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';

import {
  LocalizationProvider,
  DatePicker
} from '@mui/x-date-pickers';

import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { format } from 'date-fns';

import PersonsImplementingEditor from './PersonsImplementingEditor';
import {
  parsePersonsFromAction,
  buildPersonsPayload
} from './personsImplementing';

// ============================================================
// VALIDATION / MASKING HELPERS
// ============================================================

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isValidPhone = (phone) => {
  if (typeof phone !== 'string' || !phone.trim()) {
    return false;
  }

  return phone.replace(/\D/g, '').length >= 7;
};

const maskPhoneOnly = (text) => {
  if (!text) return '';

  return text.replace(
    /(\+?\d{1,3}[-.\s]?)?(\d{2,3})[-.\s]?\d{3}[-.\s]?(\d{4})/g,
    (match, p1, p2, p3) => {
      const prefix = p1 || '';
      return `${prefix}${p2 || '***'}-***-${p3}`;
    }
  );
};

/**
 * Mask only the local part of an email and preserve the
 * complete domain.
 *
 * Example:
 * john.doe@ec.or.ug
 * -> jo******e@ec.or.ug
 */
const maskEmail = (email) => {
  if (!email) return '';

  const atIndex = email.lastIndexOf('@');

  if (atIndex <= 0) {
    return email;
  }

  const localPart = email.substring(0, atIndex);
  const domain = email.substring(atIndex + 1);

  let maskedLocal;

  if (localPart.length <= 3) {
    maskedLocal =
      localPart.charAt(0) +
      '*'.repeat(Math.max(localPart.length - 1, 0));
  } else {
    maskedLocal =
      localPart.substring(0, 2) +
      '*'.repeat(Math.max(localPart.length - 3, 0)) +
      localPart.charAt(localPart.length - 1);
  }

  return `${maskedLocal}@${domain}`;
};

const maskContactInfo = (text) => {
  if (!text) return '';

  let masked = maskPhoneOnly(text);

  const emailRegex =
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  masked = masked.replace(emailRegex, (match) => maskEmail(match));

  return masked;
};

// ============================================================
// GENERAL HELPERS
// ============================================================

const stripHtmlTags = (html) => {
  if (!html) return '';

  const tempDiv = document.createElement('div');
  tempDiv.innerHTML = html;

  return tempDiv.textContent || tempDiv.innerText || '';
};

const getPlainTextPreview = (html, maxLength = 100) => {
  const plainText = stripHtmlTags(html);

  if (plainText.length <= maxLength) {
    return plainText;
  }

  return `${plainText.substring(0, maxLength)}...`;
};

const safeFormatDate = (
  dateVal,
  pattern = 'MMM d, yyyy',
  fallback = 'Unknown date'
) => {
  if (!dateVal) return fallback;

  const d = new Date(dateVal);

  if (isNaN(d.getTime())) {
    return fallback;
  }

  try {
    return format(d, pattern);
  } catch {
    return fallback;
  }
};

// ============================================================
// RANDOM PLACEHOLDERS
// ============================================================

const getRandomTitlePlaceholder = () => {
  const titles = [
    'Quarterly Budget Review',
    'Security Protocol Update',
    'Client Onboarding Process',
    'Inventory Reconciliation',
    'Staff Training Program',
    'Marketing Campaign Launch',
    'Compliance Audit Report',
    'IT Infrastructure Upgrade',
    'Vendor Contract Renewal',
    'Performance Review Cycle',
    'Project Milestone Delivery',
    'Risk Assessment Framework',
    'Product Roadmap Planning',
    'Customer Feedback Analysis',
    'Operational Efficiency Review',
    'Strategic Partnership Discussion',
    'Quality Assurance Process',
    'Data Migration Project',
    'Team Restructuring Plan',
    'Annual Financial Reporting'
  ];

  return titles[Math.floor(Math.random() * titles.length)];
};

const getRandomIssuePlaceholder = () => {
  const issues = [
    'Budget allocation needs review',
    'Security vulnerabilities detected',
    'Client satisfaction declining',
    'Inventory discrepancies found',
    'Team skill gaps identified',
    'ROI below target',
    'Compliance violations reported',
    'System performance issues',
    'Contract terms need renegotiation',
    'Employee retention concerns',
    'Project timeline at risk',
    'Risk exposure increasing',
    'Product-market fit question',
    'Customer churn rate rising',
    'Operational bottlenecks identified',
    'Partner alignment issues',
    'Quality standards slipping',
    'Data integrity concerns',
    'Team morale needs improvement',
    'Financial forecast accuracy'
  ];

  return issues[Math.floor(Math.random() * issues.length)];
};

const getRandomDescriptionPlaceholder = () => {
  const descriptions = [
    'Develop and implement a comprehensive strategy to address the identified challenges',
    'Create actionable deliverables with clear milestones and success criteria',
    'Establish a cross-functional team to drive this initiative forward',
    'Define and document standard operating procedures for this process',
    'Design and execute a phased implementation plan with stakeholder buy-in',
    'Conduct thorough analysis and provide recommendations for improvement',
    'Build and deploy a scalable solution that meets business requirements',
    'Develop training materials and conduct workshops for team members',
    'Create monitoring and reporting mechanisms to track progress',
    'Establish governance framework and accountability structures',
    'Design and implement quality assurance checkpoints throughout the process',
    'Develop communication plan to ensure stakeholder alignment',
    'Create risk mitigation strategies and contingency plans',
    'Build performance metrics dashboard for real-time tracking',
    'Establish feedback loops for continuous improvement',
    'Design and execute user acceptance testing protocols',
    'Create knowledge transfer documentation and handover plans',
    'Develop change management strategy for smooth adoption',
    'Build partnership framework and collaboration guidelines',
    'Establish escalation procedures and decision-making protocols'
  ];

  return descriptions[Math.floor(Math.random() * descriptions.length)];
};

// ============================================================
// CONSTANTS
// ============================================================

const TYPE_OF_ACTION_OPTIONS = [
  'Operational',
  'Strategic',
  'Commission',
  'Management',
  'Administrative',
  'Financial',
  'Technical',
  'Compliance',
  'Other'
];

const PRIORITY_OPTIONS = [
  {
    value: 1,
    label: 'High - Urgent',
    emoji: '🔴'
  },
  {
    value: 2,
    label: 'Medium - Normal',
    emoji: '🟠'
  },
  {
    value: 3,
    label: 'Low - Flexible',
    emoji: '🟢'
  },
  {
    value: 4,
    label: 'Very Low - Info Only',
    emoji: '⚪'
  }
];

const EMPTY_ARRAY = [];

// ============================================================
// LAYOUT COMPONENTS
// ============================================================

const FlexRow = ({
  children,
  gap = 2,
  wrap = true,
  ismobile = 'false',
  sx = {}
}) => {
  const mobileBool = ismobile === 'true';

  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: mobileBool ? 'column' : 'row',
        gap: mobileBool ? 2 : gap,
        width: '100%',
        flexWrap: wrap ? 'wrap' : 'nowrap',
        mb: 2.5,
        ...sx
      }}
    >
      {children}
    </Box>
  );
};

const FlexItem = ({
  children,
  flex = 1,
  minWidth = '0',
  ismobile = 'false',
  sx = {}
}) => {
  const mobileBool = ismobile === 'true';

  return (
    <Box
      sx={{
        flex,
        minWidth,
        width: mobileBool ? '100%' : 'auto',
        ...sx
      }}
    >
      {children}
    </Box>
  );
};

// ============================================================
// SECTION HEADER
// ============================================================

const SectionHeader = ({
  icon,
  title,
  subtitle,
  colors,
  required = false
}) => (
  <Box
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.25,
      mb: 1.5,
      pb: 1,
      borderBottom: `1px solid ${colors.border}`
    }}
  >
    <Box
      sx={{
        width: 32,
        height: 32,
        borderRadius: 1.5,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        bgcolor: alpha(colors.accent, 0.1),
        color: colors.accent
      }}
    >
      {icon}
    </Box>

    <Box sx={{ minWidth: 0 }}>
      <Typography
        variant="subtitle1"
        sx={{
          fontWeight: 800,
          lineHeight: 1.2,
          color: colors.textPrimary
        }}
      >
        {title}
        {required && (
          <Typography
            component="span"
            sx={{
              color: '#DC2626',
              ml: 0.5,
              fontWeight: 800
            }}
          >
            *
          </Typography>
        )}
      </Typography>

      {subtitle && (
        <Typography
          variant="caption"
          sx={{
            display: 'block',
            mt: 0.25,
            color: colors.textSecondary,
            lineHeight: 1.35
          }}
        >
          {subtitle}
        </Typography>
      )}
    </Box>
  </Box>
);

// ============================================================
// MAIN COMPONENT
// ============================================================

const AddActionDialog = ({
  open,
  onClose,
  onSave,
  editingAction,
  meetingId,
  meetingName = null,
  minutes = EMPTY_ARRAY,
  meetingsList = EMPTY_ARRAY,
  tagSuggestions = EMPTY_ARRAY,
  selectedMinuteId = null,
  loading,
  error,
  busy = false,
  onMinutesCreated
}) => {
  const theme = useTheme();

  const isMobile = useMediaQuery(theme.breakpoints.down('sm'));
  const isTablet = useMediaQuery(theme.breakpoints.down('md'));
  const isDarkMode = theme.palette.mode === 'dark';

  const colors = useMemo(
    () => ({
      bg: isDarkMode ? '#0B0B0D' : '#F8FAFC',
      surface: isDarkMode ? '#161618' : '#FFFFFF',
      surfaceAlt: isDarkMode ? '#1D1D20' : '#F9FAFB',
      border: isDarkMode
        ? 'rgba(255,255,255,0.10)'
        : '#D1D5DB',
      borderStrong: isDarkMode
        ? 'rgba(255,255,255,0.16)'
        : '#CBD5E1',
      textPrimary: isDarkMode ? '#FFFFFF' : '#111827',
      textSecondary: isDarkMode ? '#A1A1AA' : '#4B5563',
      accent: isDarkMode ? '#A78BFA' : '#6D28D9',
      inputBg: isDarkMode ? '#1D1D20' : '#FFFFFF'
    }),
    [isDarkMode]
  );

  // ==========================================================
  // PLACEHOLDERS
  // ==========================================================

  const [placeholders, setPlaceholders] = useState({
    title: getRandomTitlePlaceholder(),
    issue: getRandomIssuePlaceholder(),
    description: getRandomDescriptionPlaceholder()
  });

  useEffect(() => {
    if (open) {
      setPlaceholders({
        title: getRandomTitlePlaceholder(),
        issue: getRandomIssuePlaceholder(),
        description: getRandomDescriptionPlaceholder()
      });
    }
  }, [open]);

  // ==========================================================
  // FORM STATE
  // ==========================================================

  const [formData, setFormData] = useState({
    title: '',
    issue_challenge: '',
    description: '',
    type_of_action: '',
    persons_implementing: [],
    date_initiated: new Date(),
    due_date: null,
    priority: 2,
    minute_id: null
  });

  const [localError, setLocalError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const hasMinutes = minutes.length > 0;

  const prevOpenRef = useRef(false);
  const prevEditingIdRef = useRef(undefined);

  // ==========================================================
  // MASKING
  // ==========================================================

  const maskPersonsData = useCallback((persons) => {
    if (!Array.isArray(persons)) {
      return persons;
    }

    return persons.map((person) => {
      const originalEmail =
        person._originalEmail &&
        person.email === maskEmail(person._originalEmail)
          ? person._originalEmail
          : person.email;

      const originalPhone =
        person._originalPhone &&
        person.phone === maskPhoneOnly(person._originalPhone)
          ? person._originalPhone
          : person.phone;

      return {
        ...person,
        email: originalEmail
          ? maskEmail(originalEmail)
          : originalEmail,
        phone: originalPhone
          ? maskPhoneOnly(originalPhone)
          : originalPhone,
        contact_info: person.contact_info
          ? maskContactInfo(person.contact_info)
          : person.contact_info,
        _originalEmail: originalEmail,
        _originalPhone: originalPhone
      };
    });
  }, []);

  // ==========================================================
  // RESET FORM
  // ==========================================================

  useEffect(() => {
    const editingId = editingAction?.id ?? null;

    const justOpened =
      open && !prevOpenRef.current;

    const editingTargetChanged =
      open && editingId !== prevEditingIdRef.current;

    if (justOpened || editingTargetChanged) {
      if (editingAction) {
        const parsedPersons =
          parsePersonsFromAction(editingAction);

        const maskedPersons =
          maskPersonsData(parsedPersons);

        setFormData({
          title: editingAction.title || '',
          issue_challenge:
            editingAction.issue_challenge || '',
          description:
            editingAction.description || '',
          type_of_action:
            editingAction.type_of_action || '',
          persons_implementing:
            maskedPersons,
          date_initiated:
            editingAction.date_initiated
              ? new Date(editingAction.date_initiated)
              : new Date(),
          due_date:
            editingAction.due_date
              ? new Date(editingAction.due_date)
              : null,
          priority:
            editingAction.priority || 2,
          assign_to_meeting:
            editingAction.assign_to_meeting_id
              ? (
                  meetingsList.find(
                    (m) =>
                      m.id ===
                      editingAction.assign_to_meeting_id
                  ) || null
                )
              : null,
          minute_id:
            editingAction.minute_id || null
        });
      } else {
        setFormData({
          title: '',
          issue_challenge: '',
          description: '',
          type_of_action: '',
          persons_implementing: [],
          date_initiated: new Date(),
          due_date: null,
          priority: 2,
          assign_to_meeting: null,
          minute_id: hasMinutes
            ? selectedMinuteId || null
            : null
        });

        setPlaceholders({
          title: getRandomTitlePlaceholder(),
          issue: getRandomIssuePlaceholder(),
          description: getRandomDescriptionPlaceholder()
        });
      }

      setIsSubmitting(false);
      setLocalError(null);
    }

    prevOpenRef.current = open;
    prevEditingIdRef.current = editingId;
  }, [
    editingAction,
    open,
    selectedMinuteId,
    hasMinutes,
    meetingsList,
    maskPersonsData
  ]);

  // ==========================================================
  // HANDLERS
  // ==========================================================

  const handlePersonsChange = useCallback(
    (persons) => {
      const maskedPersons =
        maskPersonsData(persons);

      setFormData((prev) => ({
        ...prev,
        persons_implementing: maskedPersons
      }));
    },
    [maskPersonsData]
  );

  const handleSave = async () => {
    const errors = [];

    if (!formData.title.trim()) {
      errors.push('Title / Category is required');
    }

    if (!formData.type_of_action?.trim()) {
      errors.push('Type is required');
    }

    if (!formData.persons_implementing?.length) {
      errors.push(
        'At least one person implementing the action is required'
      );
    }

    if (!formData.description.trim()) {
      errors.push('Action description is required');
    }

    if (!formData.issue_challenge?.trim()) {
      errors.push('Issue / Challenge is required');
    }

    if (!formData.date_initiated) {
      errors.push('Date initiated is required');
    }

    if (!formData.due_date) {
      errors.push('Due date is required');
    }

    if (!meetingId) {
      errors.push('Meeting is required');
    }

    // ========================================================
    // VALIDATE IMPLEMENTERS
    // ========================================================

    const invalidImplementers =
      formData.persons_implementing.filter((person) => {
        const name =
          typeof person?.name === 'string'
            ? person.name.trim()
            : '';

        const rawEmail =
          typeof person?._originalEmail === 'string'
            ? person._originalEmail.trim()
            : typeof person?.email === 'string'
              ? person.email.trim()
              : '';

        const rawPhone =
          typeof person?._originalPhone === 'string'
            ? person._originalPhone.trim()
            : typeof person?.phone === 'string'
              ? person.phone.trim()
              : '';

        const hasValidName = !!name;
        const hasValidEmail =
          EMAIL_REGEX.test(rawEmail);
        const hasValidPhone =
          isValidPhone(rawPhone);

        return (
          !hasValidName ||
          !hasValidEmail ||
          !hasValidPhone
        );
      });

    if (invalidImplementers.length > 0) {
      const invalidDetails =
        invalidImplementers.map((person) => {
          const name =
            person?.name?.trim() ||
            'Unnamed implementer';

          const rawEmail =
            person?._originalEmail ||
            person?.email ||
            '';

          const rawPhone =
            person?._originalPhone ||
            person?.phone ||
            '';

          const problems = [];

          if (!person?.name?.trim()) {
            problems.push('name');
          }

          if (
            !EMAIL_REGEX.test(
              String(rawEmail).trim()
            )
          ) {
            problems.push('valid email');
          }

          if (
            !isValidPhone(
              String(rawPhone).trim()
            )
          ) {
            problems.push('valid phone number');
          }

          return `${name} (${problems.join(', ')})`;
        });

      errors.push(
        'Every implementer must have a name, valid email and valid phone number. ' +
        `Please correct: ${invalidDetails.join('; ')}.`
      );
    }

    if (errors.length > 0) {
      setLocalError(errors[0]);
      return;
    }

    setLocalError(null);
    setIsSubmitting(true);

    const personsPayload =
      buildPersonsPayload(
        formData.persons_implementing.map(
          (person) => ({
            ...person,
            email:
              person._originalEmail ||
              person.email,
            phone:
              person._originalPhone ||
              person.phone
          })
        )
      );

    const payload = {
      title: formData.title.trim() || null,
      issue_challenge:
        formData.issue_challenge.trim() || null,
      description:
        formData.description.trim(),
      type_of_action:
        formData.type_of_action || null,
      date_initiated:
        formData.date_initiated
          ? formData.date_initiated.toISOString()
          : null,
      due_date:
        formData.due_date
          ? formData.due_date.toISOString()
          : null,
      priority: formData.priority,
      minute_id:
        formData.minute_id || null,
      meeting_id: meetingId,
      ...personsPayload
    };

    try {
      const result =
        await onSave(payload);

      if (
        result &&
        result.minute_id &&
        !formData.minute_id &&
        !editingAction
      ) {
        if (onMinutesCreated) {
          await onMinutesCreated(
            result.minute_id
          );
        }
      }

      onClose();
    } catch (err) {
      setLocalError(
        err?.message ||
          'Failed to create action'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // ==========================================================
  // DERIVED STATE
  // ==========================================================

  const selectedMinute = useMemo(() => {
    if (!formData.minute_id) {
      return null;
    }

    return (
      minutes.find(
        (m) => m.id === formData.minute_id
      ) || null
    );
  }, [formData.minute_id, minutes]);

  const isLoading =
    loading ||
    busy ||
    isSubmitting;

  // ==========================================================
  // INPUT STYLES
  // ==========================================================

  const inputStyles = {
    '& .MuiOutlinedInput-root': {
      borderRadius: 1.5,
      backgroundColor: colors.inputBg,
      minHeight: 42,

      '& fieldset': {
        borderColor: colors.border,
        borderWidth: 1
      },

      '&:hover fieldset': {
        borderColor: isDarkMode
          ? 'rgba(255,255,255,0.28)'
          : '#9CA3AF'
      },

      '&.Mui-focused fieldset': {
        borderColor: colors.accent,
        borderWidth: 2
      },

      '&.Mui-error fieldset': {
        borderColor: '#DC2626'
      }
    },

    '& .MuiInputLabel-root': {
      color: colors.textSecondary,
      fontWeight: 500,

      '&.Mui-focused': {
        color: colors.accent
      },

      '&.Mui-error': {
        color: '#DC2626'
      }
    },

    '& .MuiInputBase-input': {
      color: colors.textPrimary
    },

    '& .MuiInputBase-input::placeholder': {
      color: colors.textSecondary,
      opacity: 0.65
    },

    '& .MuiFormHelperText-root': {
      marginLeft: 0,
      marginTop: 0.75
    }
  };

  // ==========================================================
  // RENDER
  // ==========================================================

  return (
    <LocalizationProvider
      dateAdapter={AdapterDateFns}
    >
      <Dialog
        open={open}
        onClose={onClose}
        fullWidth
        maxWidth="md"
        fullScreen={isMobile}
        slots={{ transition: Slide }}
        slotProps={{
          transition: {
            direction: isMobile
              ? 'up'
              : 'down'
          },

          paper: {
            sx: {
              borderRadius:
                isMobile ? 0 : 2.5,

              backgroundColor:
                colors.bg,

              maxHeight:
                isMobile
                  ? '100vh'
                  : '92vh',

              overflow: 'hidden',

              display: 'flex',
              flexDirection: 'column',

              width: '100%',

              boxShadow: isDarkMode
                ? '0 24px 80px rgba(0,0,0,0.55)'
                : '0 24px 80px rgba(15,23,42,0.18)'
            }
          }
        }}
      >

        {/* ====================================================
            HEADER
        ==================================================== */}

        <DialogTitle
          sx={{
            px: { xs: 2, sm: 2.5 },
            py: { xs: 1.75, sm: 2 },
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',

            borderBottom:
              `1px solid ${colors.border}`,

            flexShrink: 0,
            width: '100%',

            backgroundColor:
              colors.surface
          }}
        >
          <Stack
            direction="row"
            spacing={1.5}
            sx={{
              alignItems: 'center',
              minWidth: 0
            }}
          >
            <Box
              sx={{
                width: 40,
                height: 40,
                borderRadius: 1.75,

                bgcolor:
                  alpha(
                    colors.accent,
                    0.12
                  ),

                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',

                flexShrink: 0,

                border:
                  `1px solid ${alpha(
                    colors.accent,
                    0.18
                  )}`
              }}
            >
              {editingAction ? (
                <EditIcon
                  sx={{
                    fontSize: 21,
                    color:
                      colors.accent
                  }}
                />
              ) : (
                <AddIcon
                  sx={{
                    fontSize: 21,
                    color:
                      colors.accent
                  }}
                />
              )}
            </Box>

            <Box
              sx={{
                minWidth: 0
              }}
            >
              <Typography
                variant="h6"
                sx={{
                  fontWeight: 800,
                  lineHeight: 1.2,
                  color:
                    colors.textPrimary
                }}
              >
                {editingAction
                  ? 'Edit Action'
                  : 'New Action'}
              </Typography>

              {meetingName && (
                <Typography
                  variant="body2"
                  sx={{
                    color:
                      colors.textSecondary,
                    mt: 0.35,
                    whiteSpace:
                      'nowrap',
                    overflow:
                      'hidden',
                    textOverflow:
                      'ellipsis',
                    maxWidth:
                      {
                        xs: 220,
                        sm: 420
                      }
                  }}
                >
                  Meeting: {meetingName}
                </Typography>
              )}
            </Box>
          </Stack>

          <Tooltip title="Close">
            <IconButton
              onClick={onClose}
              size="small"
              disabled={isSubmitting}
              sx={{
                color:
                  colors.textSecondary,

                '&:hover': {
                  bgcolor:
                    alpha(
                      colors.textPrimary,
                      0.06
                    )
                }
              }}
            >
              <Close
                sx={{
                  fontSize: 21
                }}
              />
            </IconButton>
          </Tooltip>
        </DialogTitle>

        {isLoading && (
          <LinearProgress
            sx={{
              height: 3,
              flexShrink: 0
            }}
          />
        )}

        {/* ====================================================
            CONTENT
        ==================================================== */}

        <DialogContent
          sx={{
            p: {
              xs: 2,
              sm: 2.5,
              md: 3
            },

            overflowY: 'auto',
            flex: 1,

            width: '100%',
            boxSizing: 'border-box',

            backgroundColor:
              colors.bg,

            '&::-webkit-scrollbar': {
              width: 8
            },

            '&::-webkit-scrollbar-thumb': {
              backgroundColor:
                isDarkMode
                  ? 'rgba(255,255,255,0.14)'
                  : 'rgba(15,23,42,0.15)',
              borderRadius: 10
            }
          }}
        >

          {/* ==================================================
              ERROR
          ================================================== */}

          {(localError || error) && (
            <Alert
              severity="error"
              sx={{
                mb: 2.5,
                borderRadius: 1.5,
                width: '100%',
                fontWeight: 500
              }}
              onClose={() =>
                setLocalError(null)
              }
            >
              {localError || error}
            </Alert>
          )}

          {/* ==================================================
              SECTION 1 — ACTION DETAILS
          ================================================== */}

          <Box
            sx={{
              p: {
                xs: 1.75,
                sm: 2
              },

              mb: 2.5,

              backgroundColor:
                colors.surface,

              border:
                `1px solid ${colors.border}`,

              borderRadius: 2,

              boxShadow: isDarkMode
                ? 'none'
                : '0 1px 2px rgba(15,23,42,0.04)'
            }}
          >
            <SectionHeader
              icon={
                <TaskIcon
                  sx={{
                    fontSize: 18
                  }}
                />
              }
              title="Action Details"
              subtitle="Define what needs to be done and why."
              colors={colors}
              required
            />

            {/* TITLE + TYPE */}

            <FlexRow
              gap={2}
              ismobile={
                isMobile
                  ? 'true'
                  : 'false'
              }
              sx={{
                mb: 2
              }}
            >
              <FlexItem
                flex="0 0 40%"
                minWidth={
                  isMobile
                    ? '100%'
                    : '200px'
                }
                ismobile={
                  isMobile
                    ? 'true'
                    : 'false'
                }
              >
                <TextField
                  fullWidth
                  label="Title / Category *"
                  value={
                    formData.title
                  }
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      title:
                        e.target.value
                    })
                  }
                  placeholder={
                    placeholders.title
                  }
                  disabled={
                    isLoading
                  }
                  sx={inputStyles}
                  size="small"
                />
              </FlexItem>

              <FlexItem
                flex="1"
                minWidth={
                  isMobile
                    ? '100%'
                    : '250px'
                }
                ismobile={
                  isMobile
                    ? 'true'
                    : 'false'
                }
              >
                <Autocomplete
                  freeSolo
                  fullWidth
                  options={
                    TYPE_OF_ACTION_OPTIONS
                  }
                  value={
                    formData.type_of_action
                  }
                  onChange={(
                    e,
                    newValue
                  ) =>
                    setFormData({
                      ...formData,
                      type_of_action:
                        newValue ||
                        ''
                    })
                  }
                  onInputChange={(
                    e,
                    newInputValue
                  ) =>
                    setFormData({
                      ...formData,
                      type_of_action:
                        newInputValue
                    })
                  }
                  disabled={
                    isLoading
                  }
                  sx={inputStyles}
                  renderInput={(
                    params
                  ) => (
                    <TextField
                      {...params}
                      label="Type *"
                      placeholder={
                        isMobile
                          ? 'Select type'
                          : 'Operational, Strategic, Administrative, Financial, Technical...'
                      }
                      size="small"
                    />
                  )}
                />
              </FlexItem>
            </FlexRow>

            {/* DATE */}

            <Box
              sx={{
                mb: 2
              }}
            >
              <DatePicker
                label="Date Initiated *"
                value={
                  formData.date_initiated
                }
                onChange={(
                  newValue
                ) =>
                  setFormData({
                    ...formData,
                    date_initiated:
                      newValue
                  })
                }
                disabled={
                  isLoading
                }
                slotProps={{
                  textField: {
                    fullWidth: true,
                    size: 'small',
                    sx: inputStyles,
                    placeholder:
                      'Select date',
                    required: true
                  }
                }}
              />
            </Box>

            {/* ISSUE */}

            <Box
              sx={{
                mb: 2
              }}
            >
              <TextField
                fullWidth
                label="Issue / Challenge *"
                multiline
                rows={
                  isMobile
                    ? 2
                    : 2
                }
                value={
                  formData.issue_challenge
                }
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    issue_challenge:
                      e.target.value
                  })
                }
                placeholder={
                  placeholders.issue
                }
                disabled={
                  isLoading
                }
                sx={inputStyles}
                required
              />
            </Box>

            {/* DESCRIPTION */}

            <Box>
              <TextField
                fullWidth
                label="Action Description *"
                multiline
                rows={
                  isMobile
                    ? 3
                    : 4
                }
                value={
                  formData.description
                }
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    description:
                      e.target.value
                  })
                }
                placeholder={
                  placeholders.description
                }
                disabled={
                  isLoading
                }
                sx={inputStyles}
                error={
                  !!localError &&
                  !formData.description.trim()
                }
                helperText={
                  !!localError &&
                  !formData.description.trim()
                    ? 'Required'
                    : 'Describe the expected outcome, deliverables or result.'
                }
                required
              />
            </Box>
          </Box>

          {/* ==================================================
              SECTION 2 — IMPLEMENTERS
          ================================================== */}

          <Box
            sx={{
              p: {
                xs: 1.75,
                sm: 2
              },

              mb: 2.5,

              backgroundColor:
                colors.surface,

              border:
                `1px solid ${colors.border}`,

              borderRadius: 2,

              boxShadow: isDarkMode
                ? 'none'
                : '0 1px 2px rgba(15,23,42,0.04)'
            }}
          >
            <SectionHeader
              icon={
                <PersonIcon
                  sx={{
                    fontSize: 18
                  }}
                />
              }
              title="Persons Implementing"
              subtitle="Add at least one person responsible for delivering this action."
              colors={colors}
              required
            />

            <Box
              sx={{
                p: 1.5,
                mb: 1.5,
                borderRadius: 1.5,
                backgroundColor:
                  alpha(
                    colors.accent,
                    isDarkMode
                      ? 0.06
                      : 0.035
                  ),
                border:
                  `1px solid ${alpha(
                    colors.accent,
                    isDarkMode
                      ? 0.14
                      : 0.10
                  )}`
              }}
            >
              <Stack
                direction="row"
                spacing={1}
                alignItems="flex-start"
              >
                <PersonIcon
                  sx={{
                    fontSize: 18,
                    mt: 0.1,
                    color:
                      colors.accent
                  }}
                />

                <Typography
                  variant="body2"
                  sx={{
                    color:
                      colors.textSecondary,
                    lineHeight: 1.5
                  }}
                >
                  Each implementer must have a
                  <strong>
                    {' '}
                    name, valid email address
                    and valid phone number
                  </strong>.
                </Typography>
              </Stack>
            </Box>

            <PersonsImplementingEditor
              value={
                formData.persons_implementing
              }
              onChange={
                handlePersonsChange
              }
              disabled={
                isLoading
              }
              meetingId={
                meetingId
              }
            />
          </Box>

          {/* ==================================================
              SECTION 3 — MEETING / MINUTES
          ================================================== */}

          <Box
            sx={{
              p: {
                xs: 1.75,
                sm: 2
              },

              mb: 2.5,

              backgroundColor:
                colors.surface,

              border:
                `1px solid ${colors.border}`,

              borderRadius: 2,

              boxShadow: isDarkMode
                ? 'none'
                : '0 1px 2px rgba(15,23,42,0.04)'
            }}
          >
            <SectionHeader
              icon={
                <LinkIcon
                  sx={{
                    fontSize: 18
                  }}
                />
              }
              title="Meeting Reference"
              subtitle="Optionally associate this action with a meeting minute."
              colors={colors}
            />

            {!editingAction && (
              <>
                {!hasMinutes ? (
                  <Alert
                    severity="info"
                    icon={
                      <AutoAwesomeIcon />
                    }
                    sx={{
                      borderRadius: 1.5,
                      backgroundColor:
                        alpha(
                          colors.accent,
                          0.06
                        ),
                      border:
                        `1px solid ${alpha(
                          colors.accent,
                          0.15
                        )}`,
                      width: '100%'
                    }}
                  >
                    <Typography
                      variant="body2"
                      fontWeight={600}
                    >
                      No minutes yet. This
                      action will be saved
                      without an associated
                      minute and can be linked
                      later.
                    </Typography>
                  </Alert>
                ) : (
                  <FormControl
                    fullWidth
                    sx={inputStyles}
                    size="small"
                  >
                    <InputLabel>
                      Associated Minute
                    </InputLabel>

                    <Select
                      value={
                        formData.minute_id ||
                        'none'
                      }
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          minute_id:
                            e.target
                              .value ===
                            'none'
                              ? null
                              : e.target
                                  .value
                        })
                      }
                      label="Associated Minute"
                      disabled={
                        isLoading
                      }
                    >
                      <MenuItem value="none">
                        <em>
                          None — general
                          action
                        </em>
                      </MenuItem>

                      {minutes.map(
                        (minute) => (
                          <MenuItem
                            key={
                              minute.id
                            }
                            value={
                              minute.id
                            }
                          >
                            <Stack
                              direction="row"
                              spacing={1}
                              alignItems="center"
                            >
                              <DescriptionIcon
                                sx={{
                                  fontSize: 17,
                                  color:
                                    colors.textSecondary
                                }}
                              />

                              <Typography
                                variant="body2"
                                sx={{
                                  overflow:
                                    'hidden',
                                  textOverflow:
                                    'ellipsis',
                                  whiteSpace:
                                    'nowrap'
                                }}
                              >
                                {minute.topic ||
                                  minute.title ||
                                  'Untitled Minute'}
                              </Typography>
                            </Stack>
                          </MenuItem>
                        )
                      )}
                    </Select>
                  </FormControl>
                )}
              </>
            )}

            {editingAction &&
              selectedMinute && (
                <Box
                  sx={{
                    p: 1.5,
                    borderRadius: 1.5,
                    backgroundColor:
                      colors.surfaceAlt,
                    border:
                      `1px solid ${colors.border}`
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                  >
                    <DescriptionIcon
                      sx={{
                        fontSize: 18,
                        color:
                          colors.accent
                      }}
                    />

                    <Box
                      sx={{
                        minWidth: 0
                      }}
                    >
                      <Typography
                        variant="caption"
                        sx={{
                          display:
                            'block',
                          color:
                            colors.textSecondary,
                          fontWeight: 600
                        }}
                      >
                        Associated Minute
                      </Typography>

                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color:
                            colors.textPrimary
                        }}
                      >
                        {selectedMinute.topic ||
                          selectedMinute.title ||
                          'Untitled Minute'}
                      </Typography>
                    </Box>
                  </Stack>
                </Box>
              )}
          </Box>

          {/* ==================================================
              SECTION 4 — PRIORITY & SCHEDULE
          ================================================== */}

          <Box
            sx={{
              p: {
                xs: 1.75,
                sm: 2
              },

              backgroundColor:
                colors.surface,

              border:
                `1px solid ${colors.border}`,

              borderRadius: 2,

              boxShadow: isDarkMode
                ? 'none'
                : '0 1px 2px rgba(15,23,42,0.04)'
            }}
          >
            <SectionHeader
              icon={
                <EventAvailableIcon
                  sx={{
                    fontSize: 18
                  }}
                />
              }
              title="Priority & Schedule"
              subtitle="Set the urgency and expected completion date."
              colors={colors}
              required
            />

            <FlexRow
              gap={2}
              ismobile={
                isMobile
                  ? 'true'
                  : 'false'
              }
              sx={{
                mb: 0
              }}
            >
              <FlexItem
                flex="1"
                minWidth={
                  isMobile
                    ? '100%'
                    : '180px'
                }
                ismobile={
                  isMobile
                    ? 'true'
                    : 'false'
                }
              >
                <FormControl
                  fullWidth
                  size="small"
                  sx={inputStyles}
                >
                  <InputLabel>
                    Priority
                  </InputLabel>

                  <Select
                    value={
                      formData.priority
                    }
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        priority:
                          e.target.value
                      })
                    }
                    label="Priority"
                    disabled={
                      isLoading
                    }
                  >
                    {PRIORITY_OPTIONS.map(
                      (opt) => (
                        <MenuItem
                          key={
                            opt.value
                          }
                          value={
                            opt.value
                          }
                        >
                          <Stack
                            direction="row"
                            spacing={1}
                            alignItems="center"
                          >
                            <Typography>
                              {opt.emoji}
                            </Typography>

                            <Typography
                              variant="body2"
                              fontWeight={
                                600
                              }
                            >
                              {opt.label}
                            </Typography>
                          </Stack>
                        </MenuItem>
                      )
                    )}
                  </Select>
                </FormControl>
              </FlexItem>

              <FlexItem
                flex="1"
                minWidth={
                  isMobile
                    ? '100%'
                    : '180px'
                }
                ismobile={
                  isMobile
                    ? 'true'
                    : 'false'
                }
              >
                <DatePicker
                  label="Due Date *"
                  value={
                    formData.due_date
                  }
                  onChange={(
                    newValue
                  ) =>
                    setFormData({
                      ...formData,
                      due_date:
                        newValue
                    })
                  }
                  disabled={
                    isLoading
                  }
                  slotProps={{
                    textField: {
                      fullWidth: true,
                      size: 'small',
                      sx: inputStyles,
                      placeholder:
                        'Select due date',
                      required: true
                    }
                  }}
                />
              </FlexItem>
            </FlexRow>
          </Box>
        </DialogContent>

        {/* ====================================================
            FOOTER
        ==================================================== */}

        <Divider
          sx={{
            borderColor:
              colors.border,
            flexShrink: 0
          }}
        />

        <DialogActions
          sx={{
            px: {
              xs: 2,
              sm: 2.5,
              md: 3
            },

            py: {
              xs: 1.5,
              sm: 2
            },

            display: 'flex',
            justifyContent:
              'space-between',

            gap: 1.5,
            flexShrink: 0,
            width: '100%',

            backgroundColor:
              colors.surface,

            ...(isMobile && {
              flexDirection:
                'column-reverse',
              gap: 1
            })
          }}
        >
          <Typography
            variant="caption"
            sx={{
              color:
                colors.textSecondary,
              display: {
                xs: 'none',
                sm: 'block'
              }
            }}
          >
            Fields marked with
            <strong> *</strong> are
            required.
          </Typography>

          <Stack
            direction="row"
            spacing={1.25}
            sx={{
              ...(isMobile && {
                width: '100%'
              })
            }}
          >
            <Button
              onClick={onClose}
              disabled={
                isLoading
              }
              variant="outlined"
              sx={{
                textTransform:
                  'none',
                fontWeight: 600,
                borderRadius: 1.5,
                px: 2.5,

                color:
                  colors.textSecondary,

                borderColor:
                  colors.borderStrong,

                '&:hover': {
                  borderColor:
                    colors.textSecondary,
                  backgroundColor:
                    alpha(
                      colors.textPrimary,
                      0.04
                    )
                },

                ...(isMobile && {
                  flex: 1
                })
              }}
            >
              Cancel
            </Button>

            <Button
              variant="contained"
              onClick={
                handleSave
              }
              disabled={
                isLoading
              }
              startIcon={
                editingAction ? (
                  <CheckCircleIcon />
                ) : (
                  <AddIcon />
                )
              }
              sx={{
                textTransform:
                  'none',
                fontWeight: 800,
                px: 3,
                py: 0.9,
                borderRadius: 1.5,

                bgcolor:
                  colors.accent,

                boxShadow:
                  `0 4px 12px ${alpha(
                    colors.accent,
                    0.25
                  )}`,

                '&:hover': {
                  bgcolor:
                    isDarkMode
                      ? '#8B5CF6'
                      : '#5B21B6',

                  boxShadow:
                    `0 6px 16px ${alpha(
                      colors.accent,
                      0.32
                    )}`
                },

                '&.Mui-disabled': {
                  bgcolor:
                    alpha(
                      colors.accent,
                      0.45
                    ),
                  color:
                    '#FFFFFF'
                },

                ...(isMobile && {
                  flex: 1
                })
              }}
            >
              {isLoading
                ? 'Saving...'
                : editingAction
                  ? 'Update Action'
                  : 'Commit Action'}
            </Button>
          </Stack>
        </DialogActions>
      </Dialog>
    </LocalizationProvider>
  );
};

export default AddActionDialog;