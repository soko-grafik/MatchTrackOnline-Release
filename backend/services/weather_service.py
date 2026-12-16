import json
import time
import urllib.request
import urllib.parse
from datetime import datetime, date, timedelta
from typing import Optional, List, Dict, Any

# Simple in-memory cache: key -> (timestamp, data)
_WEATHER_CACHE: Dict[str, tuple[float, Any]] = {}
CACHE_TTL_SECONDS = 2700  # 45 minutes


def _fetch_json(url: str, headers: Optional[Dict[str, str]] = None, timeout: int = 10) -> Optional[Any]:
    req_headers = {
        "User-Agent": "MatchTrackOnline/1.0 (weather@matchtrack.de; DWD Open Data Integration)",
        "Accept": "application/json"
    }
    if headers:
        req_headers.update(headers)

    req = urllib.request.Request(url, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            if response.status == 200:
                body = response.read().decode("utf-8")
                return json.loads(body)
    except Exception as e:
        print(f"[WEATHER SERVICE] Error fetching {url}: {e}")
    return None


def get_dwd_forecast(lat: float, lon: float, target_date: date) -> List[Dict[str, Any]]:
    """
    Fetches hourly weather forecast from DWD MOSMIX (via Bright Sky API) for a given day.
    Falls back to Open-Meteo DWD ICON if Bright Sky is unavailable.
    """
    date_str = target_date.strftime("%Y-%m-%d")
    cache_key = f"forecast_{round(lat, 3)}_{round(lon, 3)}_{date_str}"

    now = time.time()
    if cache_key in _WEATHER_CACHE:
        cached_time, cached_data = _WEATHER_CACHE[cache_key]
        if now - cached_time < CACHE_TTL_SECONDS:
            return cached_data

    # 1. Primary: Bright Sky (DWD MOSMIX)
    bright_sky_url = f"https://api.brightsky.dev/weather?lat={lat:.4f}&lon={lon:.4f}&date={date_str}"
    data = _fetch_json(bright_sky_url)

    if data and "weather" in data and isinstance(data["weather"], list) and len(data["weather"]) > 0:
        result = data["weather"]
        _WEATHER_CACHE[cache_key] = (now, result)
        return result

    # 2. Fallback: Open-Meteo DWD ICON-D2
    open_meteo_url = (
        f"https://api.open-meteo.com/v1/dwd-icon?latitude={lat:.4f}&longitude={lon:.4f}"
        f"&start_date={date_str}&end_date={date_str}"
        f"&hourly=temperature_2m,precipitation,snowfall,wind_gusts_10m,weather_code"
        f"&timezone=auto"
    )
    om_data = _fetch_json(open_meteo_url)
    if om_data and "hourly" in om_data:
        h = om_data["hourly"]
        times = h.get("time", [])
        temps = h.get("temperature_2m", [])
        precips = h.get("precipitation", [])
        snows = h.get("snowfall", [])
        gusts = h.get("wind_gusts_10m", [])
        wcodes = h.get("weather_code", [])

        normalized = []
        for i in range(len(times)):
            t_iso = times[i]
            temp = temps[i] if i < len(temps) else None
            precip = precips[i] if i < len(precips) else 0.0
            snow = snows[i] if i < len(snows) else 0.0
            gust = gusts[i] if i < len(gusts) else 0.0
            wcode = wcodes[i] if i < len(wcodes) else 0

            # Condition mapping
            condition = "dry"
            icon = "clear-day"
            if snow and snow > 0:
                condition = "snow"
                icon = "snow"
            elif precip and precip > 0:
                condition = "rain"
                icon = "rain"
            elif wcode >= 80:
                condition = "rain"
                icon = "rain"
            elif wcode >= 51:
                condition = "rain"
                icon = "rain"
            elif wcode >= 1:
                condition = "cloudy"
                icon = "cloudy"

            normalized.append({
                "timestamp": t_iso,
                "temperature": temp,
                "precipitation": precip,
                "wind_gust_speed": gust,
                "condition": condition,
                "icon": icon
            })

        if normalized:
            _WEATHER_CACHE[cache_key] = (now, normalized)
            return normalized

    return []


def get_dwd_alerts(lat: float, lon: float) -> List[Dict[str, Any]]:
    """
    Fetches official severe weather warnings (Amtliche Unwetterwarnungen des DWD)
    from Bright Sky / DWD CAP alerts.
    """
    cache_key = f"alerts_{round(lat, 3)}_{round(lon, 3)}"
    now = time.time()
    if cache_key in _WEATHER_CACHE:
        cached_time, cached_data = _WEATHER_CACHE[cache_key]
        if now - cached_time < 900:  # 15 minutes for alerts
            return cached_data

    url = f"https://api.brightsky.dev/alerts?lat={lat:.4f}&lon={lon:.4f}"
    data = _fetch_json(url)
    if data and "alerts" in data and isinstance(data["alerts"], list):
        alerts = data["alerts"]
        _WEATHER_CACHE[cache_key] = (now, alerts)
        return alerts

    return []


def parse_iso_hour(iso_str: str) -> Optional[datetime]:
    """Parses various ISO timestamp formats safely."""
    try:
        # Handle +01:00 or Z
        if iso_str.endswith("Z"):
            iso_str = iso_str[:-1] + "+00:00"
        return datetime.fromisoformat(iso_str)
    except Exception:
        try:
            return datetime.strptime(iso_str[:19], "%Y-%m-%dT%H:%M:%S")
        except Exception:
            return None


def evaluate_event_weather(event, settings) -> Dict[str, Any]:
    """
    Evaluates weather forecast during the training event window (start_time to end_time).
    Returns whether warning conditions are met and details for notifications.
    """
    lat = getattr(settings, "weather_latitude", 52.52) or 52.52
    lon = getattr(settings, "weather_longitude", 13.41) or 13.41
    temp_threshold = getattr(settings, "weather_temp_threshold", 5.0) or 5.0
    wind_threshold = getattr(settings, "weather_wind_threshold", 50.0) or 50.0
    warn_rain = getattr(settings, "weather_warn_rain", True)
    warn_snow = getattr(settings, "weather_warn_snow", True)

    target_date = event.start_time.date()
    forecast_hours = get_dwd_forecast(lat, lon, target_date)
    alerts = get_dwd_alerts(lat, lon)

    # Filter hourly forecasts during event start_time and end_time
    event_start = event.start_time
    event_end = event.end_time

    matching_hours = []
    for h in forecast_hours:
        ts = parse_iso_hour(h.get("timestamp", ""))
        if not ts:
            continue
        # Compare local time ignoring timezone offset discrepancies
        ts_naive = ts.replace(tzinfo=None)
        # Include hours overlapping event
        if (event_start - timedelta(minutes=45)) <= ts_naive <= (event_end + timedelta(minutes=45)):
            matching_hours.append(h)

    # If no exact match (e.g. boundary issue), fallback to entire target date
    if not matching_hours:
        matching_hours = forecast_hours

    # Metrics
    temps = [h["temperature"] for h in matching_hours if h.get("temperature") is not None]
    precips = [h.get("precipitation") or 0.0 for h in matching_hours]
    gusts = [h.get("wind_gust_speed") or 0.0 for h in matching_hours]
    conditions = [h.get("condition") or "dry" for h in matching_hours]

    min_temp = min(temps) if temps else 10.0
    max_temp = max(temps) if temps else 10.0
    max_precip = max(precips) if precips else 0.0
    sum_precip = sum(precips) if precips else 0.0
    max_gust = max(gusts) if gusts else 0.0

    has_warning = False
    warning_reasons = []

    # 1. Rain check
    is_rain = False
    if warn_rain:
        if sum_precip > 0.05 or any(c in ["rain", "sleet"] for c in conditions):
            is_rain = True
            has_warning = True
            warning_reasons.append(f"🌧️ Regen vorhergesagt ({sum_precip:.1f} mm Niederschlag)")

    # 2. Snow check
    is_snow = False
    if warn_snow:
        if any("snow" in c or c == "sleet" for c in conditions):
            is_snow = True
            has_warning = True
            warning_reasons.append("❄️ Schneefall / winterliche Glätte")

    # 3. Storm check
    is_storm = False
    if max_gust >= wind_threshold:
        is_storm = True
        has_warning = True
        warning_reasons.append(f"💨 Sturmböen bis {max_gust:.0f} km/h")
    else:
        # Check active DWD storm alerts
        for a in alerts:
            headline = (a.get("headline_de") or a.get("event_de") or "").lower()
            if "sturm" in headline or "windböen" in headline or "orkan" in headline:
                is_storm = True
                has_warning = True
                warning_reasons.append(f"⚠️ Amtliche DWD Warnung: {a.get('headline_de', 'Sturm')}")
                break

    # 4. Temperature check (< 5°C threshold)
    is_cold = False
    if min_temp < temp_threshold:
        is_cold = True
        has_warning = True
        warning_reasons.append(f"🥶 Kälte: nur {min_temp:.1f}°C während des Trainings (unter {temp_threshold:.0f}°C)")

    # Summary string
    summary_parts = []
    if is_cold:
        summary_parts.append(f"{min_temp:.1f}°C")
    else:
        summary_parts.append(f"{min_temp:.1f}–{max_temp:.1f}°C")

    if is_snow:
        summary_parts.append("Schneefall")
    elif is_rain:
        summary_parts.append(f"Regen ({sum_precip:.1f}mm)")
    elif "cloudy" in conditions:
        summary_parts.append("Bewölkt")
    else:
        summary_parts.append("Trocken")

    if is_storm:
        summary_parts.append(f"Böen {max_gust:.0f} km/h")

    summary_text = ", ".join(summary_parts)

    return {
        "has_warning": has_warning,
        "warning_reasons": warning_reasons,
        "summary_text": summary_text,
        "min_temp": round(min_temp, 1),
        "max_temp": round(max_temp, 1),
        "sum_precip": round(sum_precip, 1),
        "max_gust": round(max_gust, 1),
        "is_rain": is_rain,
        "is_snow": is_snow,
        "is_storm": is_storm,
        "is_cold": is_cold,
        "conditions": list(set(conditions)),
        "hours_checked": len(matching_hours)
    }


def get_weekly_weather_forecast(lat: float, lon: float, start_monday: Optional[date] = None) -> Dict[str, Any]:
    """
    Returns a structured 7-day forecast from Monday through Sunday.
    """
    if not start_monday:
        today = date.today()
        # Find Monday of this week (weekday() 0 = Monday)
        start_monday = today - timedelta(days=today.weekday())

    weekdays_de = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
    days = []

    for i in range(7):
        current_day = start_monday + timedelta(days=i)
        day_forecast = get_dwd_forecast(lat, lon, current_day)

        if day_forecast:
            temps = [h["temperature"] for h in day_forecast if h.get("temperature") is not None]
            precips = [h.get("precipitation") or 0.0 for h in day_forecast]
            gusts = [h.get("wind_gust_speed") or 0.0 for h in day_forecast]
            conditions = [h.get("condition") or "dry" for h in day_forecast]
            icons = [h.get("icon") or "clear-day" for h in day_forecast]

            t_min = min(temps) if temps else 0.0
            t_max = max(temps) if temps else 0.0
            p_sum = sum(precips) if precips else 0.0
            w_max = max(gusts) if gusts else 0.0

            # Predominant condition
            if any("snow" in c for c in conditions):
                dom_cond = "Schnee"
                dom_icon = "snow"
            elif any("rain" in c for c in conditions) or p_sum > 0.3:
                dom_cond = "Regen"
                dom_icon = "rain"
            elif any("cloud" in c for c in conditions):
                dom_cond = "Bewölkt"
                dom_icon = "cloudy"
            else:
                dom_cond = "Sonnig"
                dom_icon = "clear-day"

            days.append({
                "date": current_day.strftime("%Y-%m-%d"),
                "date_display": current_day.strftime("%d.%m."),
                "weekday": weekdays_de[current_day.weekday()],
                "temp_min": round(t_min, 1),
                "temp_max": round(t_max, 1),
                "precip_sum": round(p_sum, 1),
                "wind_gust_max": round(w_max, 1),
                "condition": dom_cond,
                "icon": dom_icon
            })
        else:
            days.append({
                "date": current_day.strftime("%Y-%m-%d"),
                "date_display": current_day.strftime("%d.%m."),
                "weekday": weekdays_de[current_day.weekday()],
                "temp_min": "-",
                "temp_max": "-",
                "precip_sum": 0.0,
                "wind_gust_max": 0.0,
                "condition": "Keine Daten",
                "icon": "cloudy"
            })

    end_sunday = start_monday + timedelta(days=6)
    return {
        "start_date": start_monday.strftime("%Y-%m-%d"),
        "end_date": end_sunday.strftime("%Y-%m-%d"),
        "title": f"Woche vom {start_monday.strftime('%d.%m.')} bis {end_sunday.strftime('%d.%m.%Y')}",
        "days": days
    }


def geocode_address(query: str) -> Optional[Dict[str, Any]]:
    """
    Geocodes an address or club location via OpenStreetMap Nominatim.
    """
    if not query or not query.strip():
        return None

    clean_query = query.strip()
    encoded = urllib.parse.quote(clean_query)
    url = f"https://nominatim.openstreetmap.org/search?q={encoded}&format=json&limit=1&addressdetails=1"

    data = _fetch_json(url)
    if data and isinstance(data, list) and len(data) > 0:
        item = data[0]
        try:
            return {
                "latitude": float(item.get("lat")),
                "longitude": float(item.get("lon")),
                "display_name": item.get("display_name", clean_query),
                "address": item.get("address", {})
            }
        except (ValueError, TypeError):
            pass
    return None
