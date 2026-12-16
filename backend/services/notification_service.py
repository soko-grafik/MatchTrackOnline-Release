import smtplib
from email.mime.text import MIMEText
from sqlalchemy.orm import Session
from models import Match, Subscription, User, MatchEvent, UserRole
import os

def get_smtp_config(db: Session = None, custom_cfg: dict = None):
    if custom_cfg and custom_cfg.get("smtp_host"):
        return {
            "enabled": custom_cfg.get("smtp_enabled", True),
            "server": custom_cfg.get("smtp_host"),
            "port": int(custom_cfg.get("smtp_port") or 587),
            "user": custom_cfg.get("smtp_user"),
            "password": custom_cfg.get("smtp_password"),
            "sender": custom_cfg.get("smtp_sender_email") or "noreply@matchtrack.de",
            "sender_name": custom_cfg.get("smtp_sender_name") or "MatchTracker Online",
            "use_tls": custom_cfg.get("smtp_use_tls", True)
        }

    if db:
        try:
            from models import SystemSettings
            settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
            if settings and settings.smtp_enabled:
                return {
                    "enabled": settings.smtp_enabled,
                    "server": settings.smtp_host,
                    "port": settings.smtp_port or 587,
                    "user": settings.smtp_user,
                    "password": settings.smtp_password,
                    "sender": settings.smtp_sender_email or "noreply@matchtrack.de",
                    "sender_name": getattr(settings, "smtp_sender_name", "MatchTracker Online") or "MatchTracker Online",
                    "use_tls": settings.smtp_use_tls
                }
        except Exception as e:
            print(f"Error fetching SMTP config from DB: {e}")

    server = os.environ.get("SMTP_SERVER")
    user = os.environ.get("SMTP_USER")
    return {
        "enabled": bool(server and user),
        "server": server,
        "port": int(os.environ.get("SMTP_PORT", "587")),
        "user": user,
        "password": os.environ.get("SMTP_PASSWORD"),
        "sender": os.environ.get("SENDER_EMAIL", "noreply@matchtrack.de"),
        "sender_name": "MatchTracker Online",
        "use_tls": True
    }

def send_email(to_email: str, subject: str, body: str, db: Session = None, custom_cfg: dict = None):
    cfg = get_smtp_config(db, custom_cfg)

    if not cfg["enabled"]:
        raise ValueError("SMTP-Versand ist in den Einstellungen deaktiviert.")
    if not cfg["server"]:
        raise ValueError("SMTP Host ist nicht konfiguriert.")
    if not cfg["user"]:
        raise ValueError("SMTP Benutzername ist nicht konfiguriert.")

    from email.utils import formataddr
    msg = MIMEText(body)
    msg['Subject'] = subject
    msg['From'] = formataddr((cfg.get("sender_name", "MatchTracker Online"), cfg["sender"]))
    msg['To'] = to_email

    try:
        if cfg["port"] == 465 or not cfg["use_tls"]:
            server_class = smtplib.SMTP_SSL if cfg["port"] == 465 else smtplib.SMTP
        else:
            server_class = smtplib.SMTP

        with server_class(cfg["server"], cfg["port"], timeout=10) as server:
            if cfg["port"] != 465 and cfg["use_tls"]:
                server.starttls()
            if cfg["user"] and cfg["password"]:
                server.login(cfg["user"], cfg["password"])
            server.send_message(msg)
        print(f"Email sent successfully to {to_email}")
    except Exception as e:
        print(f"CRITICAL: Failed to send email to {to_email}: {e}")
        raise RuntimeError(f"SMTP Fehler beim Senden an {to_email}: {str(e)}")

