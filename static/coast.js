// NEW: coastline spot picker (home page).
//
// 1. Draws a thin wave line through the stop markers, following the coast.
// 2. Fetches today's wave height for ALL spots with ONE Open-Meteo marine request
//    (comma-separated latitudes/longitudes -> the API answers with a list, in order).
//    While loading, each stop shows a faint placeholder; if anything fails, the
//    placeholders just disappear. The links work either way.
// 3. A quiet cue under the numbers: when today's biggest wave (daylight hours) is
//    above DANGER_WAVE, the stop shows the Dangerous icon + word. That is exactly
//    when the forecast page rates some of today's hours Dangerous. It is NOT the
//    day's rating (that also weighs wind and how many hours), so it is never said
//    to be; every other stop stays neutral.

(function () {
  "use strict";

  var route = document.querySelector(".sw-coast__route");
  if (!route) return;
  var stops = Array.prototype.slice.call(route.querySelectorAll(".sw-stop"));
  if (!stops.length) return;

  var SVG_NS = "http://www.w3.org/2000/svg";
  var WAVE_AMPLITUDE = 2.2;   // px: how far the line ripples either side
  var WAVE_LENGTH = 22;       // px: distance between ripples
  var ECHO_OFFSET = 6;        // px: the fainter second line, on the sea (west) side
  var STEP = 2;               // px: sampling step along the curve
  var DANGER_WAVE = 2.5;      // m: mirrors DANGER_WAVE in api_client.py (a bigger wave makes an hour Dangerous)

  // ---------- 1. the wave line ----------

  var svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "sw-coast__line");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  route.insertBefore(svg, route.firstChild);

  // Centre of each marker, relative to the route list.
  function markerPoints() {
    var box = route.getBoundingClientRect();
    return stops.map(function (stop) {
      var r = stop.querySelector(".sw-stop__marker").getBoundingClientRect();
      return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
    });
  }

  // Smooth curve through the points (Catmull-Rom turned into cubic Béziers),
  // sampled about 1 px apart in plain arithmetic. (The SVG getPointAtLength API
  // was far too slow here: each redraw froze the page and stuttered the hero text.)
  function curvePoints(p) {
    var out = [{ x: p[0].x, y: p[0].y }];
    for (var i = 0; i < p.length - 1; i++) {
      var p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
      var c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
      var c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
      var n = Math.max(8, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y)));
      for (var k = 1; k <= n; k++) {
        var t = k / n, u = 1 - t;
        var a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
        out.push({ x: a * p1.x + b * c1x + c * c2x + e * p2.x,
                   y: a * p1.y + b * c1y + c * c2y + e * p2.y });
      }
    }
    return out;
  }

  // Distance along the curve at each sample.
  function lengths(pts) {
    var lens = [0];
    for (var i = 1; i < pts.length; i++) {
      lens.push(lens[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    return lens;
  }

  // The point at distance s along the curve.
  function pointAt(pts, lens, s) {
    var lo = 0, hi = lens.length - 1;
    if (s <= 0) return pts[0];
    if (s >= lens[hi]) return pts[hi];
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (lens[mid] <= s) lo = mid; else hi = mid; }
    var f = (s - lens[lo]) / ((lens[hi] - lens[lo]) || 1);
    return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * f, y: pts[lo].y + (pts[hi].y - pts[lo].y) * f };
  }

  // Walk along the smooth curve and ripple it sideways: a gentle wave line.
  function wavyLine(pts, lens, shift) {
    var total = lens[lens.length - 1], d = "";
    for (var s = 0; s <= total; s += STEP) {
      var a = pointAt(pts, lens, Math.max(0, s - 1));
      var b = pointAt(pts, lens, Math.min(total, s + 1));
      var len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      var nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;   // normal pointing west (left)
      var off = shift + WAVE_AMPLITUDE * Math.sin((2 * Math.PI * s) / WAVE_LENGTH);
      var pt = pointAt(pts, lens, s);
      d += (s ? " L" : "M") + (pt.x + nx * off).toFixed(1) + " " + (pt.y + ny * off).toFixed(1);
    }
    return d;
  }

  var drawnFor = "";   // size + marker positions of the current drawing
  function drawLine() {
    var w = route.clientWidth, h = route.clientHeight;
    if (!w || !h) return;
    var markers = markerPoints();
    var key = w + "x" + h + ":" + markers.map(function (m) { return m.x.toFixed(1) + "," + m.y.toFixed(1); }).join(" ");
    if (key === drawnFor) return;                 // nothing moved: keep the line as it is
    drawnFor = key;
    var pts = curvePoints(markers), lens = lengths(pts);
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.innerHTML = "";
    var echo = document.createElementNS(SVG_NS, "path");
    echo.setAttribute("class", "sw-coast__echo");
    echo.setAttribute("d", wavyLine(pts, lens, ECHO_OFFSET));
    var main = document.createElementNS(SVG_NS, "path");
    main.setAttribute("class", "sw-coast__wave");
    main.setAttribute("d", wavyLine(pts, lens, 0));
    svg.appendChild(echo);
    svg.appendChild(main);
  }

  var queued = false;
  function redraw() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; drawLine(); });
  }
  drawLine();
  if (window.ResizeObserver) new ResizeObserver(redraw).observe(route);
  else window.addEventListener("resize", redraw);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redraw);

  // ---------- 2. today's wave height, one request for every spot ----------

  // Python's round(x, 1): halves go to the even digit (2.25 -> 2.2). Matching it
  // keeps these numbers identical to the "Waves" range on each forecast page.
  function roundLikePython(x) {
    var s = x.toFixed(30), dot = s.indexOf(".");
    var tenths = Number(s.slice(0, dot) + s.charAt(dot + 1));
    var rest = s.slice(dot + 2);
    var up = rest.charAt(0) > "5" ||
             (rest.charAt(0) === "5" && (/[1-9]/.test(rest.slice(1)) || tenths % 2 === 1));
    return (tenths + (up ? 1 : 0)) / 10;
  }

  function daylightRange(hourly) {
    var heights = [];
    for (var i = 0; i < hourly.time.length; i++) {
      var hour = Number(hourly.time[i].slice(11, 13));
      var h = hourly.wave_height[i];
      if (hour >= SurfWindow.FIRST_HOUR && hour <= SurfWindow.LAST_HOUR && h !== null && h !== undefined) heights.push(h);
    }
    if (!heights.length) return null;
    var biggest = Math.max.apply(null, heights);
    return { min: roundLikePython(Math.min.apply(null, heights)),
             max: roundLikePython(biggest),
             dangerous: biggest > DANGER_WAVE };   // unrounded, like api_client.py compares it
  }

  function showWaves(stop, range) {
    var slot = stop.querySelector(".sw-stop__waves");
    var seen = document.createElement("span");
    seen.setAttribute("aria-hidden", "true");
    seen.textContent = SurfWindow.waveRange(range);
    var heard = document.createElement("span");
    heard.className = "sw-visually-hidden";
    heard.textContent = ", waves " + SurfWindow.waveWords(range) + " today" +
                        (range.dangerous ? ", with dangerous hours" : "");
    slot.appendChild(seen);
    if (range.dangerous) slot.appendChild(dangerCue());
    slot.appendChild(heard);
  }

  // "Dangerous" with its rating icon, in the rating's colours but without the pill
  // (the screen-reader line above already says it, so this one is only seen).
  function dangerCue() {
    var cue = document.createElement("span");
    cue.className = "sw-rating sw-rating--dangerous has-icon sw-stop__cue";
    cue.setAttribute("aria-hidden", "true");
    cue.title = "Some hours today have waves above " + DANGER_WAVE + " m, which the forecast rates Dangerous";
    var icon = document.createElement("span");
    icon.className = "sw-icon sw-icon--tsunami";
    cue.appendChild(icon);
    cue.appendChild(document.createTextNode("Dangerous"));
    return cue;
  }

  var lats = stops.map(function (s) { return s.getAttribute("data-lat"); });
  var longs = stops.map(function (s) { return s.getAttribute("data-long"); });
  var url = "https://marine-api.open-meteo.com/v1/marine?latitude=" + lats.join(",") +
    "&longitude=" + longs.join(",") +
    "&hourly=wave_height&timezone=" + encodeURIComponent(SurfWindow.TIME_ZONE) +
    "&forecast_days=1&cell_selection=sea";

  route.classList.add("is-loading");
  var controller = window.AbortController ? new AbortController() : null;
  var timer = controller && setTimeout(function () { controller.abort(); }, 10000);

  fetch(url, controller ? { signal: controller.signal } : {})
    .then(function (res) { if (!res.ok) throw new Error("Open-Meteo " + res.status); return res.json(); })
    .then(function (data) {
      var places = Array.isArray(data) ? data : [data];   // one location = one object
      if (places.length !== stops.length) throw new Error("unexpected response");
      var shown = 0;
      places.forEach(function (place, i) {
        var range = place && place.hourly && daylightRange(place.hourly);
        if (range) { showWaves(stops[i], range); shown++; }
      });
      if (shown) document.querySelector(".sw-coast__legend").hidden = false;
    })
    .catch(function () { /* no wave heights: the picker still works */ })
    .then(function () {
      if (timer) clearTimeout(timer);
      route.classList.remove("is-loading");
      redraw();
    });
})();
