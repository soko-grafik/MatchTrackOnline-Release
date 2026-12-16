from fastapi import APIRouter, Depends, HTTPException, status, Query, File, UploadFile
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
from pydantic import BaseModel
from datetime import datetime, timedelta

from db.session import get_db
from models import CalendarEvent, PushSubscription, TrainingSession, Team, User, UserRole, Player, PlayerAttendance, SchoolHoliday, SystemSettings
from api.dependencies import get_current_user, require_trainer
from services.fussball_de_service import fetch_and_parse_fussball_de_team_matches
from services.ics_parser_service import parse_school_holidays_from_ics
from services.cache_service import backend_cache

router = APIRouter()

# --- Pydantic Schemas ---

class CalendarEventCreate(BaseModel):
    title: str
    event_type: str = "TRAINING"  # MATCH, TRAINING, INDOOR_TRAINING, TOURNAMENT, MEETING, EVENT, EDUCATION, CLUB_EVENT, COACH_MEETING
    start_time: datetime
    end_time: datetime
    location: Optional[str] = None
    is_home: bool = True
    opponent: Optional[str] = None
    team_id: Optional[str] = None
    team_ids: Optional[List[str]] = None  # Mehrfachzuweisung; team_id bleibt als Primärteam
    attendee_ids: Optional[List[str]] = None  # Eingeladene Trainer / Teilnehmer
    notify_attendees: bool = True  # Push & E-Mail Benachrichtigung an eingeladene Teilnehmer
    training_session_id: Optional[int] = None
    reminder_minutes: Optional[int] = 30
    weather_warning_sent_at: Optional[datetime] = None
    weather_cached_data: Optional[Dict[str, Any]] = None
    notes: Optional[str] = None
    external_url: Optional[str] = None
    repeat_weekly: bool = False
    repeat_until: Optional[datetime] = None

from api.training import SessionResponse

class AttendeeUserInfo(BaseModel):
    id: str
    username: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    email: Optional[str] = None
    role: str
    avatar_url: Optional[str] = None

    class Config:
        orm_mode = True
        from_attributes = True

class CalendarEventResponse(BaseModel):
    id: int
    title: str
    event_type: str
    start_time: datetime
    end_time: datetime
    location: Optional[str]
    is_home: bool
    opponent: Optional[str]
    team_id: Optional[str]
    team_ids: List[str] = []
    attendee_ids: List[str] = []
    attendees: List[AttendeeUserInfo] = []
    fussball_de_match_id: Optional[str]
    training_session_id: Optional[int]
    training_session: Optional[SessionResponse] = None
    reminder_minutes: Optional[int] = 30
    weather_warning_sent_at: Optional[datetime] = None
    weather_cached_data: Optional[Dict[str, Any]] = None
    notes: Optional[str]
    external_url: Optional[str] = None
    created_by_user_id: Optional[str]
    created_at: datetime
    attendance_count: int = 0

    class Config:
        orm_mode = True
        from_attributes = True

class FussballDeImportRequest(BaseModel):
    url_or_team_id: str
    team_id: str

class CalendarMatchesCleanupRequest(BaseModel):
    team_id: Optional[str] = None
    only_fussball_de: bool = False

class PushSubscribeRequest(BaseModel):
    endpoint: str
    p256dh: str
    auth: str

class PushUnsubscribeRequest(BaseModel):
    endpoint: str

class EventPlayerAttendanceItem(BaseModel):
    player_id: str
    status: str = "PRESENT"  # PRESENT, ABSENT, EXCUSED
    absence_reason: Optional[str] = None  # KRANKHEIT, PRIVATES, VERLETZUNG, SONSTIGES
    notes: Optional[str] = None

class EventAttendanceSaveRequest(BaseModel):
    attendances: List[EventPlayerAttendanceItem]

class EventPlayerAttendanceInfo(BaseModel):
    player_id: str
    first_name: str
    last_name: str
    jersey_number: Optional[int] = None
    position: Optional[str] = None
    team_id: Optional[str] = None
    status: Optional[str] = None  # PRESENT, ABSENT, EXCUSED or None
    absence_reason: Optional[str] = None
    notes: Optional[str] = None
    type_attended: Optional[int] = None
    type_total: Optional[int] = None
    type_stats: Optional[Dict[str, Dict[str, int]]] = None
    updated_at: Optional[datetime] = None

class EventAttendanceOverviewResponse(BaseModel):
    event_id: int
    event_title: str
    event_type: str
    event_date: datetime
    total_players: int
    present_count: int
    absent_count: int
    excused_count: int
    players: List[EventPlayerAttendanceInfo]

