# app/api/v1/endpoints/action_tracker/actions.py

import uuid
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete
from sqlalchemy.orm import selectinload
from typing import Any, List, Optional, Dict
from uuid import UUID
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from sqlalchemy import and_, or_, func, desc, asc
from sqlalchemy.exc import IntegrityError

import logging

from app.api import deps
from app.models.meetings.action_tracker import MeetingMinutes
from app.services.implementer_linking import link_implementers_to_user
from app.crud.meetings.action_tracker import meeting_action, meeting_minutes
from app.models.meetings.action_tracker import (
    ActionImplementer, ActionStatusHistory, MeetingAction, ActionComment, ActionStatus,
)
from app.models.user import User
from app.core.meeting_permissions import can_edit_action
from app.services.implementer_linking import (
    build_implementers,
    normalize_email,
    normalize_phone,
    resolve_implementer_user_id,
    resolve_user_by_email,
)

from app.api.v1.endpoints.action_tracker.action_visibility import (
    build_action_access_filter, ensure_can_view_action,
)

from app.schemas.action_tracker import (
    ActionCommentCreate,
    ActionCommentResponse,
    ActionPaginationResponse,
    ActionProgressUpdate,
    ActionStatusHistoryResponse,
    MyTaskImplementer,
    MyTaskResponse,
)
from app.schemas.meeting_minutes.meeting_minutes import (
    MeetingActionCreate,
    MeetingActionResponse,
    MeetingActionUpdate,
)

logger = logging.getLogger(__name__)
router = APIRouter()

APP_TZ = ZoneInfo("Africa/Kampala")   # UTC+3, no DST
# How to read datetimes that come back from the DB without tzinfo.
# This file writes completed_at/updated_at with datetime.now(timezone.utc)
# and parse_due_date produces UTC-aware values, so UTC is the likely convention.
# Change to APP_TZ if your naive values are stored as Kampala wall time.
NAIVE_DB_TZ = timezone.utc

# ==================== HELPER FUNCTIONS ====================

def to_app_tz(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=NAIVE_DB_TZ)
    return dt.astimezone(APP_TZ)

def calculate_is_overdue(due_date: Optional[datetime], completed_at: Optional[datetime]) -> bool:
    """Overdue = past the due moment, judged in Uganda time."""
    if not due_date or completed_at:
        return False
    return to_app_tz(due_date) < datetime.now(APP_TZ)


def format_datetime(dt: Optional[datetime]) -> Optional[str]:
    """Format datetime for consistent display"""
    if not dt:
        return None
    return dt.isoformat()

def handle_implementer_errors(e: Exception):
    """Convert DB constraint errors into friendly ValueErrors."""
    if isinstance(e, IntegrityError) and "ck_ai_has_subject" in str(e):
        raise ValueError(
            "Every implementer must have a name, valid email address, "
            "and valid phone number."
        )
    raise e

def normalize_action_status_name(value: Optional[str]) -> str:
    """
    Normalize an action status name for reliable comparisons.

    Examples:
        'Pending'       -> 'pending'
        'In Progress'  -> 'inprogress'
        'in_progress'  -> 'inprogress'
        'Completed'    -> 'completed'
    """
    if not value:
        return ""

    return str(value).strip().lower().replace("_", "").replace("-", "").replace(" ", "")

async def get_action_or_404(db: AsyncSession, action_id: UUID) -> MeetingAction:
    """Helper to get action or raise 404"""
    action = await meeting_action.get(db, action_id)
    if not action:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Action with id {action_id} not found"
        )
    return action


async def check_action_permission(
    action: MeetingAction,
    current_user: User,
    require_ownership: bool = False
) -> bool:
    """Check if user has permission to access/modify action"""
    if require_ownership:
        if action.assigned_to_id and action.assigned_to_id != current_user.id:
            is_admin = any(role.code in ["admin", "super_admin"] for role in current_user.roles)
            if not is_admin:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Only the assigned user or admin can perform this action"
                )
    return True

async def ensure_can_edit_action(db: AsyncSession, action: MeetingAction, current_user: User) -> None:
    if not await can_edit_action(db, action, current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the action's creator, the assigned user, the meeting's creator or an admin can edit this action",
        )

def parse_due_date(due_date: Optional[str]) -> Optional[datetime]:
    """Parse due date string to datetime"""
    if not due_date:
        return None
    if isinstance(due_date, datetime):
        return due_date
    try:
        return datetime.fromisoformat(due_date.replace('Z', '+00:00'))
    except (ValueError, AttributeError):
        return None


