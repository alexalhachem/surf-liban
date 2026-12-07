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

  // Wind sides too long for a narrow hour column (or the hero) on one line get a
  // short form. The full words stay in a tooltip (title) and for screen readers.
  var WIND_SHORT = { "Cross-onshore": "X-onshore", "Cross-shore": "X-shore", "Offshore-ish": "Off-ish" };

  // <span class="sw-wind-side">: shows `short`, says `full`.
  function windText(full, short) {
    var el = document.createElement("span");
    el.className = "sw-wind-side";
    if (!short || short === full) { el.textContent = full; return el; }
    el.title = full;
    var seen = document.createElement("span");
    seen.setAttribute("aria-hidden", "true");
    seen.textContent = short;
    var said = document.createElement("span");
    said.className = "sw-visually-hidden";
    said.textContent = full;
    el.appendChild(seen);
    el.appendChild(said);
    return el;
  }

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

  // The same arrow inside a small compass ring with a tick at north.
  function compass(fromDeg) {
    var box = document.createElement("span");
    box.className = "sw-compass";
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = '<svg viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="10.5" fill="none" ' +
      'stroke="currentColor" stroke-opacity=".35"/><path d="M12 1.5v3" stroke="currentColor" stroke-width="1.6" ' +
      'stroke-linecap="round"/></svg>';
    box.appendChild(travelArrow(fromDeg, "sw-compass__arrow"));
    return box;
  }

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

  // "Light offshore", "Strong onshore", "Calm". Same limits as api_client.py.
  // Returns {full, short}: short swaps a long side for its short form
  // ("Strong cross-onshore" -> "Strong X-onshore") so it stays on one line.
  function windWords(hours) {
    var speed = average(values(hours, "wind_speed"));
    if (speed === null) return { full: "\u2013", short: "\u2013" };
    if (speed < 3) return { full: "Calm", short: "Calm" };
    var strength = speed <= WINDY ? "Light" : speed <= STRONG_WIND ? "Moderate" : speed <= 40 ? "Strong" : "Very strong";
    var side = mostCommon(hours.map(windSide).filter(function (s) { return s && s !== "Calm"; }));
    if (!side) return { full: strength, short: strength };
    var short = WIND_SHORT[side] || side;
    if (short.charAt(0) !== "X") short = short.toLowerCase();   // keep the X of "X-onshore"
    return { full: strength + " " + side.toLowerCase(), short: strength + " " + short };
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
      var words = windWords(hours);
      wind.textContent = "";
      wind.appendChild(windText(words.full, words.short));
      if (speed !== null && speed > STRONG_WIND) wind.insertBefore(strongWindIcon(), wind.firstChild);
    }
    // Dangerous day: "Calmer spell · From 13:00", not a "Best window" with a Fair/Good badge
    var spell = panel.querySelector(".sw-fact--window");
    if (spell && day.rating.label === "Dangerous" && day.window) {
      spell.querySelector("dt").textContent = "Calmer spell";
      spell.querySelector("dd").textContent = calmerWords(day.window, hours);
    }
    var line = panel.querySelector(".sw-now__sentence");
    if (line) line.textContent = daySentence(day, hours, isToday);
  }

  // ---------- detail tiles ----------

  // Four tiles under the chart: swell (height, period, direction), wind (average
  // speed, direction, side), water (temperature + a wetsuit guide) and light
  // (first and last light). Daylight hours only, from the data already loaded.
  function fillTiles(panel, day, hours) {
    var list = panel.querySelector(".sw-tiles");
    if (!list) return;

    function tile(title, icon, value, lines) {
      var li = document.createElement("li");
      li.className = "sw-panel sw-tile";
      var h = document.createElement("h3");
      h.className = "sw-tile__title";
      if (icon) h.appendChild(iconElement(icon));
      h.appendChild(document.createTextNode(title));
      li.appendChild(h);
      if (value) {
        var v = document.createElement("p");
        v.className = "sw-tile__value";
        v.textContent = value;
        li.appendChild(v);
      }
      lines.forEach(function (line) { li.appendChild(line); });
      list.appendChild(li);
    }
    function line(text, className, fromDeg) {               // a small line, with a compass if given
      var p = document.createElement("p");
      p.className = className || "sw-tile__detail";
      if (fromDeg !== undefined && fromDeg !== null) p.appendChild(compass(fromDeg));
      p.appendChild(document.createTextNode(text));
      return p;
    }
    function row(label, value) {                            // "First light   06:30"
      var p = document.createElement("p");
      p.className = "sw-tile__row";
      p.appendChild(document.createTextNode(label));
      var b = document.createElement("strong");
      b.textContent = value || "\u2013";
      p.appendChild(b);
      return p;
    }

    // Swell
    var swellHeight = average(values(hours, "swell_height"));
    var swellPeriod = average(values(hours, "swell_period"));
    var swellFrom = meanDirection(values(hours, "swell_direction"));
    tile("Swell", "waves",
      (swellHeight === null ? "\u2013" : swellHeight.toFixed(1) + " m") +
      (swellPeriod === null ? "" : " \u00b7 " + Math.round(swellPeriod) + " s"),
      swellFrom === null ? [] : [line("From " + compassPoint(swellFrom), null, swellFrom)]);

    // Wind
    var windSpeed = average(values(hours, "wind_speed"));
    var windFrom = meanDirection(values(hours, "wind_direction"));
    var side = mostCommon(hours.map(windSide).filter(Boolean));
    var windLine = windFrom === null ? null : line("from " + compassPoint(windFrom), null, windFrom);
    if (windLine && side) {                                 // "X-onshore \u00b7 from SW" (full words for screen readers)
      var said = document.createElement("span");
      said.appendChild(windText(side, WIND_SHORT[side]));
      said.appendChild(document.createTextNode(" \u00b7 " + windLine.lastChild.textContent));
      windLine.replaceChild(said, windLine.lastChild);
    }
    tile("Wind", "wind",
      windSpeed === null ? "\u2013" : Math.round(windSpeed) + " km/h",
      windLine ? [windLine] : []);

    // Water
    var water = average(values(hours, "water_temp"));
    tile("Water", "thermostat", temperature(water),
      water === null ? [] : [line(wetsuit(water)), line("Wetsuit guide only", "sw-tile__note")]);

    // Light
    tile("Light", null, null, [row("First light", day.sunrise), row("Last light", day.sunset)]);
  }

  // ---------- the wave & wind chart (Chart.js) ----------

  var chart = null;        // the one Chart.js instance on the page
  var chartCard = null;    // its card, inside the selected day's .sw-day__more slot
  var chartShown = false;  // only the first chart animates; switching days is instant

  // Draws the day's hour-by-hour card (the page's one hourly view):
  //  - wave height: a soft filled area on the left axis (m), each stretch coloured
  //    by its hour's rating (the theme's rating colours);
  //  - wind speed: a line on the right axis (km/h);
  //  - the best window (a "calmer spell" on a Dangerous day): a light band behind
  //    the data, exactly as wide as its hour columns;
  //  - hours before first light / after last light: dimmed and marked "Dark";
  //  - under the chart, an HTML table with one column per hour, lined up with the
  //    points: time (+ "Dark"); rating icon + word; wave height; wind arrow, speed
  //    and side (and the wind icon when strong). The table is also what screen
  //    readers get, and it still shows if Chart.js didn't load.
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
    var ink = token("--c-ink"), inkSoft = token("--c-ink-soft"), grid = token("--c-line");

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
          '<table class="sw-chart__table"><caption class="sw-visually-hidden">Rating, waves and wind by hour</caption><thead><tr></tr></thead><tbody></tbody></table>' +
        "</div>" +
      "</div>";

    // --- the table: the times head the columns, then one row each for
    //     rating, waves and wind (every cell says what it is: "Good", "1.2 m", "12 km/h Onshore") ---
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
    row(function (h) {                                      // rating
      var pill = document.createElement("span");
      pill.className = "sw-rating sw-rating--" + h.rating.toLowerCase();
      pill.textContent = h.rating;
      return pill;
    });
    row(function (h) {                                      // waves
      return h.wave_height === null ? "\u2013" : h.wave_height.toFixed(1) + " m";
    });
    row(function (h) {                                      // wind: arrow (+ strong icon), speed, side
      var box = document.createElement("span");
      box.className = "sw-chart__wind";
      var marks = document.createElement("span");
      marks.className = "sw-chart__marks";
      if (h.wind_direction !== null) marks.appendChild(travelArrow(h.wind_direction, "sw-chart__arrow"));
      if (h.wind_speed !== null && h.wind_speed > STRONG_WIND) marks.appendChild(strongWindIcon());
      box.appendChild(marks);
      if (h.wind_speed !== null) {
        var speed = document.createElement("span");
        speed.className = "sw-chart__speed";
        speed.textContent = Math.round(h.wind_speed) + " km/h";
        var pause = document.createElement("span");         // read as "12 km/h, Onshore", not "12 km/hOnshore"
        pause.className = "sw-visually-hidden";
        pause.textContent = ", ";
        speed.appendChild(pause);
        box.appendChild(speed);
      }
      var side = windSide(h);
      box.appendChild(side ? windText(side, WIND_SHORT[side]) : document.createTextNode("\u2013"));
      return box;
    });
    addRatingIcons(body);
    slot.appendChild(chartCard);                            // in the page first: Chart.js measures it
    if (!Chart) return;                                     // Chart.js didn't load: the rows alone

    // --- three small plugins. All of them use the same hour columns: the plot
    //     split into equal slices, one per hour, the point in the middle of each
    //     (x axis "offset"). The table under the chart uses the very same slices. ---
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
    var alignRows = {                                       // keep the table exactly under the plot area
      id: "alignRows",
      afterLayout: function (c) {
        chartCard.style.setProperty("--plot-left", c.scales.x.left + "px");
        chartCard.style.setProperty("--plot-width", (c.scales.x.right - c.scales.x.left) + "px");
      }
    };
    var bestBand = {                                        // light band behind the best window's columns
      id: "bestBand",
      beforeDatasetsDraw: function (c) {
        if (!best) return;
        var area = c.chartArea, edge = columns(c, best[0], best[1]);
        c.ctx.save();
        c.ctx.fillStyle = token("--c-sea-tint");
        c.ctx.fillRect(edge[0], area.top, edge[1] - edge[0], area.bottom - area.top);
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
    Chart.defaults.font.family = token("--font-body");
    Chart.defaults.color = inkSoft;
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
          borderWidth: 2,
          // each hour's rating colour fills its whole column, edge to edge (not point to
          // point), so colour changes line up with the band and the rows below
          borderColor: function (ctx) { return byColumn(ctx.chart, 1); },
          backgroundColor: function (ctx) { return byColumn(ctx.chart, 0.28); },
          pointRadius: 3,
          pointHoverRadius: 5,
          pointBackgroundColor: colors,
          pointBorderColor: colors
        }, {
          label: "Wind",
          data: hours.map(function (h) { return h.wind_speed; }),
          yAxisID: "y1",
          order: 1,
          fill: false,
          tension: 0.35,
          borderWidth: 2,
          borderDash: [5, 4],
          borderColor: inkSoft,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointBackgroundColor: inkSoft
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,                         // the height comes from CSS
        animation: reduceMotion || chartShown ? false : { duration: 450 },
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 8 } },
        scales: {
          x: { offset: true, grid: { display: false }, border: { display: false }, ticks: { display: false } },
          y: {
            position: "left", beginAtZero: true, grace: "10%",
            grid: { color: grid }, border: { display: false },
            ticks: { maxTicksLimit: 5 }                     // metres (the legend says so)
          },
          y1: {
            position: "right", beginAtZero: true, grace: "10%",
            grid: { display: false }, border: { display: false },
            ticks: { maxTicksLimit: 5 }                     // km/h
          }
        },
        plugins: {
          legend: { display: false },                       // the HTML legend above says it
          tooltip: {
            backgroundColor: token("--c-foam"),
            titleColor: ink, bodyColor: inkSoft, footerColor: ink,
            borderColor: grid, borderWidth: 1,
            padding: 10, cornerRadius: 10, displayColors: false,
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
                if (item.datasetIndex === 0) return "Waves: " + item.parsed.y.toFixed(1) + " m";
                var side = windSide(h) ? " \u00b7 " + windSide(h) : "";
                return "Wind: " + Math.round(item.parsed.y) + " km/h" + side;
              },
              footer: function (items) { return "Rating: " + hours[items[0].dataIndex].rating; }
            }
          }
        }
      },
      plugins: [alignRows, bestBand, nightShade]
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
        fillTiles(panel, info, hours);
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
      if (fromUser) tabs[index].focus({ preventScroll: true });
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