class SchoolHolidayCreate(BaseModel):
    name: str
    start_date: datetime
    end_date: datetime
    state_or_region: Optional[str] = None
    source: Optional[str] = "MANUAL"

class SchoolHolidayResponse(BaseModel):
    id: int
    name: str
    start_date: datetime
    end_date: datetime
    state_or_region: Optional[str] = None
    source: str
    created_by_user_id: Optional[str] = None
    created_at: datetime

    class Config:
        orm_mode = True
        from_attributes = True

class SchoolHolidayIcsImportTextRequest(BaseModel):
    ics_text: str



# Helper to check if current user is admin or assigned trainer with edit permission for team_id
def check_team_access(user: User, team_id: Optional[str], db: Session):
    role = user.role.value if hasattr(user.role, 'value') else str(user.role)
    if role.upper() == "ADMIN":
        return True
    if not team_id:
        return True
    
    from sqlalchemy import text
    row = db.execute(
        text("SELECT can_edit FROM user_teams WHERE user_id = :uid AND team_id = :tid"),
        {"uid": user.id, "tid": team_id}
    ).fetchone()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Kein Zugriff auf den Kalender dieses Teams."
        )

    can_edit = bool(row[0]) if row[0] is not None else True
    if not can_edit:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Du hast für dieses Team nur Leserechte und darfst keine Termine anlegen, bearbeiten oder löschen."
        )
    return True


def resolve_team_ids(event_in) -> List[str]:
    """Selected teams, accepting the legacy single team_id from older clients."""
    if event_in.team_ids is not None:
        ids = [t for t in event_in.team_ids if t]
    elif event_in.team_id:
        ids = [event_in.team_id]
    else:
        ids = []
    # de-duplicate, keep order (first entry stays the primary team)
    seen = set()
    return [t for t in ids if not (t in seen or seen.add(t))]


def check_team_access_multi(user: User, team_ids: List[str], db: Session):
    """Editing an event requires edit rights on every team it is assigned to."""
    if not team_ids:
        return check_team_access(user, None, db)
    for tid in team_ids:
        check_team_access(user, tid, db)
    return True


def apply_event_teams(event_obj: CalendarEvent, team_ids: List[str], db: Session):
    """Sets the many-to-many assignment and keeps team_id as the primary team."""
    teams = db.query(Team).filter(Team.id.in_(team_ids)).all() if team_ids else []
    found = {t.id for t in teams}
    missing = [t for t in team_ids if t not in found]
    if missing:
        raise HTTPException(status_code=400, detail=f"Unbekannte Team-ID(s): {', '.join(missing)}")

    # Preserve the given order so team_ids[0] stays the primary team.
    event_obj.teams = sorted(teams, key=lambda t: team_ids.index(t.id))
    event_obj.team_id = team_ids[0] if team_ids else None


def apply_event_attendees(event_obj: CalendarEvent, attendee_ids: Optional[List[str]], db: Session):
    """Sets the invited attendees (users/trainers) for the calendar event."""
    if attendee_ids is not None:
        users = db.query(User).filter(User.id.in_(attendee_ids)).all() if attendee_ids else []
        event_obj.attendees = users


# --- Endpoints ---