def serialize_implementer(imp: ActionImplementer) -> Dict[str, Any]:
    """Serialize one implementer for the REST endpoints."""
    return {
        "id": str(imp.id),
        "action_id": str(imp.action_id),
        "user_id": str(imp.user_id) if imp.user_id else None,
        "is_system_user": imp.user_id is not None,
        "name": imp.name,
        "email": imp.email,
        "phone": imp.phone,
        "sort_order": imp.sort_order,
        "created_at": imp.created_at.isoformat() if imp.created_at else None,
    }


def build_my_task_response(action: MeetingAction, is_overdue_flag: bool) -> MyTaskResponse:
    """
    Build a MyTaskResponse from a MeetingAction.

    Shared by /my-tasks and /overdue so the two endpoints can't drift apart.
    """
    meeting = None
    meeting_title = ""
    meeting_date = None
    meeting = None

    if action.assign_to_meeting_id:
        meeting = action.assign_to_meeting

    if meeting is None and action.minutes:
        meeting = action.minutes.meeting

    if meeting:
        meeting_title = meeting.title or ""
        meeting_date = meeting.meeting_date

    # getattr guard: /overdue may not eager-load implementers.
    implementers = getattr(action, "implementers", None) or []

    return MyTaskResponse(
        # ---- identity ----
        id=action.id,
        description=action.description,
        title=action.title,

        # ---- meeting context ----
        meeting_title=meeting_title,
        meeting_date=meeting_date,

        # ---- scheduling ----
        due_date=action.due_date,
        date_initiated=action.date_initiated,
        completed_at=action.completed_at,
        created_at=action.created_at,

        # ---- classification ----
        priority=action.priority,
        type_of_action=action.type_of_action,
        category=getattr(action, "category", None),
        is_key_action=action.is_key_action or False,
        issue_challenge=action.issue_challenge,
        #tags=action.tags or [],

        # ---- progress ----
        overall_progress_percentage=action.overall_progress_percentage or 0,
        overall_status_name=action.overall_status_name,
        overall_status_id=action.overall_status_id,
        is_overdue=is_overdue_flag,

        # ---- assignment ----
        assigned_at=action.assigned_at,
        assigned_by_name=(
            action.assigned_by.username if action.assigned_by else None
        ),
        assigned_to_display_name=action.assigned_to_display,
        implementers=[
            MyTaskImplementer(
                id=imp.id,
                user_id=imp.user_id,
                is_system_user=imp.user_id is not None,
                name=imp.name,
                email=imp.email,
                phone=imp.phone,
                sort_order=imp.sort_order or 0,
                created_at=imp.created_at,
            )
            for imp in sorted(implementers, key=lambda i: i.sort_order or 0)
        ],
    )


def extract_assignment_data(action_data: Dict[str, Any]) -> tuple:
    """Extract and normalize assignment data from payload"""
    assigned_to_id = action_data.get('assigned_to_id')
    assigned_to_name = action_data.get('assigned_to_name')

    # Handle different formats of assigned_to_name
    if assigned_to_name is None and action_data.get('assigned_to'):
        assigned_to = action_data.get('assigned_to')
        if isinstance(assigned_to, dict):
            assigned_to_id = assigned_to.get('assigned_to_id') or assigned_to.get('id')
            assigned_to_name = assigned_to.get('assigned_to_name') or assigned_to.get('name')
            if isinstance(assigned_to_name, dict):
                assigned_to_name = assigned_to_name.get('name')

    # If assigned_to_name is a dict with id but no name, add name
    if isinstance(assigned_to_name, dict):
        if 'id' in assigned_to_name and 'name' not in assigned_to_name:
            assigned_to_name['name'] = assigned_to_name.get('id')
    elif assigned_to_name is None and assigned_to_id:
        assigned_to_name = {"id": assigned_to_id, "type": "user"}

    return assigned_to_id, assigned_to_name


async def ensure_minute_exists(
    db: AsyncSession,
    minute_id: Optional[UUID],
    meeting_id: Optional[UUID],
    description: str,
    user_id: UUID
) -> UUID:
    """
    Ensure a minute exists for the action.
    If minute_id is provided, validates it exists.
    If not, creates or finds a default minute.
    """
    if minute_id:
        minute = await meeting_minutes.get(db, minute_id)
        if not minute:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Minutes with id {minute_id} not found"
            )
        return minute_id

    # No minute_id provided, get or create a default one
    if not meeting_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="meeting_id is required when minute_id is not provided"
        )

    # Check if meeting exists
    from app.crud.meetings.action_tracker import meeting_crud
    meeting = await meeting_crud.get(db, meeting_id)
    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Meeting with id {meeting_id} not found"
        )

    minute = await meeting_minutes.get_or_create_system_minute(db, meeting_id, user_id)
    return minute.id


