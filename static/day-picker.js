// NEW: day picker — show ONE forecast day at a time.
//
// forecast.js puts the days into #forecast-days, then fires "forecast:loaded"
// with the same data as JSON (event.detail.days). This file turns each
// <section class="day" data-date="YYYY-MM-DD"> into a tab panel and builds the
// day cards (Today, Tomorrow, "Tue 8 Dec": rating, waves) inside
// .sw-slot--daypicker. Switching days only hides/shows panels: no refetch.
// It also fills in each day's hero card (sky icon + word, air and water
// temperature, wind in words, a one-line summary), puts the surf-rating icon
// in front of every rating word, flags strong wind with the wind icon, builds
// the detail tiles (swell, wind, water, light) and draws the selected day's
// hour-by-hour view (Chart.js chart + aligned rows, see drawChart). Every day is
// filled in once, when the forecast arrives, so switching days changes
// everything in one step.
//
// Keyboard (WAI-ARIA tabs pattern): Left/Right arrows move between days,
// Home/End jump to the first/last day, Tab moves into the visible day.

(function () {
  "use strict";

  var STRONG_WIND = 25;   // km/h: above this, the wind icon shows (hero, chart rows)

  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MS_PER_DAY = 24 * 60 * 60 * 1000;

  // ---------- dates (no timezone shifting) ----------

  // "2026-12-08" -> {y: 2026, m: 12, d: 8}. Never use new Date("YYYY-MM-DD"):
  // it is read as UTC midnight and can show the previous day in some timezones.
  function parseIsoDate(iso) {
    var p = iso.split("-");
    return { y: Number(p[0]), m: Number(p[1]), d: Number(p[2]) };
  }

  // Whole-day number for a calendar date, so two dates can be subtracted.
  function dayNumber(date) {
    return Math.round(Date.UTC(date.y, date.m - 1, date.d) / MS_PER_DAY);
  }

  // Today's calendar date in the forecast's time zone (Beirut).
  function todayInForecastZone() {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: SurfWindow.TIME_ZONE, year: "numeric", month: "numeric", day: "numeric"
      }).formatToParts(new Date());
      var get = function (type) {
        return Number(parts.filter(function (x) { return x.type === type; })[0].value);
      };
      return { y: get("year"), m: get("month"), d: get("day") };
    } catch (e) {
      var now = new Date(); // very old browser: fall back to the visitor's own clock
      return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
    }
  }

  // "Tue 8 Dec"
  function shortDate(date) {
    var weekday = new Date(Date.UTC(date.y, date.m - 1, date.d)).getUTCDay();
    return WEEKDAYS[weekday] + " " + date.d + " " + MONTHS[date.m - 1];
  }

  // "Today", "Tomorrow", otherwise "Tue 8 Dec"
  function friendlyLabel(iso, today) {
    var date = parseIsoDate(iso);
    var diff = dayNumber(date) - dayNumber(today);
    if (diff === 0) return "Today";
    if (diff === 1) return "Tomorrow";
    return shortDate(date);
  }

  // ---------- weather and surf: icons, day numbers, the one-line summary ----------

  var WINDY = 15;                       // km/h: above this the wind costs points in api_client.py

  // Open-Meteo WMO weather_code -> the name of an icon in static/img/icons/.
  function weatherIcon(code) {
    if (code === 0) return "sunny";
    if (code === 1 || code === 2) return "partly_cloudy_day";
    if (code === 3) return "cloud";
    if (code === 45 || code === 48) return "foggy";
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rainy";      // drizzle, rain, showers
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "cloud";      // snow: no snow icon
    if (code >= 95 && code <= 99) return "thunderstorm";
    return "cloud";                                                                     // unknown or missing
  }
  var ICON_WORDS = {      // one word under the sky icon in the hero card
    sunny: "Sunny", partly_cloudy_day: "Partly cloudy", cloud: "Cloudy",
    foggy: "Fog", rainy: "Rain", thunderstorm: "Storms"
  };

  // Surf rating -> its icon in static/img/icons/. null = word + colour only.
  function ratingIcon(label) {
    if (label === "Flat") return "flat";
    if (label === "Poor") return "poor";
    if (label === "Fair") return "waves";
    if (label === "Good") return "surfing";
    if (label === "Dangerous") return "tsunami";
    return null;                                   // Unavailable: the word alone
  }

  // <span class="sw-icon sw-icon--wind">: CSS draws the icon file in the current colour.
  function iconElement(name, label) {
    var el = document.createElement("span");
    el.className = "sw-icon sw-icon--" + name;
    if (label) { el.setAttribute("role", "img"); el.setAttribute("aria-label", label); }
    else el.setAttribute("aria-hidden", "true");  // decorative: a word is always next to it
    return el;
  }

  // Put the rating icon in front of every rating word inside `root`
  // (pills, the hero's big answer). The word and colour always stay.
  function addRatingIcons(root) {
    Array.prototype.forEach.call(root.querySelectorAll(".sw-rating, .sw-now__rating"), function (el) {
      var name = ratingIcon(el.textContent.trim());
      if (!name || el.querySelector(".sw-icon")) return;
      el.insertBefore(iconElement(name), el.firstChild);
      el.classList.add("has-icon");                // CSS hides the plain dot
    });
  }

  function strongWindIcon() { return iconElement("wind", "Strong wind"); }

  // "Offshore", "Calm"... or null when the hour has no wind label.
  function windSide(h) {
    return h.wind_label && h.wind_label !== "Unavailable" ? h.wind_label : null;
  }

  // Wind sides are always written in full ("Cross-onshore", never "X-onshore"):
  // the hero sizes its text to fit them (theme.css), and the chart's hour columns
  // keep the side in their title, the tooltip and the screen-reader text.

  // The day's hours (the hours the app rates, same as api_client.py).
  function daylight(day) {
    return day.hours.filter(function (h) {
      var hour = Number(h.time.slice(11, 13));
      return hour >= SurfWindow.FIRST_HOUR && hour <= SurfWindow.LAST_HOUR;
    });
  }

  // Is this hour ("06:00") in the dark? "before" first light, "after" last light,
  // or null. Uses the day's sunrise/sunset ("06:30"); no sun times = never dark.
  // Display only: the rating of the hour comes from api_client.py, unchanged.
  function darkness(day, time) {
    if (day.sunrise && time < day.sunrise) return "before";
    if (day.sunset && time > day.sunset) return "after";
    return null;
  }

  // All non-missing values of one field, e.g. values(hours, "air_temp").
  function values(hours, key) {
    return hours.map(function (h) { return h[key]; })
                .filter(function (v) { return v !== null && v !== undefined; });
  }

  function average(list) {
    if (!list.length) return null;
    return list.reduce(function (a, b) { return a + b; }, 0) / list.length;
  }

  // The value that appears most often (ties: the one seen first).
  function mostCommon(list) {
    var counts = {}, best = null;
    list.forEach(function (v) {
      counts[v] = (counts[v] || 0) + 1;
      if (best === null || counts[v] > counts[best]) best = v;
    });
    return best;
  }

  // Average of compass directions in degrees, done with vectors so that
  // 350 and 10 average to 0 (north), not 180.
  function meanDirection(list) {
    if (!list.length) return null;
    var x = 0, y = 0;
    list.forEach(function (d) {
      x += Math.cos(d * Math.PI / 180);
      y += Math.sin(d * Math.PI / 180);
    });
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  // 225 -> "SW"
  function compassPoint(deg) {
    return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];
  }

  // Arrow pointing where the wind or swell travels. Open-Meteo gives where it
  // comes FROM, so the arrow is turned the other way (+180 degrees).
  function travelArrow(fromDeg, className) {
    var box = document.createElement("span");
    box.innerHTML = '<svg class="' + className + '" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<path d="M8 13.5V2.5M3.5 7 8 2.5 12.5 7" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round"/></svg>';
    box.firstChild.style.transform = "rotate(" + (fromDeg + 180) + "deg)";
    return box.firstChild;
  }

  // "SW" -> "south-west" (the tiles say it in words)
  var POINT_NAMES = { N: "north", NE: "north-east", E: "east", SE: "south-east",
                      S: "south", SW: "south-west", W: "west", NW: "north-west" };

  // A rough wetsuit guide from the water temperature in °C.
  function wetsuit(t) {
    if (t >= 24) return "Boardshorts";
    if (t >= 22) return "Rash vest or thin shorty";
    if (t >= 19) return "Shorty";
    if (t >= 17) return "3/2 full suit";
    return "4/3 full suit";
  }

  // The day's sky in one icon. Rain and storms win over the most common sky,
  // so a rainy day never reads "Partly cloudy" just because some hours were dry.
  function dayIcon(hours) {
    var icons = hours.map(function (h) { return weatherIcon(h.weather_code); });
    function count(name) { return icons.filter(function (x) { return x === name; }).length; }
    if (count("thunderstorm") >= 1) return "thunderstorm";
    if (count("rainy") >= 2) return "rainy";            // 2+ rainy daylight hours = a rainy day
    return mostCommon(icons) || "cloud";
  }

  function temperature(t) { return t === null ? "\u2013" : Math.round(t) + "\u00b0C"; }

  // "Light offshore", "Strong cross-onshore", "Calm". Same limits as api_client.py.
  function windWords(hours) {
    var speed = average(values(hours, "wind_speed"));
    if (speed === null) return "\u2013";
    if (speed < 3) return "Calm";
    var strength = speed <= WINDY ? "Light" : speed <= STRONG_WIND ? "Moderate" : speed <= 40 ? "Strong" : "Very strong";
    var side = mostCommon(hours.map(windSide).filter(function (s) { return s && s !== "Calm"; }));
    return side ? strength + " " + side.toLowerCase() : strength;
  }

  // A Dangerous day's best window, said as a calmer spell (the hero's label
  // becomes "Calmer spell"): "From 13:00", "Until 10:00", "Around 13:00" or
  // "11:00 to 14:00". `hours` are the day's hours, to know where the day ends.
  function calmerWords(win, hours) {
    var first = hours.length ? hours[0].time.slice(11, 16) : null;
    var last = hours.length ? hours[hours.length - 1].time.slice(11, 16) : null;
    if (win.start === win.end) return "Around " + win.start;
    if (win.end === last) return "From " + win.start;
    if (win.start === first) return "Until " + win.end;
    return win.start + " to " + win.end;
  }

  // NEW: the current hour (0-23) in the forecast's time zone (Beirut), or null
  function hourInForecastZone() {
    try {
      var parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: SurfWindow.TIME_ZONE, hour: "2-digit", hour12: false
      }).formatToParts(new Date());
      return Number(parts.filter(function (x) { return x.type === "hour"; })[0].value) % 24;
    } catch (e) { return null; }
  }

  // NEW: today's best window is over once its last hour has gone by (end "10:00" = until 11:00)
  function windowPassed(win, isToday) {
    var now = isToday && win ? hourInForecastZone() : null;
    return now !== null && now > Number(win.end.slice(0, 2));
  }
  // /NEW

  // "this morning", "around midday", "in the afternoon", "all day"
  function whenWords(start, end, isToday) {
    var from = Number(start.slice(0, 2)), to = Number(end.slice(0, 2));
    if (from <= SurfWindow.FIRST_HOUR + 1 && to >= SurfWindow.LAST_HOUR - 1) return "all day";
    if (from >= 11 && from < 14) return "around midday";
    return (isToday ? "this " : "in the ") + (from < 11 ? "morning" : "afternoon");
  }

  // One short sentence from the data:
  //  1. dangerous, flat or missing days get a fixed line;
  //  2. otherwise: how the waves are and when (from the best window),
  //  3. plus at most one heads-up: the wind picking up, else rain or storms.
  function daySentence(day, hours, isToday) {
    var label = day.rating.label;
    if (label === "Dangerous") return "Big, wild sea. Best enjoyed from the beach.";
    if (label === "Flat") return "Flat as a lake. Maybe a swim instead.";
    if (label === "Unavailable") return "Not enough data to call this one.";

    var text = !day.window ? "Messy waves all day"
      : (day.window.rating === "Good" ? "Clean waves " : "Rideable waves ") +
        whenWords(day.window.start, day.window.end, isToday);

    for (var i = 1; i < hours.length; i++) {              // first hour the wind turns strong
      var before = hours[i - 1].wind_speed, now = hours[i].wind_speed;
      if (before !== null && now !== null && before <= WINDY && now > WINDY) {
        return text + ", wind picks up from " + hours[i].time.slice(11, 16) + ".";
      }
    }
    for (var j = 0; j < hours.length; j++) {              // else: first rain or storm
      var sky = weatherIcon(hours[j].weather_code);
      if (sky === "rainy" || sky === "thunderstorm") {
        return text + (sky === "rainy" ? ", showers around " : ", storms around ") + hours[j].time.slice(11, 16) + ".";
      }
    }
    return text + ".";
  }

  // Hero card: sky icon + word, temperatures, wind, sentence (and, on a
  // Dangerous day, the best window as a calmer spell).
  function fillDay(panel, day, hours, isToday) {
    var sky = dayIcon(hours);
    var box = panel.querySelector(".sw-now__sky");
    if (box) {
      var skyIcon = document.createElement("span");  // the only weather icon on the page
      skyIcon.className = "sw-wx sw-wx--" + sky;
      skyIcon.setAttribute("aria-hidden", "true");   // the word next to it says it
      box.appendChild(skyIcon);
      var word = document.createElement("span");
      word.className = "sw-now__sky-word";
      word.textContent = ICON_WORDS[sky];
      box.appendChild(word);
    }
    var air = Math.max.apply(null, values(hours, "air_temp"));
    var facts = {
      air: temperature(isFinite(air) ? air : null),               // warmest daylight hour
      water: temperature(average(values(hours, "water_temp")))
    };
    Object.keys(facts).forEach(function (key) {
      var dd = panel.querySelector('[data-fact="' + key + '"]');
      if (dd) dd.textContent = facts[key];
    });
    var speed = average(values(hours, "wind_speed"));
    var wind = panel.querySelector('[data-fact="wind"]');
    if (wind) {
      wind.textContent = windWords(hours);                  // full words: "Strong cross-onshore"
      if (speed !== null && speed > STRONG_WIND) wind.insertBefore(strongWindIcon(), wind.firstChild);
    }
    // Dangerous day: "Calmer spell · From 13:00", not a "Best window" with a Fair/Good badge
    var spell = panel.querySelector(".sw-fact--window");
    if (spell && day.rating.label === "Dangerous" && day.window) {
      spell.querySelector("dt").textContent = "Calmer spell";
      spell.querySelector("dd").textContent = calmerWords(day.window, hours);
    }
    // NEW: today, once the best window has gone by, say so instead of offering it as still to come
    if (spell && day.rating.label !== "Dangerous" && windowPassed(day.window, isToday)) {
      spell.querySelector("dt").textContent = "Best window (passed)";
      spell.classList.add("is-passed");
    }
    // /NEW
    var line = panel.querySelector(".sw-now__sentence");
    if (line) line.textContent = daySentence(day, hours, isToday);
  }

  // ---------- detail tiles ----------

  // Four tiles under the chart, each with one headline figure, a supporting line
  // and one small drawing (inline SVG / CSS, decorative: the words say it all):
  //  - swell: height \u00b7 period, where it comes from, a compass;
  //  - wind: average speed, its strength and side, where it comes from, a compass;
  //  - water: temperature, the wetsuit hint, a cold-to-warm scale with a marker;
  //  - light: the day's length, a daylight arc from first light to last light.
  // Daylight hours only, from the data already loaded.

  // A compass rose: a ring with ticks (the north one longer), a dot on the ring
  // where the wind or swell comes FROM and an arrow across to where it goes.
  function compassRose(fromDeg) {
    var ticks = "";
    for (var a = 45; a < 360; a += 45) {
      var r = a % 90 === 0 ? 23.5 : 25, s = Math.sin(a * Math.PI / 180), c = -Math.cos(a * Math.PI / 180);
      ticks += "M" + (s * 27).toFixed(2) + " " + (c * 27).toFixed(2) + "L" + (s * r).toFixed(2) + " " + (c * r).toFixed(2);
    }
    var box = document.createElement("span");
    box.className = "sw-rose";
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = '<svg viewBox="-32 -32 64 64" focusable="false">' +
      '<circle class="sw-rose__ring" r="27"/>' +
      '<path class="sw-rose__ticks" d="' + ticks + '"/>' +
      '<path class="sw-rose__north" d="M0 -27V-21"/>' +
      '<g transform="rotate(' + Math.round(fromDeg) + ')">' +
        '<path class="sw-rose__arrow" d="M0 -18V15M-5 10 0 15 5 10"/>' +
        '<circle class="sw-rose__from" cy="-27" r="3.5"/>' +
      '</g></svg>';
    return box;
  }

  // Water: a cold-to-warm bar with a marker at today's temperature, and faint
  // notches where the wetsuit hint changes (17, 19, 22, 24 \u00b0C, as in wetsuit()).
  var WATER_COLD = 14, WATER_WARM = 30;    // \u00b0C at the bar's ends: the Lebanese sea's year, with some room
  function waterScale(t) {
    function at(v) { return Math.max(0, Math.min(1, (v - WATER_COLD) / (WATER_WARM - WATER_COLD))) * 100 + "%"; }
    var box = document.createElement("div");
    box.className = "sw-scale";
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = '<span class="sw-scale__bar">' +
      [17, 19, 22, 24].map(function (v) { return '<span class="sw-scale__notch" style="left:' + at(v) + '"></span>'; }).join("") +
      '<span class="sw-scale__mark" style="left:' + at(t) + '"></span></span>' +
      '<span class="sw-scale__ends"><span>Cold</span><span>Warm</span></span>';
    return box;
  }

  // Light: a soft arc over the horizon, first light at its left foot, last light
  // at its right foot (the times sit right under them). `now` (0 to 1, today only,
  // while it's light) puts a sun on the arc at the current time; otherwise no sun.
  function daylightArc(now) {
    var box = document.createElement("div");
    box.className = "sw-arc";
    box.setAttribute("aria-hidden", "true");
    var sun = "";
    if (now !== null && now !== undefined) {
      var angle = Math.PI * (1 - now);                    // left foot (pi) -> top (pi/2) -> right foot (0)
      sun = '<span class="sw-arc__sun" style="left:' + (50 + 50 * Math.cos(angle)).toFixed(2) +
            '%;top:' + (100 - 100 * Math.sin(angle)).toFixed(2) + '%"></span>';
    }
    box.innerHTML = '<span class="sw-arc__sky">' + sun + '</span><span class="sw-arc__horizon"></span>';
    return box;
  }

  // Where "now" is between first and last light today (0 to 1), in Beirut time;
  // null before first light, after last light, or without the times.
  function daylightNow(first, last) {
    if (!first || !last) return null;
    try {
      var parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: SurfWindow.TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false
      }).formatToParts(new Date());
      var get = function (type) { return Number(parts.filter(function (x) { return x.type === type; })[0].value); };
      var mins = function (hhmm) { return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)); };
      var t = (get("hour") % 24 * 60 + get("minute") - mins(first)) / (mins(last) - mins(first));
      return t >= 0 && t <= 1 ? t : null;
    } catch (e) { return null; }
  }

  // "06:30", "16:27" -> "9 h 57 min" (null without both times)
  function dayLength(first, last) {
    if (!first || !last) return null;
    var m = (Number(last.slice(0, 2)) * 60 + Number(last.slice(3, 5))) -
            (Number(first.slice(0, 2)) * 60 + Number(first.slice(3, 5)));
    if (!(m > 0)) return null;
    return { h: Math.floor(m / 60), min: m % 60 };
  }

  function fillTiles(panel, day, hours, isToday) {
    var list = panel.querySelector(".sw-tiles");
    if (!list) return;

    // A figure with a smaller unit: figure([["2.2", "m"], ["7", "s"]], " \u00b7 ")
    function figure(parts, joiner) {
      var p = document.createElement("p");
      p.className = "sw-tile__value";
      parts.forEach(function (part, i) {
        if (i) p.appendChild(document.createTextNode(joiner));
        p.appendChild(document.createTextNode(part[0]));
        var u = document.createElement("span");
        u.className = "sw-tile__unit";
        u.textContent = part[1];
        p.appendChild(u);
      });
      return p;
    }
    function dash() {
      var p = document.createElement("p");
      p.className = "sw-tile__value";
      p.textContent = "\u2013";
      return p;
    }
    function line(text, className) {
      var p = document.createElement("p");
      p.className = className || "sw-tile__detail";
      p.textContent = text;
      return p;
    }
    // <li class="sw-tile sw-tile--swell">: title, then the words (+ the drawing
    // beside them, `side`, or under them, `below`)
    function tile(kind, title, icon, words, side, below) {
      var li = document.createElement("li");
      li.className = "sw-panel sw-tile sw-tile--" + kind;
      var h = document.createElement("h3");
      h.className = "sw-tile__title";
      if (icon) h.appendChild(iconElement(icon));
      h.appendChild(document.createTextNode(title));
      li.appendChild(h);
      var body = document.createElement("div");
      body.className = "sw-tile__body";
      var text = document.createElement("div");
      text.className = "sw-tile__text";
      words.forEach(function (w) { if (w) text.appendChild(w); });
      body.appendChild(text);
      if (side) body.appendChild(side);
      li.appendChild(body);
      if (below) li.appendChild(below);
      list.appendChild(li);
    }
    function from(deg) { return "From the " + POINT_NAMES[compassPoint(deg)]; }

    // Swell: "2.2 m \u00b7 7 s", from the west
    var swellHeight = average(values(hours, "swell_height"));
    var swellPeriod = average(values(hours, "swell_period"));
    var swellFrom = meanDirection(values(hours, "swell_direction"));
    var swellParts = [];
    if (swellHeight !== null) swellParts.push([swellHeight.toFixed(1), " m"]);
    if (swellPeriod !== null) swellParts.push([String(Math.round(swellPeriod)), " s"]);
    tile("swell", "Swell", "waves",
      [swellParts.length ? figure(swellParts, " \u00b7 ") : dash(),
       swellFrom === null ? null : line(from(swellFrom))],
      swellFrom === null ? null : compassRose(swellFrom));

    // Wind: "27 km/h", "Strong cross-onshore", from the south-west
    var windSpeed = average(values(hours, "wind_speed"));
    var windFrom = meanDirection(values(hours, "wind_direction"));
    tile("wind", "Wind", "wind",
      [windSpeed === null ? dash() : figure([[String(Math.round(windSpeed)), " km/h"]]),
       windSpeed === null ? null : line(windWords(hours).replace(/^./, function (c) { return c.toUpperCase(); }), "sw-tile__detail sw-tile__detail--strong"),
       windFrom === null ? null : line(from(windFrom))],
      windFrom === null ? null : compassRose(windFrom));

    // Water: "22\u00b0C", the wetsuit hint, a cold-to-warm scale
    var water = average(values(hours, "water_temp"));
    tile("water", "Water", "thermostat",
      [water === null ? dash() : figure([[String(Math.round(water)), "\u00b0C"]]),
       water === null ? null : line(wetsuit(water), "sw-tile__detail sw-tile__detail--strong"),
       water === null ? null : line("Wetsuit guide only", "sw-tile__note")],
      null,
      water === null ? null : waterScale(water));

    // Light: "9 h 57 min" of daylight, an arc from first light to last light
    var length = dayLength(day.sunrise, day.sunset);
    var times = document.createElement("div");
    times.className = "sw-arc__times";
    [["First light", day.sunrise], ["Last light", day.sunset]].forEach(function (t) {
      var p = document.createElement("p");
      p.className = "sw-arc__time";
      var b = document.createElement("strong");
      b.textContent = t[1] || "\u2013";
      p.appendChild(b);
      p.appendChild(document.createTextNode(" " + t[0]));
      times.appendChild(p);
    });
    var lightBelow = document.createElement("div");
    lightBelow.className = "sw-tile__light";
    if (length) lightBelow.appendChild(daylightArc(isToday ? daylightNow(day.sunrise, day.sunset) : null));
    lightBelow.appendChild(times);
    tile("light", "Light", "sunny",
      [length ? figure(length.min ? [[String(length.h), " h"], [String(length.min), " min"]] : [[String(length.h), " h"]], " ") : dash(),
       length ? line("of daylight") : null],
      null, lightBelow);
  }

  // ---------- the wave & wind chart (Chart.js) ----------

  var chart = null;        // the one Chart.js instance on the page
  var chartCard = null;    // its card, inside the selected day's .sw-day__more slot
  var chartShown = false;  // only the first chart animates; switching days is instant

  // Draws the day's hour-by-hour card (the page's one hourly view):
  //  - wave height: a thin line on the left axis (m) over an area that fades
  //    downward, each hour's column in its rating colour;
  //  - wind speed: a thin dashed line on the right axis (km/h);
  //  - the best window (a "calmer spell" on a Dangerous day): a light band with a
  //    thin cap on top, exactly as wide as its hour columns;
  //  - hours before first light / after last light: dimmed and marked "Dark";
  //  - under the chart, lined up with the points:
  //      a slim rating track, one labelled segment per run of hours with the same
  //      rating (one "Dangerous" from 07:00 to 12:00, not the word six times);
  //      a table with one column per hour: time (+ "Dark"), wave height, and wind
  //      as arrow + speed (+ the strong-wind icon); the wind's side is in the
  //      cell's title, the tooltip and the screen-reader text.
  //    The table is what screen readers get (every hour also says its rating),
  //    and it still shows if Chart.js didn't load.
  // The old chart is destroyed first, so charts never stack. Chart.js redraws on
  // resize; the "alignRows" plugin then moves the table under the new plot area.
  // On small screens the chart and table scroll sideways together (CSS).
  function drawChart(panel, day) {
    var Chart = window.Chart;                               // from the CDN script tag (may be missing)
    if (chart) { chart.destroy(); chart = null; }
    if (chartCard) { chartCard.remove(); chartCard = null; }
    var slot = panel.querySelector(".sw-day__more");
    if (!slot || !day) return;

    var hours = daylight(day);
    var times = hours.map(function (h) { return h.time.slice(11, 16); });
    var dark = times.map(function (t) { return darkness(day, t); });   // "before" / "after" / null
    var anyDark = dark.some(Boolean);
    function darkWords(i) {                                 // "Before first light (06:30)"
      return dark[i] === "before" ? "Before first light (" + day.sunrise + ")"
                                  : "After last light (" + day.sunset + ")";
    }
    // On a Dangerous day the best window is only a calmer spell (see fillDay)
    var bestName = day.rating.label === "Dangerous" ? "Calmer spell" : "Best window";

    // Theme colours, read from theme.css so the chart matches the page.
    var css = getComputedStyle(document.documentElement);
    function token(name) { return css.getPropertyValue(name).trim(); }
    function ratingColor(label) {
      var key = { Flat: "flat", Poor: "poor", Fair: "fair", Good: "good", Dangerous: "danger" }[label];
      return token("--r-" + (key || "none") + "-dot");
    }
    function soft(hex, alpha) {                              // "#3fa572" -> "rgba(63, 165, 114, 0.3)"
      var n = parseInt(hex.slice(1), 16);
      return "rgba(" + (n >> 16) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ", " + alpha + ")";
    }
    var colors = hours.map(function (h) { return ratingColor(h.rating); });
    var ink = token("--c-ink"), inkSoft = token("--c-ink-soft"), inkFaint = token("--c-ink-faint");
    var grid = token("--c-line"), sea = token("--c-sea");

    // Best window as column numbers, e.g. 07:00-10:00 -> [1, 4]
    var best = day.window ? [times.indexOf(day.window.start), times.indexOf(day.window.end)] : null;
    if (best && (best[0] < 0 || best[1] < 0)) best = null;

    // --- the card (without Chart.js: the same card, rows only) ---
    chartCard = document.createElement("section");
    chartCard.className = "sw-panel sw-chart" + (Chart ? "" : " is-rows-only");
    chartCard.setAttribute("aria-labelledby", "chart-title");
    chartCard.style.setProperty("--hours", hours.length);
    chartCard.innerHTML =
      '<div class="sw-chart__head">' +
        '<h3 class="sw-chart__title" id="chart-title">Hour by hour</h3>' +
        '<ul class="sw-chart__legend" aria-hidden="true">' +
          (Chart ? '<li><span class="sw-chart__key sw-chart__key--waves"></span>Waves (m)</li>' +
                   '<li><span class="sw-chart__key sw-chart__key--wind"></span>Wind (km/h)</li>' : "") +
          (best ? '<li><span class="sw-chart__key sw-chart__key--best"></span>' + bestName + "</li>" : "") +
          (anyDark ? '<li><span class="sw-chart__key sw-chart__key--dark"></span>Dark</li>' : "") +
        "</ul>" +
      "</div>" +
      '<div class="sw-chart__scroll" tabindex="0" role="group" aria-label="Hour by hour: rating, waves and wind">' +
        '<div class="sw-chart__inner">' +
          (Chart ? '<div class="sw-chart__canvas"><canvas role="img" aria-label="Chart of wave height and wind speed by hour. The same numbers are in the table below it."></canvas></div>' : "") +
          '<div class="sw-track" aria-hidden="true"></div>' +   // seen only: the table says each hour's rating
          '<table class="sw-chart__table"><caption class="sw-visually-hidden">Waves, rating and wind by hour</caption><thead><tr></tr></thead><tbody></tbody></table>' +
        "</div>" +
      "</div>";

    // --- the rating track: one segment per run of hours with the same rating, dark
    //     or not; dark hours are only shaded inside it (at its start and/or end, as
    //     first light / last light fall at the day's edges). A segment too narrow
    //     for its word keeps just the icon; the word is in its title and the table. ---
    var track = chartCard.querySelector(".sw-track");
    for (var from = 0; from < hours.length; ) {
      var to = from;
      while (to + 1 < hours.length && hours[to + 1].rating === hours[from].rating) to++;
      var span = to - from + 1, darkHead = 0, darkTail = 0;
      while (darkHead < span && dark[from + darkHead]) darkHead++;
      while (darkTail < span - darkHead && dark[to - darkTail]) darkTail++;
      var seg = document.createElement("span");
      seg.className = "sw-rating sw-rating--" + hours[from].rating.toLowerCase() + " sw-track__seg" +
                      (darkHead === span ? " is-dark" : "");
      seg.style.gridColumn = (from + 1) + " / span " + span;
      if (darkHead && darkHead < span) seg.style.setProperty("--dark-head", (darkHead / span * 100) + "%");
      if (darkTail) seg.style.setProperty("--dark-tail", (darkTail / span * 100) + "%");
      seg.title = hours[from].rating + (from === to ? " at " + times[from] : " from " + times[from] + " to " + times[to]);
      var word = document.createElement("span");
      word.className = "sw-track__word";
      word.textContent = hours[from].rating;
      seg.appendChild(word);
      track.appendChild(seg);
      from = to + 1;
    }
    addRatingIcons(track);
    // Each segment shows icon + word if they fit; else the word alone, a touch
    // smaller ("is-compact", e.g. a one-hour "Dangerous"); else the icon alone
    // ("is-tight"), with the rating and hour in its tooltip.
    function fitTrack() {
      function fits(s) { return s.scrollWidth <= s.clientWidth + 1; }
      Array.prototype.forEach.call(track.children, function (s) {
        s.classList.remove("is-compact", "is-tight");
        if (fits(s)) return;
        s.classList.add("is-compact");
        if (fits(s)) return;
        s.classList.remove("is-compact");
        s.classList.add("is-tight");
      });
    }

    // --- the table: the times head the columns, then one row for waves ("2.6 m",
    //     plus the hour's rating for screen readers) and one for wind ("39 km/h") ---
    var body = chartCard.querySelector("tbody");
    function inBest(i) { return best && i >= best[0] && i <= best[1]; }
    function columnClass(i) {                               // shading shared by the whole column
      return [inBest(i) ? "is-best" : "", dark[i] ? "is-dark" : ""].join(" ").trim();
    }
    times.forEach(function (t, i) {
      var th = document.createElement("th");
      th.scope = "col";
      th.className = columnClass(i);
      th.textContent = t;
      if (dark[i]) {                                        // "Dark" under the time; screen readers hear why
        var tag = document.createElement("span");
        tag.className = "sw-chart__dark";
        tag.setAttribute("aria-hidden", "true");
        tag.textContent = "Dark";
        var why = document.createElement("span");
        why.className = "sw-visually-hidden";
        why.textContent = ", dark: " + darkWords(i).toLowerCase();
        th.appendChild(tag);
        th.appendChild(why);
      }
      chartCard.querySelector("thead tr").appendChild(th);
    });
    function row(cell) {
      var tr = document.createElement("tr");
      hours.forEach(function (h, i) {
        var td = document.createElement("td");
        td.className = columnClass(i);
        var content = cell(h);
        if (typeof content === "string") td.textContent = content; else td.appendChild(content);
        tr.appendChild(td);
      });
      body.appendChild(tr);
    }
    function figure(value, unit) {                          // "2.6" + small " m" (one space, like everywhere)
      var box = document.createElement("span");
      box.className = "sw-chart__figure";
      box.appendChild(document.createTextNode(value));
      var u = document.createElement("span");
      u.className = "sw-chart__unit";
      u.textContent = " " + unit;
      box.appendChild(u);
      return box;
    }
    function hidden(text) {                                 // for screen readers only
      var s = document.createElement("span");
      s.className = "sw-visually-hidden";
      s.textContent = text;
      return s;
    }
    row(function (h) {                                      // waves (+ the rating, for screen readers)
      var box = document.createElement("span");
      box.className = "sw-chart__wave";
      box.appendChild(h.wave_height === null ? document.createTextNode("\u2013") : figure(h.wave_height.toFixed(1), "m"));
      box.appendChild(hidden(", " + h.rating));
      return box;
    });
    row(function (h) {                                      // wind: arrow + speed, one line in every column
      var box = document.createElement("span");
      box.className = "sw-chart__wind";
      var strong = h.wind_speed !== null && h.wind_speed > STRONG_WIND;
      if (strong) box.classList.add("is-strong");           // strong wind: a bolder speed (CSS)
      var side = windSide(h);
      var about = [strong ? "Strong wind" : null, side].filter(Boolean);
      if (about.length) box.title = about.join(" \u00b7 ");  // "Strong wind \u00b7 Cross-onshore" on hover
      if (h.wind_direction !== null) box.appendChild(travelArrow(h.wind_direction, "sw-chart__arrow"));
      box.appendChild(h.wind_speed === null ? document.createTextNode("\u2013") : figure(Math.round(h.wind_speed), "km/h"));
      if (about.length) box.appendChild(hidden(", " + about.join(", ").toLowerCase()));   // "39 km/h, strong wind, cross-onshore"
      return box;
    });
    slot.appendChild(chartCard);                            // in the page first: Chart.js measures it
    fitTrack();
    if (!Chart) return;                                     // Chart.js didn't load: the rows alone

    // --- small plugins. They all use the same hour columns: the plot split into
    //     equal slices, one per hour, the point in the middle of each (x axis
    //     "offset"). The track and table under the chart use the very same slices. ---
    var TICK_GAP = 6;                                       // px between an axis' numbers and the plot
    function columns(c, from, to) {                         // [left, right] pixels of hours from..to
      var x = c.scales.x, width = (x.right - x.left) / times.length;
      return [x.left + from * width, x.left + (to + 1) * width];
    }
    function byColumn(c, alpha) {                           // left-to-right gradient with hard stops at the column edges
      var x = c.scales.x;
      if (!x || !(x.right > x.left)) return soft(colors[0], alpha);   // not laid out yet
      var gradient = c.ctx.createLinearGradient(x.left, 0, x.right, 0);
      colors.forEach(function (color, i) {
        var fill = soft(color, alpha);
        gradient.addColorStop(i / colors.length, fill);
        gradient.addColorStop((i + 1) / colors.length, fill);
      });
      return gradient;
    }
    // The waves' area: each column in its rating colour, fading from the line's
    // highest point down to transparent. A canvas can't hold a gradient in both
    // directions, so the columns are painted once into a canvas used as a pattern.
    function fadeFill(c) {
      var x = c.scales.x, y = c.scales.y, area = c.chartArea;
      if (!area || !x || !(x.right > x.left)) return soft(colors[0], 0.18);   // not laid out yet
      var ratio = c.currentDevicePixelRatio || 1;
      var paint = document.createElement("canvas");
      paint.width = Math.ceil(c.width * ratio);
      paint.height = Math.ceil(c.height * ratio);
      var p = paint.getContext("2d");
      p.scale(ratio, ratio);
      var top = Math.min(area.bottom - 1, y.getPixelForValue(Math.max.apply(null, values(hours, "wave_height").concat([0]))));
      var width = (x.right - x.left) / colors.length;
      colors.forEach(function (color, i) {
        var fade = p.createLinearGradient(0, top, 0, area.bottom);
        fade.addColorStop(0, soft(color, 0.30));
        fade.addColorStop(1, soft(color, 0));
        p.fillStyle = fade;
        p.fillRect(x.left + i * width, area.top, width, area.bottom - area.top);
      });
      var pattern = c.ctx.createPattern(paint, "no-repeat");
      if (pattern.setTransform && window.DOMMatrix) pattern.setTransform(new DOMMatrix().scale(1 / ratio));
      return pattern;
    }
    var alignRows = {                                       // keep the track and table exactly under the plot area
      id: "alignRows",
      afterLayout: function (c) {
        chartCard.style.setProperty("--plot-left", c.scales.x.left + "px");
        chartCard.style.setProperty("--plot-width", (c.scales.x.right - c.scales.x.left) + "px");
        fitTrack();
      }
    };
    // The best window (or calmer spell): a very faint tint behind its columns and a
    // thin bracket along the top, named above it when the name fits. Light enough
    // that the rating colours under it stay clean.
    var bestBand = {
      id: "bestBand",
      beforeDatasetsDraw: function (c) {
        if (!best) return;
        var area = c.chartArea, edge = columns(c, best[0], best[1]);
        c.ctx.save();
        c.ctx.fillStyle = soft(sea, 0.04);
        c.ctx.fillRect(edge[0], area.top, edge[1] - edge[0], area.bottom - area.top);
        c.ctx.restore();
      },
      afterDatasetsDraw: function (c) {
        if (!best) return;
        var area = c.chartArea, edge = columns(c, best[0], best[1]);
        var left = Math.round(edge[0] + 3) + 0.5, right = Math.round(edge[1] - 3) - 0.5, top = Math.round(area.top) + 0.5;
        var ctx = c.ctx;
        ctx.save();
        ctx.strokeStyle = soft(sea, 0.7);
        ctx.lineWidth = 1.5;
        ctx.lineJoin = "round";
        ctx.beginPath();                                    // ⌐ ¬ : down 5 px at both ends
        ctx.moveTo(left, top + 5);
        ctx.lineTo(left, top);
        ctx.lineTo(right, top);
        ctx.lineTo(right, top + 5);
        ctx.stroke();
        ctx.font = "600 11px " + token("--font-body");
        if (ctx.measureText(bestName).width < right - left - 8) {
          ctx.fillStyle = sea;
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(bestName, (left + right) / 2, top - 4);
        }
        ctx.restore();
      }
    };
    var hoverLine = {                                       // a faint guide line through the hovered hour
      id: "hoverLine",
      afterDatasetsDraw: function (c) {
        var active = c.tooltip && c.tooltip.getActiveElements ? c.tooltip.getActiveElements() : [];
        if (!active.length) return;
        var area = c.chartArea, x = Math.round(active[0].element.x) + 0.5;
        c.ctx.save();
        c.ctx.strokeStyle = soft(ink, 0.18);
        c.ctx.lineWidth = 1;
        c.ctx.beginPath();
        c.ctx.moveTo(x, area.top);
        c.ctx.lineTo(x, area.bottom);
        c.ctx.stroke();
        c.ctx.restore();
      }
    };
    var axisUnits = {                                       // "m" over the left axis, "km/h" over the right one
      id: "axisUnits",
      afterDraw: function (c) {
        var area = c.chartArea;
        c.ctx.save();
        c.ctx.font = "500 11px " + (token("--font-figures") || token("--font-body"));
        c.ctx.fillStyle = inkFaint;
        c.ctx.textBaseline = "bottom";
        c.ctx.textAlign = "right";
        c.ctx.fillText("m", c.scales.y.right - TICK_GAP, area.top - 11);
        c.ctx.textAlign = "left";
        c.ctx.fillText("km/h", c.scales.y1.left + TICK_GAP, area.top - 11);
        c.ctx.restore();
      }
    };
    var nightShade = {                                      // dims the dark hours (drawn over the data)
      id: "nightShade",
      afterDatasetsDraw: function (c) {
        var area = c.chartArea, veil = token("--c-night-veil"), tint = token("--c-night");
        c.ctx.save();
        for (var i = 0; i < dark.length; i++) {
          if (!dark[i]) continue;
          var j = i;
          while (j + 1 < dark.length && dark[j + 1]) j++;   // one rectangle per run: no seams
          var edge = columns(c, i, j);
          [veil, tint].forEach(function (fill) {
            c.ctx.fillStyle = fill;
            c.ctx.fillRect(edge[0], area.top, edge[1] - edge[0], area.bottom - area.top);
          });
          i = j;
        }
        c.ctx.restore();
      }
    };

    // --- the chart ---
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var calm = reduceMotion ? 0 : 150;                      // ms for hover changes (none if motion is reduced)
    var font = token("--font-body");                        // tooltips: the page's text font
    var figures = token("--font-figures") || font;          // axis numbers: the figure font (Jost)
    Chart.defaults.font.family = figures;
    Chart.defaults.font.size = 11;
    Chart.defaults.color = inkFaint;
    function ratingInk(label) {
      var key = { Flat: "flat", Poor: "poor", Fair: "fair", Good: "good", Dangerous: "danger" }[label];
      return token("--r-" + (key || "none") + "-ink");
    }
    chart = new Chart(chartCard.querySelector("canvas"), {
      type: "line",
      data: {
        labels: times,
        datasets: [{
          label: "Waves",
          data: hours.map(function (h) { return h.wave_height; }),
          yAxisID: "y",
          order: 2,
          fill: "origin",
          tension: 0.35,
          borderWidth: 1.75,
          // each hour's rating colour fills its whole column, edge to edge (not point to
          // point), so colour changes line up with the band and the rows below
          borderColor: function (ctx) { return byColumn(ctx.chart, 1); },
          backgroundColor: function (ctx) { return fadeFill(ctx.chart); },
          pointRadius: 2,
          pointBorderWidth: 0,
          pointHoverRadius: 4.5,
          pointHoverBorderWidth: 2,
          pointHoverBorderColor: token("--c-foam"),
          pointHitRadius: 10,
          pointBackgroundColor: colors,
          pointHoverBackgroundColor: colors
        }, {
          label: "Wind",
          data: hours.map(function (h) { return h.wind_speed; }),
          yAxisID: "y1",
          order: 1,
          fill: false,
          tension: 0.35,
          borderWidth: 1.25,
          borderDash: [4, 4],
          borderColor: soft(inkSoft, 0.75),
          pointRadius: 0,
          pointHoverRadius: 3.5,
          pointHoverBorderWidth: 2,
          pointHoverBorderColor: token("--c-foam"),
          pointHoverBackgroundColor: inkSoft
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,                         // the height comes from CSS
        animation: reduceMotion || chartShown ? false : { duration: 450 },
        transitions: { active: { animation: { duration: calm } } },
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 26 } },                   // room for the axis units, clear of the top number
        scales: {
          x: { offset: true, grid: { display: false }, border: { display: false }, ticks: { display: false } },
          y: {                                              // metres, one decimal
            position: "left", beginAtZero: true, grace: "10%",
            grid: { color: soft(ink, 0.06), drawTicks: false }, border: { display: false },
            ticks: { maxTicksLimit: 4, padding: TICK_GAP, callback: function (v) { return Number(v).toFixed(1); } }
          },
          y1: {                                             // km/h, whole numbers
            position: "right", beginAtZero: true, grace: "10%",
            grid: { display: false, drawTicks: false }, border: { display: false },
            ticks: { maxTicksLimit: 4, padding: TICK_GAP, precision: 0 },
            afterFit: function (scale) { scale.width = Math.max(scale.width, 34); }   // "km/h" fits above
          }
        },
        plugins: {
          legend: { display: false },                       // the HTML legend above says it
          tooltip: {
            animation: { duration: calm },
            backgroundColor: token("--c-foam"),
            titleColor: ink, bodyColor: inkSoft,
            footerColor: function (ctx) {                   // the rating word in its own ink
              var p = ctx.tooltip && ctx.tooltip.dataPoints;
              return p && p.length ? ratingInk(hours[p[0].dataIndex].rating) : ink;
            },
            titleFont: { family: font, size: 12, weight: "600" },
            bodyFont: { family: font, size: 12 },
            footerFont: { family: font, size: 12, weight: "600" },
            titleMarginBottom: 4, footerMarginTop: 6, bodySpacing: 3,
            borderColor: grid, borderWidth: 1,
            padding: { x: 12, y: 10 }, cornerRadius: 12, caretSize: 5, displayColors: false,
            itemSort: function (a, b) { return a.datasetIndex - b.datasetIndex; },   // waves, then wind
            callbacks: {
              title: function (items) {
                var i = items[0].dataIndex;
                return times[i] + (dark[i] ? " · Dark" : "");
              },
              afterTitle: function (items) {                // "Before first light (06:30)"
                var i = items[0].dataIndex;
                return dark[i] ? darkWords(i) : "";
              },
              label: function (item) {
                var h = hours[item.dataIndex];
                if (item.datasetIndex === 0) return "Waves  " + item.parsed.y.toFixed(1) + " m";
                var side = windSide(h) ? " \u00b7 " + windSide(h) : "";
                var strong = item.parsed.y > STRONG_WIND ? ", strong" : "";
                return "Wind  " + Math.round(item.parsed.y) + " km/h" + strong + side;
              },
              footer: function (items) { return hours[items[0].dataIndex].rating; }   // in the rating's ink
            }
          }
        }
      },
      plugins: [alignRows, bestBand, nightShade, hoverLine, axisUnits]
    });
    chartShown = true;
    if (document.fonts) document.fonts.ready.then(function () { if (chart) chart.update("none"); });
  }

  // ---------- building the tabs ----------

  function buildPicker(box, days) {
    var panels = Array.prototype.slice.call(box.querySelectorAll("section.day[data-date]"));
    var mount = document.querySelector(".sw-slot--daypicker");
    if (!panels.length || !mount) return;

    var today = todayInForecastZone();
    var byDate = {};                      // this page's data, by date
    days.forEach(function (d) { byDate[d.date] = d; });
    addRatingIcons(box);                  // hero, best window

    var list = document.createElement("div");
    list.className = "sw-daytabs";
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Forecast days");

    var tabs = panels.map(function (panel, i) {
      var iso = panel.getAttribute("data-date");
      var tabId = "day-tab-" + i;
      var panelId = "day-panel-" + i;
      var friendly = friendlyLabel(iso, today);
      var full = shortDate(parseIsoDate(iso));

      var tab = document.createElement("button");
      tab.type = "button";
      tab.className = "sw-daytab";
      tab.id = tabId;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panelId);
      tab.title = full;                         // full date on hover for Today/Tomorrow

      var label = document.createElement("span");
      label.className = "sw-daytab__label";
      label.textContent = friendly;
      tab.appendChild(label);
      // What a screen reader says for the card: "Today, Mon 7 Dec: Good, waves 0.8 to 1.2 metres"
      var spoken = friendly === full ? full : friendly + ", " + full;

      // Day card: rating (icon + word + colour) and wave range.
      var info = byDate[iso];
      if (info) {
        var hours = daylight(info);
        var badge = document.createElement("span");
        badge.className = "sw-rating sw-rating--" + info.rating.label.toLowerCase();
        badge.textContent = info.rating.label;
        tab.appendChild(badge);
        spoken += ": " + info.rating.label;
        addRatingIcons(tab);
        if (info.waves) {
          var waves = document.createElement("span");
          waves.className = "sw-daytab__waves";
          waves.textContent = SurfWindow.waveRange(info.waves);
          tab.appendChild(waves);
          spoken += ", waves " + SurfWindow.waveWords(info.waves);
        }
        fillDay(panel, info, hours, friendly === "Today");
        fillTiles(panel, info, hours, friendly === "Today");
      }

      // Day heading: "Today · Mon 7 Dec", "Tomorrow · Tue 8 Dec", or "Wed 9 Dec".
      var heading = panel.querySelector(".sw-day__date");
      if (heading) {
        heading.textContent = friendly;
        if (friendly !== full) {
          var when = document.createElement("span");
          when.className = "sw-day__when";
          when.textContent = full;
          heading.appendChild(document.createTextNode(" "));
          heading.appendChild(when);
        }
      }

      tab.setAttribute("aria-label", spoken);
      panel.id = panelId;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tabId);
      panel.tabIndex = 0;

      tab.addEventListener("click", function () { select(i, true); });
      list.appendChild(tab);
      return tab;
    });

    list.addEventListener("keydown", function (e) {
      var current = tabs.indexOf(document.activeElement);
      if (current === -1) return;
      var next = null;
      if (e.key === "ArrowRight") next = (current + 1) % tabs.length;
      else if (e.key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      select(next, true);
    });

    var frame = document.createElement("div");
    frame.className = "sw-daypicker";  // glass frame; the strip scrolls inside it
    frame.appendChild(list);
    mount.innerHTML = "";              // in case the forecast is ever loaded twice
    mount.appendChild(frame);

    // Fade the edge(s) that still hide tabs, as a hint that the strip scrolls.
    function updateEdges() {
      var max = list.scrollWidth - list.clientWidth;
      list.classList.toggle("is-more-left", list.scrollLeft > 1);
      list.classList.toggle("is-more-right", list.scrollLeft < max - 1);
    }
    list.addEventListener("scroll", updateEdges, { passive: true });
    window.addEventListener("resize", updateEdges);

    function select(index, fromUser) {
      tabs.forEach(function (tab, i) {
        var on = i === index;
        tab.setAttribute("aria-selected", on ? "true" : "false");
        tab.tabIndex = on ? 0 : -1;   // roving tabindex: one Tab stop for the whole list
        panels[i].hidden = !on;
      });
      drawChart(panels[index], byDate[panels[index].getAttribute("data-date")]);   // chart for this day
      scrollTabIntoStrip(tabs[index]);
      updateEdges();
      if (fromUser) {
        tabs[index].focus({ preventScroll: true });
        // a short fade-in of the new day (CSS: .is-entering, none under reduced motion)
        var shown = panels[index];
        shown.classList.remove("is-entering");
        void shown.offsetWidth;                                // restart the animation
        shown.classList.add("is-entering");
        shown.addEventListener("animationend", function done() {
          shown.classList.remove("is-entering");
          shown.removeEventListener("animationend", done);
        });
      }
    }

    // Tiny screens: slide the strip (not the page) so the chosen tab is in view.
    function scrollTabIntoStrip(tab) {
      var pad = parseFloat(getComputedStyle(list).paddingLeft) || 0; // keep the strip's inner padding
      var left = tab.offsetLeft - pad;
      var right = tab.offsetLeft + tab.offsetWidth + pad;
      if (left < list.scrollLeft) {
        list.scrollLeft = left;
      } else if (right > list.scrollLeft + list.clientWidth) {
        list.scrollLeft = right - list.clientWidth;
      }
    }

    select(0, false); // land on day 1
  }

  // ---------- hook into forecast.js ----------

  document.addEventListener("forecast:loaded", function (e) {
    buildPicker(e.target, e.detail.days);
  });
})();
