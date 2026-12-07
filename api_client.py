"""
api_client.py -- all calls to the Open-Meteo APIs (marine + weather).

get_spot_forecast(spot_key) is the only function app.py calls. It returns
{"ok": True, "spot": name, "days": [...]} or {"ok": False, "error": message}.
Everything else here fetches the data, rates each hour and day, and finds
the best window.
"""
import time
import requests

MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"
WIND_URL = "https://api.open-meteo.com/v1/forecast"
FORECAST_DAYS = 4
TIMEZONE = "Asia/Beirut"
TIMEOUT = 8


def get_marine(lat, long):
    params = {
        "latitude": lat,
        "longitude": long,
        "hourly": "wave_height,swell_wave_height,swell_wave_period,swell_wave_direction,sea_surface_temperature", # Data extarcted
        "timezone": TIMEZONE,
        "forecast_days": FORECAST_DAYS,
        "cell_selection": "sea",
    }
    r = requests.get(MARINE_URL, params=params, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()["hourly"]


def get_wind(lat, long):
    params = {
        "latitude": lat,
        "longitude": long,
        "hourly": "wind_speed_10m,wind_direction_10m,weather_code,temperature_2m", # Data extracted
        "timezone": TIMEZONE,
        "forecast_days": FORECAST_DAYS,
        "wind_speed_unit": "kmh",
    }
    r = requests.get(WIND_URL, params=params, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()["hourly"]


def merge_hourly(marine, wind):
    rows = []
    wind_pos = {t: j for j, t in enumerate(wind["time"])}

    for i in range(len(marine["time"])):

        t = marine["time"][i]
        j = wind_pos.get(t)

        if j is not None:
            wind_speed = wind["wind_speed_10m"][j]
            wind_direction = wind["wind_direction_10m"][j]
            weather_code = wind["weather_code"][j]
            air_temp = wind["temperature_2m"][j]
        else:
            wind_speed = None
            wind_direction = None
            weather_code = None
            air_temp = None

        row = {
            "time": marine["time"][i],
            "wave_height": marine["wave_height"][i],
            "wind_speed": wind_speed,
            "swell_height": marine["swell_wave_height"][i],
            "swell_period": marine["swell_wave_period"][i],
            "swell_direction": marine["swell_wave_direction"][i],
            "wind_direction": wind_direction,
            "weather_code": weather_code,
            "air_temp": air_temp,
            "water_temp": marine["sea_surface_temperature"][i]
        }

        rows.append(row)

    return rows

def angle_diff(a, b):
    d = abs(a - b) % 360
    if d > 180:
        d = 360 - d
    return d


CALM_LIMIT = 3


def wind_condition(wind_speed, wind_dir, wave_dir):
    if wind_speed is None or wind_dir is None or wave_dir is None:
        return "Unavailable"
    if wind_speed < CALM_LIMIT:
        return "Calm"

    diff = angle_diff(wind_dir, wave_dir)

    if diff <= 30:
        return "Onshore"
    elif diff <= 60:
        return "Cross-onshore"
    elif diff <= 120:
        return "Cross-shore"
    elif diff <= 150:
        return "Offshore-ish"
    else:
        return "Offshore"


DANGER_WAVE = 2.5   # meters
DANGER_WIND = 40    # km/h
FLAT_LIMIT = 0.3    # meters, smaller than this is flat


def hour_points(row):
    # Points for one hour, or None if there is not enough data.
    wave = row["wave_height"]

    if wave is None:
        return None
    if wave < FLAT_LIMIT: # Looks like dead code to rate_hour but is used for rate_day since day rating depends on points not labels
        return 0

    # Note that wind speed is checked when we call wind_condition
    label = wind_condition(row["wind_speed"], row["wind_direction"], row["swell_direction"])
    if label == "Unavailable":
        return None

    # Points for wave size (the biggest factor)
    if wave < 0.6:
        points = 2
    elif wave < 1.0:
        points = 4
    else:
        points = 6

    # Points for wind direction
    if label == "Offshore" or label == "Calm":
        points = points + 3
    elif label == "Offshore-ish":
        points = points + 2
    elif label == "Cross-shore":
        points = points + 1
    elif label == "Onshore":
        points = points - 2

    # Penalty for strong wind
    speed = row["wind_speed"]
    if speed > 25:
        points = points - 3
    elif speed > 15:
        points = points - 1

    # Wave period: long period means cleaner, more powerful waves
    period = row["swell_period"]
    if period is not None:
        if period >= 8:
            points = points + 1
        elif period < 5:
            points = points - 1

    return points


def points_to_label(points):
    if points >= 7:
        return "Good"
    elif points >= 4:
        return "Fair"
    else:
        return "Poor"


def rate_hour(row): # Rates the hour and sets dangerous/flat
    wave = row["wave_height"]
    speed = row["wind_speed"]

    # Danger comes first, even if some data is missing
    if wave is not None and wave > DANGER_WAVE:
        return "Dangerous"
    if speed is not None and speed > DANGER_WIND:
        return "Dangerous"

    if wave is None:
        return "Unavailable"
    if wave < FLAT_LIMIT:
        return "Flat"

    points = hour_points(row)
    if points is None:
        return "Unavailable"
    return points_to_label(points)


def rate_day(day_rows):
    total_points = 0
    count = 0
    flat_hours = 0
    dangerous_hours = 0

    for row in day_rows:
        hour = int(row["time"][11:13]) #String format 2026-12-02T22:15, index 11, 12 give 22 here which is current hour
        if hour < FIRST_HOUR or hour > LAST_HOUR:
            continue

        rating = rate_hour(row)
        if rating == "Dangerous":
            dangerous_hours = dangerous_hours + 1
        if rating == "Flat":
            flat_hours = flat_hours + 1

        points = hour_points(row)
        if points is not None:
            total_points = total_points + points
            count = count + 1

    if dangerous_hours > 3:
            return {"label": "Dangerous", "score": None}
    if count == 0:
        return {"label": "Unavailable", "score": None}
    if flat_hours > count / 2:
        return {"label": "Flat", "score": 0}

    average = total_points / count
    return {"label": points_to_label(average), "score": round(average, 1)}


FIRST_HOUR = 6      # daylight hours used for the day rating
LAST_HOUR = 17


def best_window(day_rows):
    times = []
    ratings = []
    for row in day_rows:
        hour = int(row["time"][11:13])
        if hour >= FIRST_HOUR and hour <= LAST_HOUR:
            times.append(row["time"][11:16])
            ratings.append(rate_hour(row))

    if "Good" in ratings:
        target = "Good"
    elif "Fair" in ratings:
        target = "Fair"
    else:
        return None

    best_start = 0
    best_length = 0
    run_start = 0
    run_length = 0

    for i in range(len(ratings)):
        if ratings[i] == target:
            if run_length == 0:
                run_start = i
            run_length = run_length + 1
            if run_length > best_length:
                best_start = run_start
                best_length = run_length
        else:
            run_length = 0

    best_end = best_start + best_length - 1
    return {"start": times[best_start], "end": times[best_end], "rating": target}


def rows_for_day(rows, day): # filters 24x4 rows to get 24 rows for the same day
    day_rows = []
    for row in rows:
        if row["time"][:10] == day:
            day_rows.append(row)
    return day_rows


def wave_range(day_rows):
    """Smallest and biggest wave height during the daylight hours."""
    heights = []
    for row in day_rows:
        hour = int(row["time"][11:13])
        if hour >= FIRST_HOUR and hour <= LAST_HOUR and row["wave_height"] is not None:
            heights.append(row["wave_height"])
    if not heights:
        return None
    return {"min": round(min(heights), 1), "max": round(max(heights), 1)}


def sun_times(daily, day):
    """Sunrise and sunset (HH:MM) for one day, or None if not sent."""
    if daily is None or day not in daily["time"]:
        return None, None
    i = daily["time"].index(day)
    return daily["sunrise"][i][11:16], daily["sunset"][i][11:16] # "2026-12-07T06:30" -> "06:30"


def build_forecast(marine, wind, daily=None):
    """Rate raw Open-Meteo data. Makes no network call."""
    rows = merge_hourly(marine, wind)

    days = []
    for row in rows:
        day = row["time"][:10]
        if day not in days:  # avoids duplicating 23 times for each day at every hour
            days.append(day)

    forecast = []
    for day in days:
        day_rows = rows_for_day(rows, day)

        for row in day_rows:
            row["rating"] = rate_hour(row)
            row["wind_label"] = wind_condition(row["wind_speed"], row["wind_direction"], row["swell_direction"])

        sunrise, sunset = sun_times(daily, day)
        forecast.append({
            "date": day,
            "rating": rate_day(day_rows),
            "window": best_window(day_rows),
            "waves": wave_range(day_rows),
            "hours": day_rows,
            "sunrise": sunrise,
            "sunset": sunset,
        })
    return forecast


def get_forecast(lat, long):
    return build_forecast(get_marine(lat, long), get_wind(lat, long))


SPOTS = {
    "tripoli": {"name": "Tripoli", "lat": 34.45, "long": 35.82},
    "chekka": {"name": "Chekka", "lat": 34.33, "long": 35.72},
    "batroun": {"name": "Batroun", "lat": 34.2553, "long": 35.6581},
    "byblos": {"name": "Byblos", "lat": 34.12, "long": 35.65},
    "beirut": {"name": "Beirut", "lat": 33.90, "long": 35.47},
    "jiyeh": {"name": "Jiyeh", "lat": 33.65, "long": 35.42},
    "sidon": {"name": "Sidon", "lat": 33.56, "long": 35.37},
    "tyre": {"name": "Tyre", "lat": 33.27, "long": 35.19},
}

CACHE_SECONDS = 600 # reuse a forecast for 10 minutes
_cache = {}


def get_spot_forecast(spot_key):
    spot = SPOTS.get(spot_key)
    if spot is None:
        return {"ok": False, "error": "Unknown spot."}
    
    saved = _cache.get(spot_key)
    if saved is not None and time.time() - saved["time"] < CACHE_SECONDS:
        return saved["result"]

    try:
        days = get_forecast(spot["lat"], spot["long"])
    except (requests.exceptions.RequestException, KeyError):
        return {"ok": False, "error": "Forecast service is unavailable. Try again later."}

    result = {"ok": True, "spot": spot["name"], "days": days}
    _cache[spot_key] = {"time": time.time(), "result": result} # we wrap the result and add time to track expiry
    return result