# ==================== TEST ROUTES (Development Only) ====================
# NOTE: must be registered BEFORE /{action_id} or it can never be reached.

@router.get("/test", include_in_schema=False)
async def test_router():
    """Test endpoint to verify router is mounted (development only)."""
    return {
        "status": "ok",
        "message": "Actions router is mounted and working!",
        "routes": [
            "/test",
            "/",
            "/my-tasks",
            "/overdue",
            "/actions/for-minute/{minute_id}",
            "/{action_id}",
            "/{action_id}/history",
            "/{action_id}/comments",
            "/{action_id}/progress",
            "/{action_id}/assign",
            "/{action_id}/implementers",
        ]
    }

@router.get("/statuses")
async def list_action_statuses(
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """All active action statuses, the same table actions store their status in."""
    rows = (await db.execute(
        select(ActionStatus)
        .where(ActionStatus.is_active == True)
        .order_by(ActionStatus.sort_order)
    )).scalars().all()
    return [s.to_dict() for s in rows]

# ==================== USER TASK ROUTES ====================

@router.get("/my-tasks", response_model=List[MyTaskResponse])
async def get_my_tasks(
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    search: Optional[str] = Query(None, description="Search in description"),
    status_filter: Optional[str] = Query(None, alias="status", description="pending, in_progress, completed, overdue"),
    priority: Optional[int] = Query(None, ge=1, le=4),
    is_overdue: Optional[bool] = Query(None),
    include_completed: bool = Query(False, description="Include completed tasks"),
):
    """
    Get tasks assigned to the current user.

    Matches on BOTH the linked account (action_implementers.user_id) and,
    for rows not yet linked, the user's email address -- so a participant
    who was assigned work before they had an account still sees it here
    once they register.
    """
    try:
        actions = await meeting_action.get_actions_assigned_to_user(
            db=db,
            user_id=current_user.id,
            user_email=current_user.email,
            user_phone=current_user.phone,
            skip=skip,
            limit=limit,
            search=search,
            status=status_filter,
            priority=priority,
            is_overdue=is_overdue,
            include_completed=include_completed,
        )

        result = []
        for action in actions:
            result.append(build_my_task_response(
                action, calculate_is_overdue(action.due_date, action.completed_at)
            ))

        logger.info(f"Found {len(result)} tasks for user {current_user.id}")
        return result

    except Exception as e:
        logger.error(f"Error fetching my tasks for user {current_user.id}: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch my tasks: {str(e)}"
        )


@router.get("/overdue", response_model=List[MyTaskResponse])
async def get_overdue_tasks(
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
):
    """Get all overdue actions assigned to the current user."""
    try:
        actions = await meeting_action.get_overdue_actions_for_user(
            db=db,
            user_id=current_user.id,
            skip=skip,
            limit=limit
        )

        result = []
        for action in actions:
            result.append(build_my_task_response(action, True))

        logger.info(f"Found {len(result)} overdue tasks for user {current_user.id}")
        return result

    except Exception as e:
        logger.error(f"Error fetching overdue tasks: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch overdue tasks: {str(e)}"
        )


# ==================== ACTION COLLECTION ROUTES ====================

@router.get("/", response_model=ActionPaginationResponse)
async def get_actions(
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    search: Optional[str] = Query(None, description="Search in description and title"),
    status_filter: Optional[str] = Query(None, description="pending, in_progress, completed, overdue"),
    status_id: Optional[UUID] = Query(None, description="Filter by status ID"),
    priority: Optional[int] = Query(None, ge=1, le=4, description="Filter by priority (1-4)"),
    assigned_to_id: Optional[UUID] = Query(None, description="Filter by assigned user"),
    meeting_id: Optional[UUID] = Query(None, description="Filter by meeting ID"),
):
    """Get all actions with optional filtering and pagination."""
    try:
        # Start with base query
        query = select(MeetingAction).where(
            MeetingAction.is_active == True,
            await build_action_access_filter(db, current_user),
        )

        # Filter by meeting
        if meeting_id:
            query = query.where(MeetingAction.minute_id.in_(
                select(MeetingMinutes.id).where(MeetingMinutes.meeting_id == meeting_id)
            ))
        
        # Apply search filter
        if search:
            search_term = f"%{search}%"
            query = query.where(
                or_(
                    MeetingAction.description.ilike(search_term),
                    MeetingAction.title.ilike(search_term),
                    MeetingAction.remarks.ilike(search_term)
                )
            )
        
        # Apply status string filter
        if status_filter:
            if status_filter == "pending":
                query = query.where(
                    MeetingAction.completed_at.is_(None),
                    MeetingAction.overall_progress_percentage == 0
                )
            elif status_filter == "in_progress":
                query = query.where(
                    MeetingAction.completed_at.is_(None),
                    MeetingAction.overall_progress_percentage > 0,
                    MeetingAction.overall_progress_percentage < 100
                )
            elif status_filter == "completed":
                query = query.where(
                    or_(
                        MeetingAction.completed_at.is_not(None),
                        MeetingAction.overall_progress_percentage == 100
                    )
                )
            elif status_filter == "overdue":
                query = query.where(
                    MeetingAction.completed_at.is_(None),
                    MeetingAction.due_date.is_not(None),
                    MeetingAction.due_date < datetime.now(timezone.utc),
                )
        
        # Apply status_id filter
        if status_id:
            query = query.where(MeetingAction.overall_status_id == status_id)
        
        # Apply priority filter
        if priority:
            query = query.where(MeetingAction.priority == priority)
        
        # Apply assigned_to filter
        if assigned_to_id:
            query = query.where(MeetingAction.assigned_to_id == assigned_to_id)
        
        # Get total count
        count_query = select(func.count()).select_from(query.subquery())
        count_result = await db.execute(count_query)
        total = count_result.scalar() or 0

        logger.info(
            "ACTION COUNT DEBUG | user=%s | meeting_id=%s | total=%s | skip=%s | limit=%s",
            current_user.id,
            meeting_id,
            total,
            skip,
            limit,
        )
        
        # Apply pagination and ordering
        query = query.offset(skip).limit(limit).order_by(desc(MeetingAction.created_at))
        
        result = await db.execute(query)
        actions = result.scalars().all()
        
        logger.info(f"Retrieved {len(actions)} actions (total: {total})")
        
        return ActionPaginationResponse(
            items=actions,
            total=total,
            skip=skip,
            limit=limit,
            pages=(total + limit - 1) // limit if total > 0 else 1
        )
        
    except Exception as e:
        logger.error(f"Error fetching actions: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch actions"
        )

# ==================== CREATE ACTION (ROOT ENDPOINT) ====================
@router.post("/", response_model=MeetingActionResponse, status_code=status.HTTP_201_CREATED)
async def create_action(
    *,
    db: AsyncSession = Depends(deps.get_db),
    action_in: MeetingActionCreate,
    current_user: User = Depends(deps.get_current_active_user),
) -> Any:
    """
    Create a new action item.
    If no minute_id is provided, automatically create a default minute.
    """
    try:
        minute_id = action_in.minute_id

        # Only look up or create minutes when the request points at a minute or a meeting.
        # With neither, the action is standalone and minute_id stays None.
        if minute_id or getattr(action_in, "meeting_id", None):
            minute_id = await ensure_minute_exists(
                db=db,
                minute_id=action_in.minute_id,
                meeting_id=action_in.meeting_id,
                description=action_in.description,
                user_id=current_user.id,
            )
        action_in.minute_id = minute_id        # may be None

        # 1. Resolve the assigned_to_id if provided directly
        # Validate assigned_to_id against the users table so stale ids
        # degrade to name-only assignment instead of an FK violation.
        if getattr(action_in, "assigned_to_id", None):
            # We only resolve against Users here for legacy support.
            # Participants are handled inside the CRUD via persons_implementing.
            action_in.assigned_to_id = await resolve_implementer_user_id(
                db, user_id=action_in.assigned_to_id
            )

        # 2. Create the action (Wrapped to catch DB constraint)
        try:
            action = await meeting_action.create_action(
                db=db,
                minute_id=minute_id,
                action_in=action_in,
                assigned_by_id=current_user.id,
            )
        except IntegrityError as e:
            handle_implementer_errors(e)

        # Reload with relationships eagerly loaded so the response never lazy-loads
        action = await meeting_action.get(db, action.id)

        logger.info(f"Action created by user {current_user.id}: {action.id}")
        return action

    except HTTPException:
        raise

    except ValueError as e:
        # This catches both the manual ValueError and the one from handle_implementer_errors
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )

    except Exception as e:
        logger.error(f"Error creating action: {str(e)}")
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create action: {str(e)}"
        )