def notify_subscribers(match_id: str, action: str, event: MatchEvent, db: Session):
    try:
        print(f"DEBUG: notify_subscribers called for match {match_id}")
        match = db.query(Match).filter(Match.id == match_id).first()
        if not match:
            print(f"DEBUG: Match {match_id} not found")
            return

        # Find all subscribers
        subscriptions = db.query(Subscription).filter(Subscription.match_id == match_id).all()
        print(f"DEBUG: Found {len(subscriptions)} subscriptions for match {match_id}")
        if not subscriptions:
            return

        subject = f"MatchTracker: Update in {match.name or match_id}"
        event_desc = "Neue Zeichnung/Kommentar" if action == "created" else "Aktualisierte Zeichnung/Kommentar"
        video_sec = (event.video_time_ms // 1000) if (event and event.video_time_ms is not None) else 0

        body = f"""Hallo,

es gibt eine Aktualisierung im Spiel '{match.name or match_id}'.

Aktion: {event_desc}
Zeitstempel im Video: {video_sec}s

Link zum Match: https://matchtrack.de/matches?id={match_id}

Dein MatchTracker Team
"""

        for sub in subscriptions:
            user = sub.user
            if user and user.email:
                print(f"DEBUG: Sending notification to user {user.username} ({user.email})")
                send_email(user.email, subject, body)
            else:
                print(f"DEBUG: Subscription {sub.id} has no valid user or email")
    except Exception as err:
        print(f"Error in notify_subscribers: {err}")

def notify_admin_new_registration(new_user: User, db: Session):
    print(f"DEBUG: notify_admin_new_registration for {new_user.username}")
    # Find all admins
    admins = db.query(User).filter(User.role == UserRole.ADMIN).all()

    subject = f"🔔 Neue Registrierung: {new_user.username}"
    body = f"""Hallo Admin,

ein neuer Benutzer hat sich registriert und wartet auf deine Freischaltung:

• Benutzername: {new_user.username}
• E-Mail: {new_user.email}
• Name: {new_user.first_name or ''} {new_user.last_name or ''}

Du kannst den Benutzer im Admin-Dashboard direkt freischalten:
https://matchtrack.de/admin/users

Dein MatchTracker System
"""
    # 1. Send E-Mail to all Admins (passing db so SystemSettings SMTP configuration is used)
    for admin in admins:
        if admin.email:
            try:
                send_email(admin.email, subject, body, db=db)
            except Exception as e:
                print(f"Error sending registration email to admin {admin.username}: {e}")

    # 2. Send Web Push Notification to all Admins who enabled Push
    try:
        from models import PushSubscription
        import json
        import os

        admin_ids = [a.id for a in admins]
        push_subs = db.query(PushSubscription).filter(PushSubscription.user_id.in_(admin_ids)).all()

        if push_subs:
            push_payload = json.dumps({
                "title": "👤 Neue Benutzer-Registrierung",
                "body": f"{new_user.username} ({new_user.email}) wartet auf deine Freischaltung.",
                "url": "/admin/users"
            })

            # Must stay in sync with the frontend's NEXT_PUBLIC_VAPID_PUBLIC_KEY,
            # otherwise the push service rejects the request with 403.
            vapid_private_key = os.getenv("VAPID_PRIVATE_KEY", "qz_LesuSmow4pOL1lyQBTB0M50NMqtS9IBkJtCiI0z8")
            vapid_claims = {"sub": "mailto:admin@matchtrack.de"}

            try:
                from pywebpush import webpush, WebPushException
                for sub in push_subs:
                    try:
                        webpush(
                            subscription_info={
                                "endpoint": sub.endpoint,
                                "keys": {
                                    "p256dh": sub.p256dh,
                                    "auth": sub.auth
                                }
                            },
                            data=push_payload,
                            vapid_private_key=vapid_private_key,
                            vapid_claims=vapid_claims
                        )
                        print(f"Web Push registration notification sent to admin user_id {sub.user_id}")
                    except Exception as push_ex:
                        status = getattr(getattr(push_ex, "response", None), "status_code", None)
                        print(f"Error sending Web Push to admin {sub.user_id}, status {status}: {push_ex}")
                        # Only delete on 404/410 - see send_web_push() for the rationale.
                        if isinstance(push_ex, WebPushException) and status in (404, 410):
                            try:
                                db.delete(sub)
                                db.commit()
                                print(f"Pruned expired PushSubscription {sub.id} (HTTP {status})")
                            except Exception:
                                pass

            except ImportError:
                print("pywebpush module not installed - skipping push notification")
    except Exception as err:
        print(f"Error triggering push notification for new registration: {err}")


def notify_user_approved(user: User, db: Session = None):
    print(f"DEBUG: notify_user_approved for {user.username}")
    if not user.email:
        return

    subject = "Willkommen beim MatchTracker: Dein Account wurde freigeschaltet"
    body = f"""Hallo {user.username},

gute Nachrichten! Dein Account beim MatchTracker wurde soeben von einem Administrator freigeschaltet.

Du kannst dich nun anmelden:
https://matchtrack.de/login

Viel Spaß bei der Analyse!
Dein MatchTracker Team
"""
    send_email(user.email, subject, body, db=db)

def notify_users_new_video(user_ids: list[str], match_id: str, match_name: str, db: Session):
    print(f"DEBUG: notify_users_new_video for match {match_id} to {len(user_ids)} users")
    
    match = db.query(Match).filter(Match.id == match_id).first()
    category_badge = match.category if (match and match.category) else "Punktspiel"
    team_name = match.team_name if (match and match.team_name) else None
    
    # 1. Add subscriptions for these users so they follow the match
    for u_id in user_ids:
        existing_sub = db.query(Subscription).filter(
            Subscription.user_id == u_id,
            Subscription.match_id == match_id
        ).first()
        
        if not existing_sub:
            new_sub = Subscription(user_id=u_id, match_id=match_id)
            db.add(new_sub)
    
    try:
        db.commit()
    except Exception as e:
        print(f"Error committing subscriptions: {e}")

    # 2. Send emails
    subject = f"⚽ Neues Match-Video verfügbar: {match_name}"
    
    for u_id in user_ids:
        user = db.query(User).filter(User.id == u_id).first()
        if not user or not user.email:
            continue

        text_body = f"""Hallo {user.username},

Ein neues Match-Video wurde auf MatchTracker hochgeladen:
Match: {match_name}
Category: {category_badge}
{f'Team: {team_name}' if team_name else ''}

Sieh dir das Video und die KI-Analysen jetzt an:
https://matchtrack.de/matches?id={match_id}

Dein MatchTracker Team
"""

        body_html = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>{subject}</title>
        </head>
        <body style="margin: 0; padding: 0; background-color: #09090b; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #f4f4f5;">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #09090b; padding: 40px 10px;">
            <tr>
              <td align="center">
                <table width="100%" max-width="600" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #18181b; border: 1px solid #27272a; border-radius: 16px; overflow: hidden; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5);">
                  
                  <!-- Header -->
                  <tr>
                    <td style="background: linear-gradient(135deg, #1e3a8a 0%, #0284c7 100%); padding: 30px; text-align: left;">
                      <div style="font-size: 11px; font-weight: 900; letter-spacing: 2px; text-transform: uppercase; color: #93c5fd; margin-bottom: 6px;">MATCHTRACKER ONLINE</div>
                      <h1 style="margin: 0; font-size: 24px; font-weight: 900; color: #ffffff; text-transform: uppercase; font-style: italic;">Neues Spiel verfügbar!</h1>
                    </td>
                  </tr>

                  <!-- Content Body -->
                  <tr>
                    <td style="padding: 30px;">
                      <p style="margin-top: 0; font-size: 15px; color: #d4d4d8;">Hallo <strong>{user.username}</strong>,</p>
                      <p style="font-size: 14px; color: #a1a1aa; line-height: 1.6;">Ein neues Video steht für dich zur Analyse und Wiedergabe bereit:</p>
                      
                      <!-- Match Info Card -->
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #09090b; border: 1px solid #27272a; border-radius: 12px; margin: 20px 0; padding: 20px;">
                        <tr>
                          <td>
                            <div style="display: inline-block; background-color: #2563eb; color: #ffffff; font-size: 10px; font-weight: 800; padding: 4px 10px; border-radius: 6px; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 10px;">
                              {category_badge}
                            </div>
                            <h2 style="margin: 0 0 6px 0; font-size: 20px; font-weight: 900; color: #ffffff;">{match_name}</h2>
                            {f'<p style="margin: 0; font-size: 13px; color: #9ca3af; font-weight: 600;">Mannschaft: {team_name}</p>' if team_name else ''}
                          </td>
                        </tr>
                      </table>

                      <!-- Call to Action Button -->
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 25px; margin-bottom: 10px;">
                        <tr>
                          <td align="center">
                            <a href="https://matchtrack.de/matches?id={match_id}" target="_blank" style="display: inline-block; background-color: #2563eb; color: #ffffff; font-size: 14px; font-weight: 800; text-decoration: none; padding: 14px 32px; border-radius: 10px; text-transform: uppercase; letter-spacing: 1px; box-shadow: 0 4px 14px 0 rgba(37, 99, 235, 0.4);">
                              ⚽ Jetzt Video ansehen
                            </a>
                          </td>
                        </tr>
                      </table>

                    </td>
                  </tr>

                  <!-- Footer -->
                  <tr>
                    <td style="background-color: #09090b; padding: 20px 30px; border-top: 1px solid #27272a; text-align: center; font-size: 11px; color: #71717a;">
                      <p style="margin: 0 0 6px 0;">Du erhältst diese Benachrichtigung, weil ein Trainer oder Administrator dich für dieses Match benachrichtigt hat.</p>
                      <p style="margin: 0; font-weight: 700; color: #52525b;">MatchTracker Online &bull; Video & Tracking Platform</p>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """
        
        send_email_html(user.email, subject, body_html, text_body=text_body, db=db)

def send_email_html(to_email: str, subject: str, html_body: str, text_body: str = None, db: Session = None):
    from email.mime.multipart import MIMEMultipart
    from email.mime.text import MIMEText
    from email.utils import formataddr

    cfg = get_smtp_config(db)
    if not cfg["enabled"] or not cfg["server"] or not cfg["user"]:
        print(f"Skipping HTML email to {to_email}: SMTP not enabled or unconfigured")
        return

    msg = MIMEMultipart('alternative')
    msg['Subject'] = subject
    msg['From'] = formataddr((cfg.get("sender_name", "MatchTracker Online"), cfg["sender"]))
    msg['To'] = to_email

    if text_body:
        part_text = MIMEText(text_body, 'plain')
        msg.attach(part_text)

    part_html = MIMEText(html_body, 'html')
    msg.attach(part_html)

    try:
        if cfg["port"] == 465 or not cfg["use_tls"]:
            server_class = smtplib.SMTP_SSL if cfg["port"] == 465 else smtplib.SMTP
        else:
            server_class = smtplib.SMTP

        with server_class(cfg["server"], cfg["port"], timeout=10) as server:
            if cfg["port"] != 465 and cfg["use_tls"]:
                server.starttls()
            if cfg["user"] and cfg["password"]:
                server.login(cfg["user"], cfg["password"])
            server.send_message(msg)
        print(f"HTML Email sent successfully to {to_email}")
    except Exception as e:
        print(f"CRITICAL: Failed to send HTML email to {to_email}: {e}")


def send_web_push(user_ids: list[str], title: str, body: str, url: str = "/organizer", db: Session = None):
    """
    Sends a Web Push notification to all active PushSubscriptions of the given user_ids.
    """
    if not user_ids or not db:
        return 0

    try:
        from models import PushSubscription
        import json
        import os
        from pywebpush import webpush, WebPushException

        push_subs = db.query(PushSubscription).filter(PushSubscription.user_id.in_(user_ids)).all()
        if not push_subs:
            print(f"[WEB-PUSH] ⚠️ No PushSubscriptions stored in DB for target user_ids {user_ids}. (User must activate Push-Notifications in Organizer menu!)")
            return 0

        print(f"[WEB-PUSH] Found {len(push_subs)} active PushSubscription(s) for user_ids {user_ids}")

        vapid_private_key = os.getenv("VAPID_PRIVATE_KEY", "qz_LesuSmow4pOL1lyQBTB0M50NMqtS9IBkJtCiI0z8")
        vapid_claims = {"sub": "mailto:admin@matchtrack.de"}

        payload = json.dumps({
            "title": title,
            "body": body,
            "url": url
        })

        sent_count = 0
        for sub in push_subs:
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
                    vapid_private_key=vapid_private_key,
                    vapid_claims=vapid_claims
                )
                sent_count += 1
            except WebPushException as p_err:
                # Only 404/410 from the push service mean the endpoint is permanently gone.
                # Any other failure (network hiccup, library or VAPID misconfiguration) says
                # nothing about the subscription, so it must never be deleted for that.
                status = getattr(getattr(p_err, "response", None), "status_code", None)
                print(f"[WEB-PUSH] Error sending to sub {sub.id} (user {sub.user_id}), status {status}: {p_err}")
                if status in (404, 410):
                    try:
                        db.delete(sub)
                        db.commit()
                        print(f"[WEB-PUSH] Pruned expired PushSubscription {sub.id} (HTTP {status})")
                    except Exception:
                        pass
            except Exception as p_err:
                print(f"[WEB-PUSH] Unexpected error sending to sub {sub.id} (user {sub.user_id}): {p_err}")
        return sent_count
    except ImportError:
        print("[WEB-PUSH] pywebpush module is not installed!")
        return 0
    except Exception as e:
        print(f"[WEB-PUSH] Error sending push: {e}")
        return 0


def get_event_type_label(event_type: str) -> str:
    mapping = {
        "TRAINING": "🟢 Training",
        "MATCH": "🔴 Spiel",
        "MEETING": "🔵 Besprechung",
        "EDUCATION": "🎓 Trainer-Fortbildung",
        "CLUB_EVENT": "🎉 Vereinsveranstaltung",
        "COACH_MEETING": "👥 Trainersitzung",
    }
    return mapping.get(event_type, "🔵 Termin")


def notify_event_attendees_invitation(events: list, creator: User, db: Session):
    """
    Sends Web Push and HTML E-Mail invitations to all explicitly assigned attendees / trainers of the event.
    """
    if not events:
        return

    first_event = events[0]
    attendee_users = list(first_event.attendees or [])
    
    # If no attendees relation or empty, also check attendee_ids if needed
    if not attendee_users and hasattr(first_event, 'attendee_ids') and first_event.attendee_ids:
        attendee_users = db.query(User).filter(User.id.in_(first_event.attendee_ids)).all()

    if not attendee_users:
        return

    creator_name = f"{creator.first_name} {creator.last_name}".strip() if (creator.first_name or creator.last_name) else creator.username
    event_type_label = get_event_type_label(first_event.event_type)
    date_str = first_event.start_time.strftime("%d.%m.%Y um %H:%M")
    end_time_str = first_event.end_time.strftime("%H:%M")
    location_str = first_event.location or "Sportplatz / Vereinsheim"

    count_str = f" ({len(events)} Termine)" if len(events) > 1 else ""
    push_title = f"📅 Einladung: {first_event.title}{count_str}"
    push_body = f"{creator_name} hat dich eingeladen: {event_type_label} am {date_str} Uhr ({location_str})."

    # 1. Send Web Push
    target_user_ids = [u.id for u in attendee_users if u.id != creator.id]
    if target_user_ids:
        sent_push = send_web_push(target_user_ids, title=push_title, body=push_body, url="/organizer", db=db)
        print(f"[PUSH-INVITATION] Sent invitation push for '{first_event.title}' to {sent_push} device(s).")

    # 2. Send HTML E-Mail to each attendee with an email address
    subject = f"📅 Einladung: {first_event.title} am {date_str} Uhr"

    notes_section = ""
    if first_event.notes:
        notes_section = f"""
        <div style="margin-top: 15px; padding: 12px; background-color: #18181b; border: 1px solid #27272a; border-radius: 8px;">
            <p style="margin: 0 0 4px 0; font-size: 11px; font-weight: 700; color: #a1a1aa; text-transform: uppercase;">Beschreibung / Notizen:</p>
            <p style="margin: 0; font-size: 13px; color: #e4e4e7; line-height: 1.5; white-space: pre-line;">{first_event.notes}</p>
        </div>
        """

    url_row = ""
    if first_event.external_url:
        url_row = f"""
        <tr>
          <td style="color: #a1a1aa; font-weight: 600;">🔗 Link / Info:</td>
          <td><a href="{first_event.external_url}" target="_blank" style="color: #818cf8; text-decoration: underline; word-break: break-all;">{first_event.external_url}</a></td>
        </tr>
        """

    series_info = ""
    if len(events) > 1:
        series_info = f"<p style='margin: 4px 0 0 0; font-size: 12px; color: #38bdf8; font-weight: 600;'>🔁 Wöchentliche Terminserie mit insgesamt {len(events)} Terminen.</p>"

    for attendee in attendee_users:
        if not attendee.email:
            continue

        attendee_name = f"{attendee.first_name} {attendee.last_name}".strip() if (attendee.first_name or attendee.last_name) else attendee.username

        body_html = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Termin-Einladung</title>
        </head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #09090b; margin: 0; padding: 0; color: #f4f4f5;">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #09090b; padding: 30px 15px;">
            <tr>
              <td align="center">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #121215; border: 1px solid #27272a; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                  
                  <!-- Header -->
                  <tr>
                    <td style="background: linear-gradient(135deg, #1e1b4b 0%, #312e81 100%); padding: 25px 30px; border-bottom: 1px solid #3730a3;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0">
                        <tr>
                          <td>
                            <h1 style="margin: 0; font-size: 20px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">MatchTracker Online</h1>
                            <p style="margin: 4px 0 0 0; font-size: 12px; color: #a5b4fc; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Termin-Einladung &bull; Organizer</p>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>

                  <!-- Main Content -->
                  <tr>
                    <td style="padding: 30px;">
                      <p style="margin: 0 0 16px 0; font-size: 15px; color: #e4e4e7; line-height: 1.5;">
                        Hallo <strong>{attendee_name}</strong>,<br>
                        <strong>{creator_name}</strong> hat dich zu folgendem Termin im Vereins-Organizer eingeladen:
                      </p>

                      <!-- Event Card -->
                      <div style="background-color: #18181b; border: 1px solid #27272a; border-left: 4px solid #6366f1; border-radius: 12px; padding: 20px; margin-bottom: 20px;">
                        <span style="display: inline-block; background-color: #312e81; color: #c7d2fe; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 6px; margin-bottom: 10px; text-transform: uppercase;">
                          {event_type_label}
                        </span>
                        <h2 style="margin: 0 0 10px 0; font-size: 18px; font-weight: 800; color: #ffffff;">{first_event.title}</h2>
                        
                        <table width="100%" border="0" cellspacing="0" cellpadding="4" style="font-size: 13px; color: #d4d4d8;">
                          <tr>
                            <td width="30%" style="color: #a1a1aa; font-weight: 600;">📅 Datum:</td>
                            <td style="font-weight: 700; color: #ffffff;">{date_str} - {end_time_str} Uhr</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">📍 Ort:</td>
                            <td>{location_str}</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">👤 Erstellt von:</td>
                            <td>{creator_name}</td>
                          </tr>
                          {url_row}
                        </table>

                        {notes_section}
                        {series_info}
                      </div>

                      <!-- CTA Button -->
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 25px;">
                        <tr>
                          <td align="center">
                            <a href="https://matchtrack.de/organizer" target="_blank" style="display: inline-block; background-color: #4f46e5; color: #ffffff; font-size: 13px; font-weight: 800; text-decoration: none; padding: 12px 28px; border-radius: 10px; text-transform: uppercase; letter-spacing: 0.5px;">
                              📅 Im Organizer ansehen
                            </a>
                          </td>
                        </tr>
                      </table>

                    </td>
                  </tr>

                  <!-- Footer -->
                  <tr>
                    <td style="background-color: #09090b; padding: 18px 30px; border-top: 1px solid #27272a; text-align: center; font-size: 11px; color: #71717a;">
                      <p style="margin: 0 0 4px 0;">Du erhältst diese E-Mail, weil du als Teilnehmer für diesen Termin im MatchTrack Organizer eingetragen wurdest.</p>
                      <p style="margin: 0; font-weight: 700; color: #52525b;">MatchTracker Online &bull; Vereinsorganisation & Videoanalyse</p>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """

        text_body = f"""Hallo {attendee_name},

{creator_name} hat dich zu folgendem Termin eingeladen:

Titel: {first_event.title}
Typ: {event_type_label}
Datum: {date_str} - {end_time_str} Uhr
Ort: {location_str}
{f'Link / Info: {first_event.external_url}' if first_event.external_url else ''}
{f'Beschreibung / Notizen: {first_event.notes}' if first_event.notes else ''}

Zum Organizer: https://matchtrack.de/organizer

Dein MatchTracker Team
"""
        try:
            send_email_html(attendee.email, subject, body_html, text_body=text_body, db=db)
            print(f"[EMAIL-INVITATION] Sent invitation email to {attendee.email} for event '{first_event.title}'.")
        except Exception as mail_err:
            print(f"[EMAIL-INVITATION] ⚠️ Failed to send email to {attendee.email}: {mail_err}")


def notify_event_attendees_update(events: list, creator: User, db: Session):
    """
    Sends Web Push and HTML E-Mail invitations to all explicitly assigned attendees / trainers of the event.
    """
    if not events:
        return

    first_event = events[0]
    attendee_users = list(first_event.attendees or [])
    
    # If no attendees relation or empty, also check attendee_ids if needed
    if not attendee_users and hasattr(first_event, 'attendee_ids') and first_event.attendee_ids:
        attendee_users = db.query(User).filter(User.id.in_(first_event.attendee_ids)).all()

    if not attendee_users:
        return

    creator_name = f"{creator.first_name} {creator.last_name}".strip() if (creator.first_name or creator.last_name) else creator.username
    event_type_label = get_event_type_label(first_event.event_type)
    date_str = first_event.start_time.strftime("%d.%m.%Y um %H:%M")
    end_time_str = first_event.end_time.strftime("%H:%M")
    location_str = first_event.location or "Sportplatz / Vereinsheim"

    count_str = f" ({len(events)} Termine)" if len(events) > 1 else ""
    push_title = f"📅 Aktualisierung: {first_event.title}{count_str}"
    push_body = f"{creator_name} hat einen Termin aktualisiert: {event_type_label} am {date_str} Uhr ({location_str})."

    # 1. Send Web Push
    target_user_ids = [u.id for u in attendee_users if u.id != creator.id]
    if target_user_ids:
        sent_push = send_web_push(target_user_ids, title=push_title, body=push_body, url="/organizer", db=db)
        print(f"[PUSH-UPDATE] Sent invitation push for '{first_event.title}' to {sent_push} device(s).")

    # 2. Send HTML E-Mail to each attendee with an email address
    subject = f"📅 Aktualisierung: {first_event.title} am {date_str} Uhr"

    notes_section = ""
    if first_event.notes:
        notes_section = f"""
        <div style="margin-top: 15px; padding: 12px; background-color: #18181b; border: 1px solid #27272a; border-radius: 8px;">
            <p style="margin: 0 0 4px 0; font-size: 11px; font-weight: 700; color: #a1a1aa; text-transform: uppercase;">Beschreibung / Notizen:</p>
            <p style="margin: 0; font-size: 13px; color: #e4e4e7; line-height: 1.5; white-space: pre-line;">{first_event.notes}</p>
        </div>
        """

    url_row = ""
    if first_event.external_url:
        url_row = f"""
        <tr>
          <td style="color: #a1a1aa; font-weight: 600;">🔗 Link / Info:</td>
          <td><a href="{first_event.external_url}" target="_blank" style="color: #818cf8; text-decoration: underline; word-break: break-all;">{first_event.external_url}</a></td>
        </tr>
        """

    series_info = ""
    if len(events) > 1:
        series_info = f"<p style='margin: 4px 0 0 0; font-size: 12px; color: #38bdf8; font-weight: 600;'>🔁 Wöchentliche Terminserie mit insgesamt {len(events)} Terminen.</p>"

    for attendee in attendee_users:
        if not attendee.email:
            continue

        attendee_name = f"{attendee.first_name} {attendee.last_name}".strip() if (attendee.first_name or attendee.last_name) else attendee.username

        body_html = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>Termin-Aktualisierung</title>
        </head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #09090b; margin: 0; padding: 0; color: #f4f4f5;">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #09090b; padding: 30px 15px;">
            <tr>
              <td align="center">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #121215; border: 1px solid #27272a; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                  
                  <!-- Header -->
                  <tr>
                    <td style="background: linear-gradient(135deg, #1e1b4b 0%, #312e81 100%); padding: 25px 30px; border-bottom: 1px solid #3730a3;">
                      <table width="100%" border="0" cellspacing="0" cellpadding="0">
                        <tr>
                          <td>
                            <h1 style="margin: 0; font-size: 20px; font-weight: 800; color: #ffffff; letter-spacing: -0.5px;">MatchTracker Online</h1>
                            <p style="margin: 4px 0 0 0; font-size: 12px; color: #a5b4fc; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">Termin-Aktualisierung &bull; Organizer</p>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>

                  <!-- Main Content -->
                  <tr>
                    <td style="padding: 30px;">
                      <p style="margin: 0 0 16px 0; font-size: 15px; color: #e4e4e7; line-height: 1.5;">
                        Hallo <strong>{attendee_name}</strong>,<br>
                        <strong>{creator_name}</strong> hat einen Termin im Vereins-Organizer aktualisiert, zu dem du eingeladen bist:
                      </p>

                      <!-- Event Card -->
                      <div style="background-color: #18181b; border: 1px solid #27272a; border-left: 4px solid #6366f1; border-radius: 12px; padding: 20px; margin-bottom: 20px;">
                        <span style="display: inline-block; background-color: #312e81; color: #c7d2fe; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 6px; margin-bottom: 10px; text-transform: uppercase;">
                          {event_type_label}
                        </span>
                        <h2 style="margin: 0 0 10px 0; font-size: 18px; font-weight: 800; color: #ffffff;">{first_event.title}</h2>
                        
                        <table width="100%" border="0" cellspacing="0" cellpadding="4" style="font-size: 13px; color: #d4d4d8;">
                          <tr>
                            <td width="30%" style="color: #a1a1aa; font-weight: 600;">📅 Datum:</td>
                            <td style="font-weight: 700; color: #ffffff;">{date_str} - {end_time_str} Uhr</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">📍 Ort:</td>
                            <td>{location_str}</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">👤 Erstellt von:</td>
                            <td>{creator_name}</td>
                          </tr>
                          {url_row}
                        </table>

                        {notes_section}
                        {series_info}
                      </div>

                      <!-- CTA Button -->
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 25px;">
                        <tr>
                          <td align="center">
                            <a href="https://matchtrack.de/organizer" target="_blank" style="display: inline-block; background-color: #4f46e5; color: #ffffff; font-size: 13px; font-weight: 800; text-decoration: none; padding: 12px 28px; border-radius: 10px; text-transform: uppercase; letter-spacing: 0.5px;">
                              📅 Im Organizer ansehen
                            </a>
                          </td>
                        </tr>
                      </table>

                    </td>
                  </tr>

                  <!-- Footer -->
                  <tr>
                    <td style="background-color: #09090b; padding: 18px 30px; border-top: 1px solid #27272a; text-align: center; font-size: 11px; color: #71717a;">
                      <p style="margin: 0 0 4px 0;">Du erhältst diese E-Mail, weil du als Teilnehmer für diesen Termin im MatchTrack Organizer eingetragen wurdest.</p>
                      <p style="margin: 0; font-weight: 700; color: #52525b;">MatchTracker Online &bull; Vereinsorganisation & Videoanalyse</p>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """

        text_body = f"""Hallo {attendee_name},

{creator_name} hat einen Termin aktualisiert, zu dem du eingeladen bist:

Titel: {first_event.title}
Typ: {event_type_label}
Datum: {date_str} - {end_time_str} Uhr
Ort: {location_str}
{f'Link / Info: {first_event.external_url}' if first_event.external_url else ''}
{f'Beschreibung / Notizen: {first_event.notes}' if first_event.notes else ''}

Zum Organizer: https://matchtrack.de/organizer

Dein MatchTracker Team
"""
        try:
            send_email_html(attendee.email, subject, body_html, text_body=text_body, db=db)
            print(f"[EMAIL-UPDATE] Sent invitation email to {attendee.email} for event '{first_event.title}'.")
        except Exception as mail_err:
            print(f"[EMAIL-UPDATE] ⚠️ Failed to send email to {attendee.email}: {mail_err}")



def notify_team_new_event(events: list, creator: User, db: Session):
    """
    Sends immediate Web Push notification to all members/trainers of the team
    when a new calendar event is created by another user.
    """
    if not events:
        return

    first_event = events[0]
    team_ids = first_event.team_ids

    # Determine target users: members of every assigned team, except the creator
    target_user_ids = set()
    if team_ids:
        from models import user_teams
        members = db.query(User.id).join(user_teams, User.id == user_teams.c.user_id).filter(user_teams.c.team_id.in_(team_ids)).all()
        for m in members:
            if m[0] != creator.id:
                target_user_ids.add(m[0])
    else:
        # If event is global (no team_id), notify all users except creator
        all_users = db.query(User.id).filter(User.id != creator.id).all()
        for u in all_users:
            target_user_ids.add(u[0])

    if not target_user_ids:
        return

    creator_name = creator.first_name or creator.username
    event_type_label = get_event_type_label(first_event.event_type)
    date_str = first_event.start_time.strftime("%d.%m. um %H:%M")
    
    count_str = f" ({len(events)} Termine)" if len(events) > 1 else ""
    title = f"📅 Neuer Termin{count_str}: {first_event.title}"
    body = f"{creator_name} hat einen neuen Termin erstellt: {event_type_label} am {date_str} Uhr."

    sent = send_web_push(list(target_user_ids), title=title, body=body, url="/organizer", db=db)
    print(f"[PUSH-EVENT-CREATE] Notified {sent} device(s) for newly created event '{first_event.title}'")


def check_and_send_event_reminders(db: Session):
    """
    Checks all calendar events and sends WebPush & Email notifications
    to assigned team trainers/members AND explicitly invited attendees when an event is due.
    """
    try:
        from models import CalendarEvent, PushSubscription, User, user_teams, UserRole
        from datetime import datetime, timedelta
        import json
        import os

        now_utc = datetime.utcnow()
        now_local = datetime.now()
        print(f"[PUSH-SCHEDULER] Running check_and_send_event_reminders at UTC: {now_utc.strftime('%Y-%m-%d %H:%M:%S')}, Local: {now_local.strftime('%Y-%m-%d %H:%M:%S')}")

        events = db.query(CalendarEvent).filter(
            CalendarEvent.reminder_minutes > 0,
            CalendarEvent.start_time >= now_local - timedelta(hours=2),
            CalendarEvent.start_time <= now_local + timedelta(days=2)
        ).all()

        if not events:
            print("[PUSH-SCHEDULER] No upcoming calendar events found with reminder_minutes > 0.")
            return

        print(f"[PUSH-SCHEDULER] Found {len(events)} upcoming event(s) to check.")

        for ev in events:
            reminder_time = ev.start_time - timedelta(minutes=ev.reminder_minutes)
            seconds_until_start_local = (ev.start_time - now_local).total_seconds()

            is_due = 0 <= seconds_until_start_local <= (ev.reminder_minutes * 60)
            already_sent = ev.reminder_sent_at is not None and ev.reminder_sent_at >= reminder_time

            print(f"[PUSH-SCHEDULER] Event ID {ev.id} '{ev.title}' (Start: {ev.start_time}, Reminder: {ev.reminder_minutes}m before -> {reminder_time}). Until start: {seconds_until_start_local:.0f}s, due={is_due}, already_sent={already_sent}")

            if is_due and not already_sent:
                print(f"[PUSH-SCHEDULER] 🎯 Event '{ev.title}' IS DUE FOR PUSH NOTIFICATION!")

                ev.reminder_sent_at = now_local
                try:
                    db.commit()
                except Exception as commit_err:
                    db.rollback()
                    print(f"[PUSH-SCHEDULER] ⚠️ Could not persist reminder_sent_at for event {ev.id}: {commit_err}")
                    continue

                # Target users: team members/trainers + invited attendees + event creator + admins
                target_user_ids = set()
                if ev.created_by_user_id:
                    target_user_ids.add(ev.created_by_user_id)

                # Add invited attendees
                if hasattr(ev, 'attendee_ids') and ev.attendee_ids:
                    for att_id in ev.attendee_ids:
                        target_user_ids.add(att_id)

                ev_team_ids = ev.team_ids
                if ev_team_ids:
                    team_users = db.query(User.id).join(user_teams, User.id == user_teams.c.user_id).filter(user_teams.c.team_id.in_(ev_team_ids)).all()
                    for t_tuple in team_users:
                        target_user_ids.add(t_tuple[0])
                
                # Also include all admins
                all_admins = db.query(User.id).filter(User.role == UserRole.ADMIN).all()
                for a_id in all_admins:
                    target_user_ids.add(a_id[0])

                if not target_user_ids:
                    print(f"[PUSH-SCHEDULER] ⚠️ No target user IDs found for event '{ev.title}'")
                    continue

                print(f"[PUSH-SCHEDULER] Target user IDs for event '{ev.title}': {list(target_user_ids)}")

                event_type_label = get_event_type_label(ev.event_type)
                time_str = ev.start_time.strftime("%H:%M")
                
                title = f"⏰ Erinnerung: {ev.title}"
                body = f"{event_type_label} beginnt in {ev.reminder_minutes} Min. (um {time_str} Uhr)!"

                sent = send_web_push(list(target_user_ids), title=title, body=body, url="/organizer", db=db)
                print(f"[PUSH-SCHEDULER] ✅ Sent reminder push for '{ev.title}' to {sent} device(s).")

    except Exception as err:
        print(f"[PUSH-SCHEDULER] ❌ Critical error in check_and_send_event_reminders: {err}")


def check_and_send_birthday_reminders(db: Session):
    """
    Checks if any player has a birthday today and sends automatic Push Notifications
    to all assigned team trainers and admins.
    """
    try:
        from models import Player, User, user_teams, UserRole
        from datetime import datetime
        import re

        now = datetime.utcnow()
        today_day = now.day
        today_month = now.month

        players_with_dob = db.query(Player).filter(Player.date_of_birth != None).all()
        birthday_players = []

        for p in players_with_dob:
            if not p.date_of_birth:
                continue
            parts = [pt for pt in re.split(r'[.\-/]', p.date_of_birth.strip()) if pt]
            if len(parts) >= 2:
                try:
                    if len(parts[0]) == 4: # YYYY-MM-DD
                        dob_m = int(parts[1])
                        dob_d = int(parts[2])
                    else: # DD.MM.YYYY
                        dob_d = int(parts[0])
                        dob_m = int(parts[1])

                    if dob_d == today_day and dob_m == today_month:
                        birthday_players.append(p)
                except ValueError:
                    continue

        if not birthday_players:
            return

        for p in birthday_players:
            # One push per birthday, not one per scheduler tick.
            if p.birthday_notified_at and p.birthday_notified_at.date() == now.date():
                continue

            target_user_ids = set()
            if p.team_id:
                team_trainers = db.query(User.id).join(user_teams, User.id == user_teams.c.user_id).filter(user_teams.c.team_id == p.team_id).all()
                for t_tuple in team_trainers:
                    target_user_ids.add(t_tuple[0])
            
            all_admins = db.query(User.id).filter(User.role == UserRole.ADMIN).all()
            for a_id in all_admins:
                target_user_ids.add(a_id[0])

            if not target_user_ids:
                continue

            # Mark before dispatching - see check_and_send_event_reminders().
            p.birthday_notified_at = now
            try:
                db.commit()
            except Exception as commit_err:
                db.rollback()
                print(f"[PUSH-BIRTHDAY] ⚠️ Could not persist birthday_notified_at for player {p.id}: {commit_err}")
                continue

            team_info = f" ({p.team.name})" if p.team else ""
            title = f"🎂 Heute Geburtstag: {p.first_name} {p.last_name}"
            body = f"Dein Spieler {p.first_name} {p.last_name}{team_info} feiert heute Geburtstag! 🎉"

            sent = send_web_push(list(target_user_ids), title=title, body=body, url="/players", db=db)
            print(f"[PUSH-BIRTHDAY] Sent Birthday Push for {p.first_name} {p.last_name} to {sent} device(s)")

    except Exception as err:
        print(f"Error in check_and_send_birthday_reminders: {err}")


def check_and_send_weather_warnings(db: Session):
    """
    Checks upcoming trainings approximately 24h in advance (20-28 hours window)
    and evaluates DWD Open Data weather conditions (rain, snow, storm, < 5°C).
    Sends Web Push and HTML E-Mail warnings to assigned trainers and attendees.
    """
    try:
        from models import CalendarEvent, SystemSettings, User, user_teams, UserRole
        from datetime import datetime, timedelta
        from services.weather_service import evaluate_event_weather

        settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
        if not settings or not getattr(settings, "weather_enabled", True) or not getattr(settings, "weather_warning_enabled", True):
            return

        now_local = datetime.now()
        # Events occurring in 18 to 30 hours from now
        window_start = now_local + timedelta(hours=18)
        window_end = now_local + timedelta(hours=30)

        upcoming_trainings = db.query(CalendarEvent).filter(
            CalendarEvent.event_type == "TRAINING",
            CalendarEvent.start_time >= window_start,
            CalendarEvent.start_time <= window_end,
            CalendarEvent.weather_warning_sent_at == None
        ).all()

        if not upcoming_trainings:
            return

        print(f"[WEATHER-SCHEDULER] Found {len(upcoming_trainings)} upcoming training(s) to check with DWD Open Data.")

        for ev in upcoming_trainings:
            try:
                eval_result = evaluate_event_weather(ev, settings)
                ev.weather_warning_sent_at = now_local
                ev.weather_cached_data = eval_result
                db.commit()
            except Exception as eval_err:
                print(f"[WEATHER-SCHEDULER] Error evaluating weather for event {ev.id}: {eval_err}")
                continue

            if not eval_result.get("has_warning"):
                print(f"[WEATHER-SCHEDULER] Training '{ev.title}' (ID {ev.id}) has good weather: {eval_result.get('summary_text')}. No warning needed.")
                continue

            print(f"[WEATHER-SCHEDULER] ⚠️ Weather warning triggered for '{ev.title}': {eval_result.get('warning_reasons')}")

            # Collect target users (team trainers, attendees, creator, admins)
            target_users_dict = {}
            if ev.created_by_user_id:
                creator = db.query(User).filter(User.id == ev.created_by_user_id).first()
                if creator:
                    target_users_dict[creator.id] = creator

            if hasattr(ev, 'attendees') and ev.attendees:
                for att in ev.attendees:
                    target_users_dict[att.id] = att

            ev_team_ids = ev.team_ids
            if ev_team_ids:
                team_trainers = db.query(User).join(user_teams, User.id == user_teams.c.user_id).filter(user_teams.c.team_id.in_(ev_team_ids)).all()
                for tr in team_trainers:
                    target_users_dict[tr.id] = tr

            all_admins = db.query(User).filter(User.role == UserRole.ADMIN).all()
            for adm in all_admins:
                target_users_dict[adm.id] = adm

            target_users = list(target_users_dict.values())
            target_ids = list(target_users_dict.keys())

            if not target_users:
                print(f"[WEATHER-SCHEDULER] No recipient users found for event {ev.id}")
                continue

            # 1. Web Push Notification
            if getattr(settings, "weather_notify_push", True):
                reasons_str = " | ".join(eval_result.get("warning_reasons", []))
                time_str = ev.start_time.strftime("%H:%M")
                date_str = ev.start_time.strftime("%d.%m.")
                push_title = f"⚠️ Wetterwarnung Training ({date_str})"
                push_body = f"Morgen um {time_str} Uhr: {reasons_str}. Bitte wetterfeste Kleidung mitbringen!"
                send_web_push(target_ids, title=push_title, body=push_body, url="/organizer", db=db)

            # 2. HTML E-Mail Notification
            if getattr(settings, "weather_notify_email", True):
                send_training_weather_warning_email(target_users, ev, eval_result, settings, db)

    except Exception as e:
        print(f"[WEATHER-SCHEDULER] Error in check_and_send_weather_warnings: {e}")


def send_training_weather_warning_email(target_users: list, event, eval_result: dict, settings, db: Session):
    """Sends a styled weather alert email to participants and trainers."""
    date_str = event.start_time.strftime("%A, %d.%m.%Y")
    time_window = f"{event.start_time.strftime('%H:%M')} – {event.end_time.strftime('%H:%M')} Uhr"
    loc_str = event.location or getattr(settings, "weather_location_name", "Vereinsgelände") or "Vereinsgelände"
    reasons = eval_result.get("warning_reasons", [])
    reasons_html = "".join([f"<li style='margin-bottom: 6px;'>{r}</li>" for r in reasons])

    subject = f"⚠️ Wetterwarnung für dein Training morgen: {event.title}"

    for user in target_users:
        if not user.email:
            continue

        body_html = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>{subject}</title>
        </head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #09090b; margin: 0; padding: 0; color: #f4f4f5;">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #09090b; padding: 30px 15px;">
            <tr>
              <td align="center">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #121215; border: 1px solid #27272a; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                  
                  <!-- Header -->
                  <tr>
                    <td style="background: linear-gradient(135deg, #7f1d1d 0%, #991b1b 100%); padding: 25px 30px; border-bottom: 1px solid #b91c1c;">
                      <h1 style="margin: 0; font-size: 20px; font-weight: 800; color: #ffffff;">MatchTrack Wetterdienst</h1>
                      <p style="margin: 4px 0 0 0; font-size: 12px; color: #fecaca; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">⚠️ Automatisierte Trainings-Wetterwarnung</p>
                    </td>
                  </tr>

                  <!-- Content -->
                  <tr>
                    <td style="padding: 30px;">
                      <p style="margin: 0 0 16px 0; font-size: 15px; color: #e4e4e7; line-height: 1.5;">
                        Hallo <strong>{user.first_name or user.username}</strong>,<br>
                        der Deutsche Wetterdienst (DWD) meldet für dein anstehendes Training morgen anspruchsvolle Wetterbedingungen:
                      </p>

                      <!-- Event Card -->
                      <div style="background-color: #18181b; border: 1px solid #3f3f46; border-left: 4px solid #ef4444; border-radius: 12px; padding: 20px; margin-bottom: 20px;">
                        <h2 style="margin: 0 0 10px 0; font-size: 18px; font-weight: 800; color: #ffffff;">{event.title}</h2>
                        
                        <table width="100%" border="0" cellspacing="0" cellpadding="4" style="font-size: 13px; color: #d4d4d8;">
                          <tr>
                            <td width="30%" style="color: #a1a1aa; font-weight: 600;">📅 Datum:</td>
                            <td style="font-weight: 700; color: #ffffff;">{date_str}</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">⏰ Uhrzeit:</td>
                            <td style="font-weight: 700; color: #ffffff;">{time_window}</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">📍 Ort:</td>
                            <td>{loc_str}</td>
                          </tr>
                          <tr>
                            <td style="color: #a1a1aa; font-weight: 600;">🌡️ Prognose:</td>
                            <td>Min. {eval_result.get('min_temp')}°C | Max. {eval_result.get('max_temp')}°C</td>
                          </tr>
                        </table>

                        <div style="margin-top: 15px; padding: 12px; background-color: #27272a; border-radius: 8px;">
                          <p style="margin: 0 0 6px 0; font-size: 12px; font-weight: 700; color: #f87171; text-transform: uppercase;">Erkannte Warnkriterien:</p>
                          <ul style="margin: 0; padding-left: 20px; font-size: 13px; color: #fca5a5; line-height: 1.5;">
                            {reasons_html}
                          </ul>
                        </div>
                      </div>

                      <p style="font-size: 13px; color: #a1a1aa; line-height: 1.5;">
                        💡 <strong>Empfehlung für Trainer & Spieler:</strong> Bitte wetterfeste Regenjacken, Mützen oder Wechselkleidung bereithalten bzw. Trainingsaufbau an den Platz- und Windzustand anpassen.
                      </p>

                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 25px;">
                        <tr>
                          <td align="center">
                            <a href="https://matchtrack.de/organizer" target="_blank" style="display: inline-block; background-color: #dc2626; color: #ffffff; font-size: 13px; font-weight: 800; text-decoration: none; padding: 12px 28px; border-radius: 10px; text-transform: uppercase; letter-spacing: 0.5px;">
                              📅 Im Vereins-Organizer ansehen
                            </a>
                          </td>
                        </tr>
                      </table>

                    </td>
                  </tr>

                  <!-- Footer -->
                  <tr>
                    <td style="background-color: #09090b; padding: 18px 30px; border-top: 1px solid #27272a; text-align: center; font-size: 11px; color: #71717a;">
                      <p style="margin: 0 0 4px 0;">Automatische Wetterwarnung basierend auf Daten des Deutschen Wetterdienstes (DWD Open Data).</p>
                      <p style="margin: 0; font-weight: 700; color: #52525b;">MatchTracker Online &bull; Vereinsorganisation</p>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """
        text_body = f"""Hallo {user.username},

Wetterwarnung für dein Training morgen: {event.title}
Datum: {date_str} ({time_window})
Ort: {loc_str}

Erkannte Bedingungen:
{chr(10).join(['- ' + r for r in reasons])}

Zum Organizer: https://matchtrack.de/organizer
Dein MatchTracker Team
"""
        try:
            send_email_html(user.email, subject, body_html, text_body=text_body, db=db)
        except Exception as e:
            print(f"[WEATHER-EMAIL] Failed sending warning email to {user.email}: {e}")


def check_and_send_weekly_weather_report(db: Session):
    """
    Checks if today is Monday morning and sends the 7-day weather forecast email
    (Monday through Sunday) with upcoming training spotlight to coaches and admins.
    """
    try:
        from models import CalendarEvent, SystemSettings, User, UserRole, user_teams
        from datetime import datetime, date, timedelta
        from services.weather_service import get_weekly_weather_forecast

        settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
        if not settings or not getattr(settings, "weather_enabled", True) or not getattr(settings, "weather_weekly_report_enabled", True):
            return

        now_local = datetime.now()
        # Check if Monday (0 = Monday)
        if now_local.weekday() != 0:
            return

        target_time_str = getattr(settings, "weather_weekly_report_time", "07:00") or "07:00"
        target_hour, target_minute = [int(p) for p in target_time_str.split(":")[:2]]

        # Send if now >= target time
        if (now_local.hour < target_hour) or (now_local.hour == target_hour and now_local.minute < target_minute):
            return

        # Check if already sent today
        last_sent = getattr(settings, "weather_weekly_report_sent_at", None)
        if last_sent and last_sent.date() == now_local.date():
            return

        # Mark sent
        settings.weather_weekly_report_sent_at = now_local
        db.commit()

        lat = getattr(settings, "weather_latitude", 52.52) or 52.52
        lon = getattr(settings, "weather_longitude", 13.41) or 13.41

        today_date = now_local.date()
        monday = today_date - timedelta(days=today_date.weekday())
        sunday = monday + timedelta(days=6)

        weekly_forecast = get_weekly_weather_forecast(lat, lon, start_monday=monday)

        # Get all trainings of the week
        week_start_dt = datetime.combine(monday, datetime.min.time())
        week_end_dt = datetime.combine(sunday, datetime.max.time())

        trainings = db.query(CalendarEvent).filter(
            CalendarEvent.event_type == "TRAINING",
            CalendarEvent.start_time >= week_start_dt,
            CalendarEvent.start_time <= week_end_dt
        ).order_by(CalendarEvent.start_time.asc()).all()

        # Determine target recipients
        recipient_mode = getattr(settings, "weather_weekly_report_recipients", "trainers") or "trainers"
        target_users = []

        if recipient_mode in ["trainers", "all_trainers_and_admins"]:
            trainers = db.query(User).filter(User.role.in_([UserRole.TRAINER, UserRole.CO_TRAINER, UserRole.TEAM_ADMIN])).all()
            target_users.extend(trainers)

        if recipient_mode in ["admins", "all_trainers_and_admins"]:
            admins = db.query(User).filter(User.role == UserRole.ADMIN).all()
            target_users.extend(admins)

        # Remove duplicates
        unique_emails = {}
        for u in target_users:
            if u.email and u.email not in unique_emails:
                unique_emails[u.email] = u

        # Fallback if specific email string entered
        if "@" in recipient_mode:
            for em in recipient_mode.split(","):
                clean_em = em.strip()
                if clean_em and clean_em not in unique_emails:
                    dummy_u = type('DummyUser', (), {'email': clean_em, 'username': 'Trainer/Admin', 'first_name': ''})()
                    unique_emails[clean_em] = dummy_u

        print(f"[WEATHER-WEEKLY] Dispatching weekly weather report to {len(unique_emails)} recipient(s).")
        send_weekly_weather_email(list(unique_emails.values()), weekly_forecast, trainings, settings, db)

    except Exception as e:
        print(f"[WEATHER-WEEKLY] Error in check_and_send_weekly_weather_report: {e}")


def send_weekly_weather_email(target_users: list, weekly_forecast: dict, weekly_trainings: list, settings, db: Session):
    """Sends weekly 7-day weather forecast email with training spotlight."""
    loc_name = getattr(settings, "weather_location_name", "Vereinsgelände") or "Vereinsgelände"
    title_week = weekly_forecast.get("title", "Wochen-Vorhersage")
    days = weekly_forecast.get("days", [])

    # Build 7-day table rows
    rows_html = ""
    for d in days:
        icon_emoji = "☀️"
        if d.get("icon") == "rain":
            icon_emoji = "🌧️"
        elif d.get("icon") == "snow":
            icon_emoji = "❄️"
        elif d.get("icon") == "cloudy":
            icon_emoji = "⛅"

        is_rain_snow = d.get("precip_sum", 0) > 0.5 or d.get("icon") in ["rain", "snow"]
        badge_style = "color: #f87171;" if is_rain_snow else "color: #4ade80;"

        rows_html += f"""
        <tr style="border-bottom: 1px solid #27272a;">
          <td style="padding: 10px 8px; font-weight: 700; color: #ffffff;">{d.get('weekday')} <span style="font-size: 11px; color: #a1a1aa; font-weight: normal;">({d.get('date_display')})</span></td>
          <td style="padding: 10px 8px; text-align: center; font-size: 18px;">{icon_emoji}</td>
          <td style="padding: 10px 8px; text-align: center; color: #e4e4e7; font-weight: 600;">{d.get('temp_min')}° bis {d.get('temp_max')}°C</td>
          <td style="padding: 10px 8px; text-align: center; {badge_style}">{d.get('precip_sum')} mm</td>
          <td style="padding: 10px 8px; text-align: right; color: #a1a1aa; font-size: 12px;">{d.get('wind_gust_max')} km/h</td>
        </tr>
        """

    # Build trainings spotlight
    trainings_html = ""
    if weekly_trainings:
        for t in weekly_trainings:
            t_date = t.start_time.strftime("%a, %d.%m.")
            t_time = f"{t.start_time.strftime('%H:%M')} – {t.end_time.strftime('%H:%M')}"
            trainings_html += f"""
            <div style="background-color: #18181b; border: 1px solid #27272a; border-left: 3px solid #6366f1; border-radius: 8px; padding: 12px; margin-bottom: 10px;">
              <div style="font-weight: 700; font-size: 14px; color: #ffffff;">{t.title}</div>
              <div style="font-size: 12px; color: #a1a1aa; margin-top: 2px;">📅 {t_date} &bull; ⏰ {t_time} Uhr &bull; 📍 {t.location or loc_name}</div>
            </div>
            """
    else:
        trainings_html = "<p style='font-size: 13px; color: #71717a; font-style: italic;'>Für diese Woche sind noch keine Trainings eingetragen.</p>"

    subject = f"🌦️ DWD Vereinswetter: {title_week} ({loc_name})"

    for user in target_users:
        if not user.email:
            continue

        body_html = f"""
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <title>{subject}</title>
        </head>
        <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #09090b; margin: 0; padding: 0; color: #f4f4f5;">
          <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #09090b; padding: 30px 15px;">
            <tr>
              <td align="center">
                <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #121215; border: 1px solid #27272a; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
                  
                  <!-- Header -->
                  <tr>
                    <td style="background: linear-gradient(135deg, #1e3a8a 0%, #0284c7 100%); padding: 25px 30px; border-bottom: 1px solid #0369a1;">
                      <h1 style="margin: 0; font-size: 20px; font-weight: 800; color: #ffffff;">MatchTrack Vereinswetter</h1>
                      <p style="margin: 4px 0 0 0; font-size: 12px; color: #bae6fd; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">{title_week} &bull; {loc_name}</p>
                    </td>
                  </tr>

                  <!-- Main Content -->
                  <tr>
                    <td style="padding: 25px 30px;">
                      <p style="margin: 0 0 16px 0; font-size: 14px; color: #e4e4e7; line-height: 1.5;">
                        Guten Morgen <strong>{user.first_name or user.username}</strong>,<br>
                        hier ist die offizielle DWD-Wettervorhersage für die anstehende Trainingswoche auf unserem Vereinsgelände:
                      </p>

                      <!-- 7-Day Table -->
                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #18181b; border: 1px solid #27272a; border-radius: 12px; margin-bottom: 25px; font-size: 13px;">
                        <thead>
                          <tr style="border-bottom: 1px solid #3f3f46; color: #a1a1aa; font-size: 11px; text-transform: uppercase;">
                            <th style="padding: 10px 8px; text-align: left;">Tag</th>
                            <th style="padding: 10px 8px; text-align: center;">Wetter</th>
                            <th style="padding: 10px 8px; text-align: center;">Temp.</th>
                            <th style="padding: 10px 8px; text-align: center;">Regen</th>
                            <th style="padding: 10px 8px; text-align: right;">Böen</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows_html}
                        </tbody>
                      </table>

                      <h3 style="margin: 0 0 12px 0; font-size: 15px; font-weight: 800; color: #ffffff;">⚽ Geplante Trainingseinheiten dieser Woche:</h3>
                      {trainings_html}

                      <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-top: 25px;">
                        <tr>
                          <td align="center">
                            <a href="https://matchtrack.de/organizer" target="_blank" style="display: inline-block; background-color: #2563eb; color: #ffffff; font-size: 13px; font-weight: 800; text-decoration: none; padding: 12px 28px; border-radius: 10px; text-transform: uppercase; letter-spacing: 0.5px;">
                              📅 Zum Vereins-Organizer
                            </a>
                          </td>
                        </tr>
                      </table>

                    </td>
                  </tr>

                  <!-- Footer -->
                  <tr>
                    <td style="background-color: #09090b; padding: 18px 30px; border-top: 1px solid #27272a; text-align: center; font-size: 11px; color: #71717a;">
                      <p style="margin: 0 0 4px 0;">Wetterprognose Deutscher Wetterdienst (DWD Open Data / MOSMIX).</p>
                      <p style="margin: 0; font-weight: 700; color: #52525b;">MatchTracker Online &bull; Vereinsorganisation & Analyse</p>
                    </td>
                  </tr>

                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
        """
        text_body = f"""Guten Morgen {user.username},

Hier ist dein wöchentlicher Wetterbericht für {loc_name}:
{title_week}

Zum Organizer: https://matchtrack.de/organizer
Dein MatchTracker Team
"""
        try:
            send_email_html(user.email, subject, body_html, text_body=text_body, db=db)
        except Exception as e:
            print(f"[WEATHER-WEEKLY] Failed sending weekly email to {user.email}: {e}")