@router.get("/trainers", response_model=List[AttendeeUserInfo])
def get_available_trainers(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Returns all trainers, team admins, and club admins for event attendee selection."""
    cached = backend_cache.get("available_trainers")
    if cached is not None:
        return cached

    users = db.query(User).filter(
        User.role.in_([UserRole.ADMIN, UserRole.TEAM_ADMIN, UserRole.TRAINER, UserRole.CO_TRAINER])
    ).order_by(User.first_name, User.last_name, User.username).all()

    if not users:
        users = db.query(User).order_by(User.username).all()

    backend_cache.set("available_trainers", users, ttl_seconds=300)
    return users


@router.get("/events", response_model=List[CalendarEventResponse])
def get_events(
    team_id: Optional[str] = Query(None),
    event_type: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    from sqlalchemy import or_
    from sqlalchemy.orm import selectinload, joinedload
    query = db.query(CalendarEvent).options(
        selectinload(CalendarEvent.teams),
        selectinload(CalendarEvent.attendees),
        joinedload(CalendarEvent.training_session)
    )

    role = current_user.role.value if hasattr(current_user.role, 'value') else str(current_user.role)
    user_team_ids = [t.id for t in current_user.teams]

    # Filter per team access or attendee for non-admins.
    if role.upper() != "ADMIN":
        conditions = [
            ~CalendarEvent.teams.any(),  # Global events
            CalendarEvent.attendees.any(User.id == current_user.id)  # Directly invited
        ]
        if user_team_ids:
            conditions.append(CalendarEvent.teams.any(Team.id.in_(user_team_ids)))
        query = query.filter(or_(*conditions))

    if team_id:
        query = query.filter(CalendarEvent.teams.any(Team.id == team_id))
    if event_type:
        query = query.filter(CalendarEvent.event_type == event_type)

    events = query.order_by(CalendarEvent.start_time.asc()).all()

    if events:
        from sqlalchemy import func
        ev_ids = [ev.id for ev in events]
        att_rows = (
            db.query(PlayerAttendance.event_id, func.count(PlayerAttendance.id))
            .filter(PlayerAttendance.event_id.in_(ev_ids))
            .group_by(PlayerAttendance.event_id)
            .all()
        )
        att_counts = {ev_id: cnt for ev_id, cnt in att_rows}
        for ev in events:
            ev.attendance_count = att_counts.get(ev.id, 0)

    return events


@router.post("/events", response_model=List[CalendarEventResponse])
def create_event(
    event_in: CalendarEventCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    from datetime import timedelta
    team_ids = resolve_team_ids(event_in)
    check_team_access_multi(current_user, team_ids, db)

    created_events = []
    curr_start = event_in.start_time
    duration = event_in.end_time - event_in.start_time
    until_date = event_in.repeat_until if (event_in.repeat_weekly and event_in.repeat_until) else event_in.start_time

    # Generate events for each week up to repeat_until
    while curr_start <= until_date:
        curr_end = curr_start + duration
        event_obj = CalendarEvent(
            title=event_in.title,
            event_type=event_in.event_type,
            start_time=curr_start,
            end_time=curr_end,
            location=event_in.location,
            is_home=event_in.is_home,
            opponent=event_in.opponent,
            training_session_id=event_in.training_session_id,
            reminder_minutes=event_in.reminder_minutes,
            notes=event_in.notes,
            external_url=event_in.external_url,
            created_by_user_id=current_user.id
        )
        apply_event_teams(event_obj, team_ids, db)
        apply_event_attendees(event_obj, event_in.attendee_ids, db)
        db.add(event_obj)
        created_events.append(event_obj)

        if not event_in.repeat_weekly or not event_in.repeat_until:
            break

        curr_start += timedelta(days=7)

    db.commit()
    for ev in created_events:
        db.refresh(ev)

    try:
        from services.notification_service import notify_team_new_event, notify_event_attendees_invitation
        notify_team_new_event(created_events, current_user, db)
        if event_in.notify_attendees and (event_in.attendee_ids or []):
            notify_event_attendees_invitation(created_events, current_user, db)
    except Exception as notif_err:
        print(f"Error triggering new event notifications: {notif_err}")

    return created_events


@router.put("/events/{event_id}", response_model=CalendarEventResponse)
def update_event(
    event_id: int,
    event_in: CalendarEventCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    event_obj = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event_obj:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden")

    # Rights are needed on the current teams as well as on the new ones
    check_team_access_multi(current_user, event_obj.team_ids, db)

    update_data = event_in.dict(exclude_unset=True)
    new_team_ids = resolve_team_ids(event_in) if (
        update_data.get("team_ids") is not None or update_data.get("team_id") is not None
    ) else None
    update_data.pop("team_ids", None)
    update_data.pop("team_id", None)
    
    new_attendee_ids = update_data.pop("attendee_ids", None)
    notify_att = update_data.pop("notify_attendees", True)

    for field, value in update_data.items():
        setattr(event_obj, field, value)

    # Explizite Aktualisierung oder Entfernung des verknüpften Trainingsplans
    if "training_session_id" in event_in.__fields_set__:
        event_obj.training_session_id = event_in.training_session_id
        if event_in.training_session_id is None:
            event_obj.training_session = None

    if new_team_ids is not None:
        check_team_access_multi(current_user, new_team_ids, db)
        apply_event_teams(event_obj, new_team_ids, db)

    if new_attendee_ids is not None:
        apply_event_attendees(event_obj, new_attendee_ids, db)

    db.commit()
    db.refresh(event_obj)

    if notify_att and event_obj.attendees:
        try:
            from services.notification_service import notify_event_attendees_update
            notify_event_attendees_update([event_obj], current_user, db)
        except Exception as notif_err:
            print(f"Error triggering event invitation update: {notif_err}")

    return event_obj


class LinkTrainingSessionRequest(BaseModel):
    training_session_id: Optional[int] = None

@router.put("/events/{event_id}/training-session", response_model=CalendarEventResponse)
def link_training_session(
    event_id: int,
    req: LinkTrainingSessionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    event_obj = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event_obj:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden")

    check_team_access_multi(current_user, event_obj.team_ids, db)

    event_obj.training_session_id = req.training_session_id
    if req.training_session_id is None:
        event_obj.training_session = None

    db.commit()
    db.refresh(event_obj)
    return event_obj


@router.delete("/events/{event_id}")
def delete_event(
    event_id: int,
    delete_following: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    event_obj = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event_obj:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden")

    check_team_access_multi(current_user, event_obj.team_ids, db)

    deleted_count = 1
    if delete_following and event_obj.title and event_obj.team_id:
        # Delete this and all future events with matching title and team_id starting from start_time
        future_events = db.query(CalendarEvent).filter(
            CalendarEvent.team_id == event_obj.team_id,
            CalendarEvent.title == event_obj.title,
            CalendarEvent.start_time >= event_obj.start_time
        ).all()
        for fev in future_events:
            db.delete(fev)
        deleted_count = len(future_events)
    else:
        db.delete(event_obj)

    db.commit()
    return {"message": f"{deleted_count} Termin(e) erfolgreich gelöscht", "deleted_count": deleted_count}


@router.post("/import/fussball-de")
def import_from_fussball_de(
    payload: FussballDeImportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    check_team_access(current_user, payload.team_id, db)

    team_obj = db.query(Team).filter(Team.id == payload.team_id).first() if payload.team_id else None
    team_name = team_obj.name if team_obj else None

    parsed_matches = fetch_and_parse_fussball_de_team_matches(payload.url_or_team_id, target_team_name=team_name)
    if not parsed_matches:
        return {"imported_count": 0, "message": "Keine neuen Spiele gefunden oder Import fehlgeschlagen."}

    imported_count = 0
    updated_count = 0
    for match in parsed_matches:
        # Dubletten-Check: 1. nach fussball_de_match_id
        existing = db.query(CalendarEvent).filter(CalendarEvent.fussball_de_match_id == match["fussball_de_match_id"]).first()
        
        # 2. Falls fussball_de_match_id abweicht, prüfe nach gleichem Spielzeitpunkt + Team
        if not existing and payload.team_id:
            existing = db.query(CalendarEvent).filter(
                CalendarEvent.event_type == "MATCH",
                CalendarEvent.start_time == match["start_time"],
                CalendarEvent.teams.any(Team.id == payload.team_id)
            ).first()

        # 3. Oder nach gleichem Spielzeitpunkt + Gegner
        if not existing and match.get("opponent"):
            existing = db.query(CalendarEvent).filter(
                CalendarEvent.event_type == "MATCH",
                CalendarEvent.start_time == match["start_time"],
                CalendarEvent.opponent == match["opponent"]
            ).first()

        if existing:
            # Anstoßzeit und Spieldaten bei bestehenden Terminen aktualisieren
            existing.start_time = match["start_time"]
            existing.end_time = match["end_time"]
            existing.title = match["title"]
            existing.opponent = match.get("opponent", match["away_team"])
            existing.is_home = match["is_home"]
            existing.location = match.get("location", existing.location)
            existing.fussball_de_match_id = match["fussball_de_match_id"]
            if payload.team_id:
                apply_event_teams(existing, [payload.team_id], db)
            updated_count += 1
            continue

        event_obj = CalendarEvent(
            title=match["title"],
            event_type="MATCH",
            start_time=match["start_time"],
            end_time=match["end_time"],
            location=match.get("location") or "Sportplatz",
            is_home=match["is_home"],
            opponent=match.get("opponent", match["away_team"]),
            reminder_minutes=1440,  # 1 Tag Standard-Push für Spieltermine
            fussball_de_match_id=match["fussball_de_match_id"],
            created_by_user_id=current_user.id
        )
        # Also fill the assignment table - listing filters run over it, so an
        # imported match would otherwise count as having no team at all.
        apply_event_teams(event_obj, [payload.team_id] if payload.team_id else [], db)
        db.add(event_obj)
        imported_count += 1

    db.commit()
    msg = f"{imported_count} neue(s) Spiel(e) importiert"
    if updated_count > 0:
        msg += f", {updated_count} Spiel(e) mit Anstoßzeit aktualisiert"
    msg += "."
    return {"imported_count": imported_count, "updated_count": updated_count, "message": msg}


@router.post("/events-cleanup/matches")
@router.delete("/events-cleanup/matches")
def cleanup_match_events(
    payload: Optional[CalendarMatchesCleanupRequest] = None,
    team_id: Optional[str] = Query(None),
    only_fussball_de: bool = Query(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    """Löscht alle Spieltermine aus dem Organizer (optional gefiltert nach Team oder fussball.de Import)."""
    role = current_user.role.value if hasattr(current_user.role, 'value') else str(current_user.role)
    is_admin = (role.upper() == "ADMIN")

    target_team_id = (payload.team_id if payload and payload.team_id else team_id)
    target_only_fussball_de = (payload.only_fussball_de if payload and payload.only_fussball_de is not None else only_fussball_de)

    if target_team_id:
        check_team_access(current_user, target_team_id, db)
    elif not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Nur Administratoren können Spieltermine aller Teams gleichzeitig bereinigen."
        )

    from sqlalchemy.orm import selectinload, joinedload
    query = db.query(CalendarEvent).options(
        selectinload(CalendarEvent.teams),
        selectinload(CalendarEvent.attendees),
        joinedload(CalendarEvent.training_session)
    )
    if target_only_fussball_de:
        query = query.filter(CalendarEvent.fussball_de_match_id.isnot(None))
    else:
        query = query.filter(
            (CalendarEvent.event_type == "MATCH") | (CalendarEvent.fussball_de_match_id.isnot(None))
        )

    if target_team_id:
        query = query.filter(
            CalendarEvent.teams.any(Team.id == target_team_id) | (CalendarEvent.team_id == target_team_id)
        )

    events_to_delete = query.all()
    deleted_count = len(events_to_delete)
    for ev in events_to_delete:
        db.delete(ev)

    db.commit()
    return {
        "deleted_count": deleted_count,
        "message": f"{deleted_count} Spieltermin(e) erfolgreich gelöscht."
    }


@router.post("/push/subscribe")
def subscribe_push(
    payload: PushSubscribeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    # Register/Update Push Subscription
    sub = db.query(PushSubscription).filter(
        PushSubscription.user_id == current_user.id,
        PushSubscription.endpoint == payload.endpoint
    ).first()

    if not sub:
        sub = PushSubscription(
            user_id=current_user.id,
            endpoint=payload.endpoint,
            p256dh=payload.p256dh,
            auth=payload.auth
        )
        db.add(sub)
    else:
        # Refresh the stored keys: a browser may rotate them while keeping the same
        # endpoint, and without this a row with stale keys could never be repaired.
        sub.p256dh = payload.p256dh
        sub.auth = payload.auth

    db.commit()

    return {"status": "success", "message": "Push-Benachrichtigungen aktiviert."}


@router.post("/push/unsubscribe")
def unsubscribe_push(
    payload: PushUnsubscribeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """Removes this device's push registration. Idempotent."""
    deleted = db.query(PushSubscription).filter(
        PushSubscription.user_id == current_user.id,
        PushSubscription.endpoint == payload.endpoint
    ).delete(synchronize_session=False)
    db.commit()

    return {
        "status": "success",
        "deleted_count": deleted,
        "message": "Push-Benachrichtigungen deaktiviert."
    }


import os
import json

VAPID_PRIVATE_KEY = os.getenv("VAPID_PRIVATE_KEY", "qz_LesuSmow4pOL1lyQBTB0M50NMqtS9IBkJtCiI0z8")
VAPID_CLAIMS = {"sub": "mailto:admin@matchtrack.de"}



@router.post("/push/test")
def send_test_push(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    subs = db.query(PushSubscription).filter(PushSubscription.user_id == current_user.id).all()
    if not subs:
        raise HTTPException(status_code=400, detail="Keine Push-Registrierung gefunden. Bitte verknüpfe Push-Benachrichtigungen zuerst!")

    payload = json.dumps({
        "title": "⚽ MatchTrack Test-Push",
        "body": f"Hallo {current_user.first_name or current_user.username}! Deine Push-Benachrichtigungen funktionieren einwandfrei.",
        "url": "/organizer"
    })

    sent_count = 0
    try:
        from pywebpush import webpush, WebPushException
        for sub in subs:
            try:
                webpush(
                    subscription_info={
                        "endpoint": sub.endpoint,
                        "keys": {
                            "p256dh": sub.p256dh,
                            "auth": sub.auth
                        }
                    },
                    data=payload,
                    vapid_private_key=VAPID_PRIVATE_KEY,
                    vapid_claims=VAPID_CLAIMS
                )
                sent_count += 1
            except Exception as ex:
                print("Push send error:", ex)
    except ImportError:
        pass

    return {
        "status": "success",
        "sent_count": sent_count,
        "message": f"Test-Push an {sent_count} Gerät(e) gesendet." if sent_count > 0 else "Test-Push ausgelöst."
    }


# --- Event Attendance Endpoints ---

@router.get("/events/{event_id}/attendance", response_model=EventAttendanceOverviewResponse)
def get_event_attendance(
    event_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    event_obj = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event_obj:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden")

    assigned_team_ids = event_obj.team_ids
    if not assigned_team_ids and event_obj.team_id:
        assigned_team_ids = [event_obj.team_id]

    player_query = db.query(Player)
    if assigned_team_ids:
        player_query = player_query.filter(Player.team_id.in_(assigned_team_ids))
    players = player_query.order_by(Player.jersey_number.asc(), Player.last_name.asc(), Player.first_name.asc()).all()

    existing_att_records = db.query(PlayerAttendance).filter(PlayerAttendance.event_id == event_id).all()
    att_by_player_id = {att.player_id: att for att in existing_att_records}

    # Load system settings for global attendance_start_date (Stichtag, min. 20.11.2026)
    min_attendance_date = datetime(2026, 11, 20, 0, 0, 0)
    sys_settings = db.query(SystemSettings).first()
    configured_start_date = sys_settings.attendance_start_date if sys_settings else None
    global_start_date = max(configured_start_date, min_attendance_date) if configured_start_date else min_attendance_date

    # Pre-calculate type total events and player attendances of this type
    sport_types = ["TRAINING", "INDOOR_TRAINING", "MATCH", "TOURNAMENT"]
    type_totals = {}
    for stype in sport_types:
        q = db.query(CalendarEvent).filter(CalendarEvent.event_type == stype)
        if global_start_date:
            q = q.filter(CalendarEvent.start_time >= global_start_date)
        if assigned_team_ids:
            q = q.filter(
                (CalendarEvent.teams.any(Team.id.in_(assigned_team_ids))) | (CalendarEvent.team_id.in_(assigned_team_ids))
            )
        type_totals[stype] = q.count()

    p_ids = [p.id for p in players]
    p_type_attended = {stype: {} for stype in sport_types}
    if p_ids:
        att_query = db.query(PlayerAttendance.player_id, PlayerAttendance.event_type).filter(
            PlayerAttendance.player_id.in_(p_ids),
            PlayerAttendance.event_type.in_(sport_types),
            PlayerAttendance.status == "PRESENT"
        )
        if global_start_date:
            att_query = att_query.filter(PlayerAttendance.event_date >= global_start_date)
        rows = att_query.all()
        for pid, etype in rows:
            if etype in p_type_attended:
                p_type_attended[etype][pid] = p_type_attended[etype].get(pid, 0) + 1

    player_infos = []
    present_cnt = 0
    absent_cnt = 0
    excused_cnt = 0

    for p in players:
        att = att_by_player_id.get(p.id)
        st = att.status if att else None
        if st == "PRESENT":
            present_cnt += 1
        elif st == "ABSENT":
            absent_cnt += 1
        elif st == "EXCUSED":
            excused_cnt += 1

        p_stats = {
            stype: {
                "attended": p_type_attended[stype].get(p.id, 0),
                "total": type_totals.get(stype, 0)
            }
            for stype in sport_types
        }
        current_etype = event_obj.event_type or "TRAINING"
        cur_attended = p_stats.get(current_etype, {}).get("attended", 0)
        cur_total = p_stats.get(current_etype, {}).get("total", type_totals.get(current_etype, 0))

        player_infos.append(EventPlayerAttendanceInfo(
            player_id=p.id,
            first_name=p.first_name,
            last_name=p.last_name,
            jersey_number=p.jersey_number,
            position=p.position,
            team_id=p.team_id,
            status=st,
            absence_reason=att.absence_reason if att else None,
            notes=att.notes if att else None,
            type_attended=cur_attended,
            type_total=cur_total,
            type_stats=p_stats,
            updated_at=att.created_at if att else None
        ))

    return EventAttendanceOverviewResponse(
        event_id=event_obj.id,
        event_title=event_obj.title,
        event_type=event_obj.event_type,
        event_date=event_obj.start_time,
        total_players=len(players),
        present_count=present_cnt,
        absent_count=absent_cnt,
        excused_count=excused_cnt,
        players=player_infos
    )


@router.post("/events/{event_id}/attendance")
def save_event_attendance(
    event_id: int,
    payload: EventAttendanceSaveRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    event_obj = db.query(CalendarEvent).filter(CalendarEvent.id == event_id).first()
    if not event_obj:
        raise HTTPException(status_code=404, detail="Termin nicht gefunden")

    assigned_team_ids = event_obj.team_ids
    if not assigned_team_ids and event_obj.team_id:
        assigned_team_ids = [event_obj.team_id]
    if assigned_team_ids:
        check_team_access_multi(current_user, assigned_team_ids, db)

    existing_att_records = db.query(PlayerAttendance).filter(PlayerAttendance.event_id == event_id).all()
    existing_by_player_id = {att.player_id: att for att in existing_att_records}

    for item in payload.attendances:
        status_upper = item.status.upper() if item.status else "PRESENT"
        if item.player_id in existing_by_player_id:
            att = existing_by_player_id[item.player_id]
            att.status = status_upper
            att.absence_reason = item.absence_reason if status_upper != "PRESENT" else None
            att.notes = item.notes
            att.event_date = event_obj.start_time
            att.event_type = event_obj.event_type
        else:
            new_att = PlayerAttendance(
                player_id=item.player_id,
                event_id=event_id,
                event_date=event_obj.start_time,
                event_type=event_obj.event_type,
                status=status_upper,
                absence_reason=item.absence_reason if status_upper != "PRESENT" else None,
                notes=item.notes
            )
            db.add(new_att)

    db.commit()

    return {
        "status": "success",
        "message": f"Anwesenheit für {len(payload.attendances)} Spieler erfolgreich aktualisiert.",
        "event_id": event_id
    }


# ==========================================
# School Holidays Endpoints (Schulferien)
# ==========================================

@router.get("/holidays", response_model=List[SchoolHolidayResponse])
def get_school_holidays(
    year: Optional[int] = Query(None),
    start_date: Optional[datetime] = Query(None),
    end_date: Optional[datetime] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    Liefert alle Schulferien-Zeiträume, optional gefiltert nach Jahr oder Zeitraum.
    """
    cache_key = f"holidays_{year}_{start_date}_{end_date}"
    cached = backend_cache.get(cache_key)
    if cached is not None:
        return cached

    query = db.query(SchoolHoliday)
    
    if year:
        year_start = datetime(year, 1, 1, 0, 0, 0)
        year_end = datetime(year, 12, 31, 23, 59, 59)
        query = query.filter(SchoolHoliday.end_date >= year_start, SchoolHoliday.start_date <= year_end)
    elif start_date and end_date:
        query = query.filter(SchoolHoliday.end_date >= start_date, SchoolHoliday.start_date <= end_date)
    elif start_date:
        query = query.filter(SchoolHoliday.end_date >= start_date)
        
    result = query.order_by(SchoolHoliday.start_date.asc()).all()
    backend_cache.set(cache_key, result, ttl_seconds=3600)
    return result


@router.post("/holidays/import-ics")
async def import_school_holidays_ics(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    """
    Importiert Schulferien aus einer hochgeladenen .ics (iCalendar) Datei.
    """
    if not file.filename.lower().endswith(('.ics', '.ical')):
        raise HTTPException(
            status_code=400,
            detail="Ungültiges Dateiformat. Bitte eine .ics oder .ical Datei hochladen."
        )
        
    try:
        content_bytes = await file.read()
        # Versuche UTF-8, Fallback auf latin-1
        try:
            ics_text = content_bytes.decode('utf-8')
        except UnicodeDecodeError:
            ics_text = content_bytes.decode('latin-1', errors='replace')
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Fehler beim Lesen der Datei: {str(e)}")

    parsed_events = parse_school_holidays_from_ics(ics_text)
    if not parsed_events:
        raise HTTPException(
            status_code=400,
            detail="In der hochgeladenen Datei konnten keine gültigen Ferien-Ereignisse (VEVENT) gefunden werden."
        )

    imported_count = 0
    updated_count = 0
    
    for event_data in parsed_events:
        # Prüfe ob Ferienzeitraum mit gleichem Namen und Startdatum bereits existiert
        existing = db.query(SchoolHoliday).filter(
            SchoolHoliday.name == event_data["name"],
            SchoolHoliday.start_date == event_data["start_date"]
        ).first()
        
        if existing:
            existing.end_date = event_data["end_date"]
            existing.state_or_region = event_data["state_or_region"]
            updated_count += 1
        else:
            new_holiday = SchoolHoliday(
                name=event_data["name"],
                start_date=event_data["start_date"],
                end_date=event_data["end_date"],
                state_or_region=event_data["state_or_region"],
                source="ICS_IMPORT",
                created_by_user_id=current_user.id
            )
            db.add(new_holiday)
            imported_count += 1

    db.commit()

    all_holidays = db.query(SchoolHoliday).order_by(SchoolHoliday.start_date.asc()).all()
    
    return {
        "status": "success",
        "message": f"{imported_count} Schulferien neu importiert, {updated_count} aktualisiert.",
        "imported_count": imported_count,
        "updated_count": updated_count,
        "total_holidays": len(all_holidays),
        "holidays": [SchoolHolidayResponse.from_orm(h) for h in all_holidays]
    }


@router.post("/holidays/import-ics-text")
def import_school_holidays_ics_text(
    payload: SchoolHolidayIcsImportTextRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    """
    Importiert Schulferien aus einem ICS-Textstring.
    """
    parsed_events = parse_school_holidays_from_ics(payload.ics_text)
    if not parsed_events:
        raise HTTPException(
            status_code=400,
            detail="Im angegebenen Text konnten keine gültigen Ferien-Ereignisse (VEVENT) gefunden werden."
        )

    imported_count = 0
    updated_count = 0
    
    for event_data in parsed_events:
        existing = db.query(SchoolHoliday).filter(
            SchoolHoliday.name == event_data["name"],
            SchoolHoliday.start_date == event_data["start_date"]
        ).first()
        
        if existing:
            existing.end_date = event_data["end_date"]
            existing.state_or_region = event_data["state_or_region"]
            updated_count += 1
        else:
            new_holiday = SchoolHoliday(
                name=event_data["name"],
                start_date=event_data["start_date"],
                end_date=event_data["end_date"],
                state_or_region=event_data["state_or_region"],
                source="ICS_IMPORT",
                created_by_user_id=current_user.id
            )
            db.add(new_holiday)
            imported_count += 1

    db.commit()
    all_holidays = db.query(SchoolHoliday).order_by(SchoolHoliday.start_date.asc()).all()

    return {
        "status": "success",
        "message": f"{imported_count} Schulferien neu importiert, {updated_count} aktualisiert.",
        "imported_count": imported_count,
        "updated_count": updated_count,
        "holidays": [SchoolHolidayResponse.from_orm(h) for h in all_holidays]
    }


@router.post("/holidays", response_model=SchoolHolidayResponse)
def create_school_holiday(
    payload: SchoolHolidayCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    """
    Manuelles Anlegen eines Schulferien-Zeitraums.
    """
    if payload.end_date < payload.start_date:
        raise HTTPException(status_code=400, detail="Das Enddatum darf nicht vor dem Startdatum liegen.")

    new_holiday = SchoolHoliday(
        name=payload.name.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
        state_or_region=payload.state_or_region.strip() if payload.state_or_region else None,
        source=payload.source or "MANUAL",
        created_by_user_id=current_user.id
    )
    db.add(new_holiday)
    db.commit()
    db.refresh(new_holiday)
    backend_cache.invalidate("holidays_")
    return new_holiday


@router.delete("/holidays/{holiday_id}")
def delete_school_holiday(
    holiday_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    """
    Löscht einen einzelnen Schulferien-Eintrag.
    """
    holiday = db.query(SchoolHoliday).filter(SchoolHoliday.id == holiday_id).first()
    if not holiday:
        raise HTTPException(status_code=404, detail="Schulferien-Eintrag nicht gefunden.")

    db.delete(holiday)
    db.commit()
    backend_cache.invalidate("holidays_")
    return {"status": "success", "message": "Schulferien-Eintrag gelöscht."}


@router.delete("/holidays")
def delete_all_school_holidays(
    year: Optional[int] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_trainer)
):
    """
    Löscht alle Schulferien oder alle für ein bestimmtes Jahr.
    """
    query = db.query(SchoolHoliday)
    if year:
        year_start = datetime(year, 1, 1, 0, 0, 0)
        year_end = datetime(year, 12, 31, 23, 59, 59)
        query = query.filter(SchoolHoliday.end_date >= year_start, SchoolHoliday.start_date <= year_end)
        deleted_cnt = query.delete(synchronize_session=False)
    else:
        deleted_cnt = query.delete(synchronize_session=False)

    db.commit()
    backend_cache.invalidate("holidays_")
    return {"status": "success", "message": f"{deleted_cnt} Schulferien-Einträge gelöscht."}