# ==================== CREATE ACTION FOR MINUTE ====================

@router.post("/actions/for-minute/{minute_id}", response_model=MeetingActionResponse, status_code=status.HTTP_201_CREATED)
async def create_action_for_minute(
    minute_id: UUID,
    action_data: Dict[str, Any],
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Create a new action item for a specific minute.
    This endpoint is used by the frontend when creating actions from the meeting minutes view.
    """
    try:
        logger.info(f"Creating action for minute {minute_id}")
        logger.debug(f"Received payload: {action_data}")

        # Check if minute exists
        minute = await meeting_minutes.get(db, minute_id)
        if not minute:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Minute with id {minute_id} not found"
            )

        # Extract and validate description
        description = action_data.get('description', '').strip()
        if not description:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Description is required"
            )

        # Extract assignment data
        assigned_to_id, assigned_to_name = extract_assignment_data(action_data)

        # Validate the assigned user actually exists (stale/foreign ids
        # become external participants instead of FK violations)
        assigned_to_id = await resolve_implementer_user_id(
            db,
            user_id=assigned_to_id,
            email=action_data.get('email'),
        )

        # Parse due_date
        due_date = parse_due_date(action_data.get('due_date'))

        # Create the action_in object (INCLUDING persons_implementing)
        action_in = MeetingActionCreate(
            description=description,
            assigned_to_id=assigned_to_id,
            assigned_to_name=assigned_to_name,
            due_date=due_date,
            priority=action_data.get('priority', 2),
            remarks=action_data.get('remarks', ''),
            minute_id=minute_id,
            # Copy over the implementation fields
            persons_implementing=action_data.get('persons_implementing', []),
            title=action_data.get('title'),
            issue_challenge=action_data.get('issue_challenge'),
            type_of_action=action_data.get('type_of_action'),
            date_initiated=action_data.get('date_initiated'),
            is_key_action=action_data.get('is_key_action', False),
            tags=action_data.get('tags', []),
            assign_to_meeting_id=action_data.get('assign_to_meeting_id'),
            overall_status_id=action_data.get('overall_status_id'),
            overall_progress_percentage=action_data.get('overall_progress_percentage', 0)
        )

        # Create the action
        try:
            action = await meeting_action.create_action(
                db=db,
                minute_id=minute_id,
                action_in=action_in,
                assigned_by_id=current_user.id
            )
        except IntegrityError as e:
            handle_implementer_errors(e)

        logger.info(f"Action created successfully: {action.id}")
        return action

    except HTTPException:
        raise
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Error creating action: {str(e)}", exc_info=True)
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to create action: {str(e)}"
        )


# ==================== ACTION HISTORY ROUTES ====================

@router.get("/{action_id}/history", response_model=List[ActionStatusHistoryResponse])
async def get_action_history(
    action_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
    skip: int = Query(0, ge=0, description="Number of records to skip"),
    limit: int = Query(50, ge=1, le=200, description="Maximum number of records to return"),
):
    """Get status change history for an action with pagination."""
    try:
        # Check if action exists
        action = await get_action_or_404(db, action_id)
        await ensure_can_view_action(db, action, current_user)

        # Check permission (view history)
        await check_action_permission(action, current_user, require_ownership=False)


        # Get history
        history = await meeting_action.get_status_history(db, action_id, skip, limit)

        logger.info(f"Retrieved {len(history)} history entries for action {action_id}")
        return history

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching history for action {action_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch history"
        )


# ==================== SINGLE ACTION ROUTES ====================

@router.get("/{action_id}", response_model=MeetingActionResponse)
async def get_action(
    action_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Get action by ID with permission check."""
    try:
        action = await get_action_or_404(db, action_id)
        await ensure_can_view_action(db, action, current_user)
        await check_action_permission(action, current_user, require_ownership=False)

        logger.info(f"Action {action_id} retrieved by user {current_user.id}")
        return action

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching action {action_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch action"
        )


@router.put("/{action_id}", response_model=MeetingActionResponse)
async def update_action(
    action_id: UUID,
    action_in: MeetingActionUpdate,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Update action item with permission check."""
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)

        # Check permission
        await ensure_can_edit_action(db, action_obj, current_user)

        # Validate assigned_to_id if it is being changed
        if getattr(action_in, "assigned_to_id", None):
            action_in.assigned_to_id = await resolve_implementer_user_id(
                db, user_id=action_in.assigned_to_id
            )

        # Update action
        updated_action = await meeting_action.update_action(db, action_id, action_in, current_user.id)

        logger.info(f"Action {action_id} updated by user {current_user.id}")
        return updated_action

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating action {action_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update action: {str(e)}"
        )


@router.patch("/{action_id}/progress", response_model=MeetingActionResponse)
async def update_action_progress(
    action_id: UUID,
    progress_update: ActionProgressUpdate,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Update action progress and status.

    Business rule:
    - Progress percentage is always recorded in the history remark.
    - Remarks are mandatory whenever the action status changes.
    - The user's remarks are appended to the automatic progress message.
    - The backend enforces the rule independently of the frontend.
    """
    try:
        # ------------------------------------------------------------
        # 1. Get action
        # ------------------------------------------------------------
        action_obj = await get_action_or_404(db, action_id)

        # ------------------------------------------------------------
        # 2. Validate progress percentage
        # ------------------------------------------------------------
        if (
            progress_update.progress_percentage < 0
            or progress_update.progress_percentage > 100
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Progress percentage must be between 0 and 100",
            )

        # ------------------------------------------------------------
        # 3. Check permission
        # ------------------------------------------------------------
        is_admin = any(
            role.code in ["admin", "super_admin"]
            for role in current_user.roles
        )

        if not is_admin and not await meeting_action.can_update_progress(
            db,
            action_obj,
            current_user,
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only the meeting creator or a person implementing "
                    "this action can update its progress"
                ),
            )

        # ------------------------------------------------------------
        # 4. Resolve the incoming status
        # ------------------------------------------------------------
        status_row = None

        if progress_update.individual_status_id:
            status_row = await meeting_action._resolve_status(
                db,
                progress_update.individual_status_id,
            )

            if not status_row:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"Unknown status id: "
                        f"{progress_update.individual_status_id}"
                    ),
                )

        # ------------------------------------------------------------
        # 5. Determine current status
        # ------------------------------------------------------------
        previous_status_name = (
            action_obj.overall_status_name
            or ""
        )

        previous_status_key = normalize_action_status_name(
            previous_status_name
        )

        # If there is no stored status name, try to resolve the
        # current status ID so the comparison remains reliable.
        if not previous_status_key and action_obj.overall_status_id:
            try:
                previous_status_row = await meeting_action._resolve_status(
                    db,
                    action_obj.overall_status_id,
                )

                if previous_status_row:
                    previous_status_name = previous_status_row.name or ""
                    previous_status_key = normalize_action_status_name(
                        previous_status_name
                    )
            except Exception:
                # Do not make an otherwise valid progress update fail
                # simply because the previous status cannot be resolved.
                previous_status_key = ""

        # ------------------------------------------------------------
        # 6. Determine new status
        # ------------------------------------------------------------
        new_status_name = (
            status_row.name
            if status_row
            else previous_status_name
        )

        new_status_key = normalize_action_status_name(
            new_status_name
        )

        # ------------------------------------------------------------
        # 7. Determine whether status actually changed
        # ------------------------------------------------------------
        status_changed = False

        if status_row:
            if action_obj.overall_status_id:
                status_changed = (
                    str(action_obj.overall_status_id)
                    != str(status_row.id)
                )
            else:
                status_changed = (
                    previous_status_key != new_status_key
                )

        # ------------------------------------------------------------
        # 8. Validate mandatory remarks for status changes
        # ------------------------------------------------------------
        user_remarks = (
            progress_update.remarks.strip()
            if isinstance(progress_update.remarks, str)
            else ""
        )

        if status_changed and not user_remarks:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "Remarks are required when changing the action status. "
                    "Please describe what you have done or achieved."
                ),
            )

        # ------------------------------------------------------------
        # 9. Build the history remark
        #
        # Always preserve the progress percentage.
        # If the user supplied remarks, append them.
        # ------------------------------------------------------------
        progress_remark = (
            f"Progress updated to "
            f"{progress_update.progress_percentage}%"
        )

        if user_remarks:
            history_remark = (
                f"{progress_remark} — {user_remarks}"
            )
        else:
            history_remark = progress_remark

        # ------------------------------------------------------------
        # 10. Update action
        # ------------------------------------------------------------
        now = datetime.now(timezone.utc)

        action_obj.overall_progress_percentage = (
            progress_update.progress_percentage
        )

        if status_row:
            action_obj.overall_status_id = status_row.id
            action_obj.overall_status_name = status_row.name

        # Keep the latest progress/history remark on the action itself.
        action_obj.remarks = history_remark

        # ------------------------------------------------------------
        # 11. Mark completed / clear completion
        # ------------------------------------------------------------
        if progress_update.progress_percentage >= 100:
            if not action_obj.completed_at:
                action_obj.completed_at = now

        elif action_obj.completed_at:
            action_obj.completed_at = None

        action_obj.updated_by_id = current_user.id
        action_obj.updated_at = now

        # ------------------------------------------------------------
        # 12. Create status history entry
        # ------------------------------------------------------------
        history_entry = ActionStatusHistory(
            action_id=action_obj.id,
            individual_status_id=(
                status_row.id
                if status_row
                else None
            ),
            progress_percentage=(
                progress_update.progress_percentage
            ),
            remarks=history_remark,
            created_by_id=current_user.id,
            updated_by_id=current_user.id,
        )

        db.add(history_entry)

        # ------------------------------------------------------------
        # 13. Commit
        # ------------------------------------------------------------
        await db.commit()
        await db.refresh(action_obj)

        logger.info(
            "Action %s progress updated to %s%% by user %s "
            "(status_changed=%s, previous_status=%s, new_status=%s)",
            action_id,
            progress_update.progress_percentage,
            current_user.id,
            status_changed,
            previous_status_name or "unknown",
            new_status_name or "unchanged",
        )

        return action_obj

    except HTTPException:
        raise

    except ValueError as e:
        await db.rollback()

        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )

    except Exception as e:
        logger.error(
            "Error updating action progress %s: %s",
            action_id,
            str(e),
            exc_info=True,
        )

        await db.rollback()

        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update progress: {str(e)}",
        )


@router.post("/{action_id}/assign", response_model=MeetingActionResponse)
async def assign_action(
    action_id: UUID,
    user_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Assign action to a user."""
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)
        await ensure_can_edit_action(db, action_obj, current_user)     # Only the action's creator, the assigned user, the meeting's creator, or an admin can assign actions

        # Verify the target user exists (avoid FK violation)
        resolved_id = await resolve_implementer_user_id(db, user_id=user_id)
        if not resolved_id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"User with id {user_id} not found"
            )

        # Assign the action
        updated_action = await meeting_action.assign_action(
            db=db,
            action_id=action_id,
            assigned_to_id=resolved_id,
            assigned_by_id=current_user.id
        )

        logger.info(f"Action {action_id} assigned to user {resolved_id} by {current_user.id}")
        return updated_action

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error assigning action {action_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to assign action: {str(e)}"
        )


# ==================== ACTION COMMENT ROUTES ====================

@router.post("/{action_id}/comments", response_model=ActionCommentResponse, status_code=status.HTTP_201_CREATED)
async def add_action_comment(
    action_id: UUID,
    comment_in: ActionCommentCreate,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Add a comment to an action item."""
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)
        await ensure_can_view_action(db, action_obj, current_user)

        # Add comment
        comment = await meeting_action.add_comment(db, action_id, comment_in, current_user.id)

        logger.info(f"Comment added to action {action_id} by user {current_user.id}")
        return comment

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error adding comment to action {action_id}: {str(e)}", exc_info=True)
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to add comment: {str(e)}"
        )


@router.get("/{action_id}/comments", response_model=List[ActionCommentResponse])
async def get_action_comments(
    action_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
):
    """Get all comments for an action with pagination."""
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)
        await ensure_can_view_action(db, action_obj, current_user)

        # Get comments directly with SQLAlchemy
        query = select(ActionComment).where(
            ActionComment.action_id == action_id,
            ActionComment.is_active == True
        ).options(
            selectinload(ActionComment.created_by)
        ).order_by(
            ActionComment.created_at.desc()
        ).offset(skip).limit(limit)

        result = await db.execute(query)
        comments = result.scalars().all()

        logger.info(f"Retrieved {len(comments)} comments for action {action_id}")
        return comments

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching comments for action {action_id}: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch comments"
        )


@router.delete("/{action_id}/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_action_comment(
    action_id: UUID,
    comment_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Delete a comment from an action.
    Only the comment creator or admin can delete comments.
    """
    try:
        # Check if action exists
        await get_action_or_404(db, action_id)

        # Get the comment directly from database
        query = select(ActionComment).where(
            ActionComment.id == comment_id,
            ActionComment.is_active == True
        )
        result = await db.execute(query)
        comment = result.scalar_one_or_none()

        if not comment:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Comment with id {comment_id} not found"
            )

        # Verify comment belongs to the action
        if str(comment.action_id) != str(action_id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Comment does not belong to this action"
            )

        # Check permission - only comment creator or admin can delete
        is_admin = any(role.code in ["admin", "super_admin"] for role in current_user.roles)
        if comment.created_by_id != current_user.id and not is_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only the comment creator or admin can delete this comment"
            )

        # Soft delete the comment
        comment.is_active = False
        comment.updated_by_id = current_user.id
        comment.updated_at = datetime.now(timezone.utc)

        await db.commit()

        logger.info(f"Comment {comment_id} deleted from action {action_id} by user {current_user.id}")
        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting comment {comment_id} from action {action_id}: {str(e)}", exc_info=True)
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete comment: {str(e)}"
        )


# ==================== DELETE ACTION ====================

@router.delete("/{action_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_action(
    action_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """Delete (soft delete) an action item."""
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)

        # Check permission
        await ensure_can_edit_action(db, action_obj, current_user)

        # Soft delete
        await meeting_action.soft_delete(db, action_id, current_user.id)

        logger.info(f"Action {action_id} deleted by user {current_user.id}")
        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting action {action_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to delete action: {str(e)}"
        )


# ==================== IMPLEMENTERS ENDPOINTS ====================

@router.get("/{action_id}/implementers", response_model=List[dict])
async def get_action_implementers(
    action_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Get all implementers for an action.

    Implementers with user_id are system users; those without are external
    people (name/email/phone only) who will be linked automatically once
    they register and verify the same email address.
    """
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)
        await ensure_can_view_action(db, action_obj, current_user)

        # Get implementers
        result = await db.execute(
            select(ActionImplementer)
            .where(ActionImplementer.action_id == action_id)
            .order_by(ActionImplementer.sort_order)
        )
        implementers = result.scalars().all()

        return [serialize_implementer(imp) for imp in implementers]

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching implementers for action {action_id}: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to fetch implementers"
        )


@router.post("/{action_id}/implementers", response_model=List[dict])
async def add_action_implementers(
    action_id: UUID,
    implementers_data: List[Dict[str, Any]],
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Add or update implementers for an action.
    This will replace all existing implementers with the new list.

    Each entry may be:
      - a system user: {"user_id": "...", "name": "...", "email": "..."}
      - an external person: {"name": "...", "email": "...", "phone": "..."}

    Any id supplied by the client is validated against the users table
    first. Unknown ids (for example participant ids from the picker) are
    stored as external people with user_id = NULL rather than failing.
    """
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)            
        await ensure_can_edit_action(db, action_obj, current_user)     

        # Delete existing implementers
        await db.execute(
            delete(ActionImplementer).where(ActionImplementer.action_id == action_id)
        )

        # Build new implementers (validates ids, auto-links by email,
        # de-duplicates, and never writes a non-user id into user_id)
        new_implementers = await build_implementers(db, action_id, implementers_data)
        for implementer in new_implementers:
            db.add(implementer)

        try:
            await db.commit()
        except IntegrityError as e:
            await db.rollback()
            handle_implementer_errors(e)

        return [serialize_implementer(imp) for imp in new_implementers]

    except HTTPException:
        raise
    except ValueError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        await db.rollback()
        logger.error(f"Error adding implementers for action {action_id}: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to add implementers"
        )


@router.put("/{action_id}/implementers", response_model=List[dict])
async def update_action_implementers(
    action_id: UUID,
    implementers_data: List[Dict[str, Any]],
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Update implementers for an action (alias for POST).
    """
    return await add_action_implementers(action_id, implementers_data, db, current_user)


@router.delete("/{action_id}/implementers/{implementer_id}")
async def delete_action_implementer(
    action_id: UUID,
    implementer_id: UUID,
    db: AsyncSession = Depends(deps.get_db),
    current_user: User = Depends(deps.get_current_user),
):
    """
    Delete a specific implementer from an action.
    """
    try:
        # Check if action exists
        action_obj = await get_action_or_404(db, action_id)            
        await ensure_can_edit_action(db, action_obj, current_user)

        # Find and delete the implementer
        result = await db.execute(
            delete(ActionImplementer).where(
                ActionImplementer.id == implementer_id,
                ActionImplementer.action_id == action_id
            )
        )

        if result.rowcount == 0:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Implementer not found"
            )

        await db.commit()

        return {
            "message": "Implementer deleted successfully",
            "implementer_id": str(implementer_id),
            "action_id": str(action_id)
        }

    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(f"Error deleting implementer {implementer_id}: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete implementer"
        )