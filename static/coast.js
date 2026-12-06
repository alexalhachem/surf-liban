// NEW: coastline spot picker (home page).
//
// 1. Draws a thin wave line through the stop markers, following the coast.
// 2. Fetches today's wave height for ALL spots with ONE Open-Meteo marine request
//    (comma-separated latitudes/longitudes -> the API answers with a list, in order).
//    While loading, each stop shows a faint placeholder; if anything fails, the
//    placeholders just disappear. The links work either way.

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

  // Smooth curve through the points (Catmull-Rom turned into cubic Béziers).
  function smoothPath(p) {
    var d = "M" + p[0].x + " " + p[0].y;
    for (var i = 0; i < p.length - 1; i++) {
      var p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
      d += " C" + (p1.x + (p2.x - p0.x) / 6) + " " + (p1.y + (p2.y - p0.y) / 6) +
           " " + (p2.x - (p3.x - p1.x) / 6) + " " + (p2.y - (p3.y - p1.y) / 6) +
           " " + p2.x + " " + p2.y;
    }
    return d;
  }

  // Walk along the smooth curve and ripple it sideways: a gentle wave line.
  function wavyLine(guide, shift) {
    var total = guide.getTotalLength(), d = "";
    for (var s = 0; s <= total; s += STEP) {
      var a = guide.getPointAtLength(Math.max(0, s - 1));
      var b = guide.getPointAtLength(Math.min(total, s + 1));
      var len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      var nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;   // normal pointing west (left)
      var off = shift + WAVE_AMPLITUDE * Math.sin((2 * Math.PI * s) / WAVE_LENGTH);
      var pt = guide.getPointAtLength(s);
      d += (s ? " L" : "M") + (pt.x + nx * off).toFixed(1) + " " + (pt.y + ny * off).toFixed(1);
    }
    return d;
  }

  function drawLine() {
    var w = route.clientWidth, h = route.clientHeight;
    if (!w || !h) return;
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    svg.innerHTML = "";
    var guide = document.createElementNS(SVG_NS, "path");
    guide.setAttribute("d", smoothPath(markerPoints()));
    guide.setAttribute("fill", "none");
    svg.appendChild(guide);                       // must be in the page to be measured
    var echo = document.createElementNS(SVG_NS, "path");
    echo.setAttribute("class", "sw-coast__echo");
    echo.setAttribute("d", wavyLine(guide, ECHO_OFFSET));
    var main = document.createElementNS(SVG_NS, "path");
    main.setAttribute("class", "sw-coast__wave");
    main.setAttribute("d", wavyLine(guide, 0));
    svg.removeChild(guide);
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

  var FIRST_HOUR = 6, LAST_HOUR = 17;   // same daylight hours as the forecast page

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
      if (hour >= FIRST_HOUR && hour <= LAST_HOUR && h !== null && h !== undefined) heights.push(h);
    }
    if (!heights.length) return null;
    return { min: roundLikePython(Math.min.apply(null, heights)),
             max: roundLikePython(Math.max.apply(null, heights)) };
  }

  function showWaves(stop, range) {
    var slot = stop.querySelector(".sw-stop__waves");
    var lo = range.min.toFixed(1), hi = range.max.toFixed(1);
    var seen = document.createElement("span");
    seen.setAttribute("aria-hidden", "true");
    seen.textContent = lo === hi ? lo + " m" : lo + "–" + hi + " m";
    var heard = document.createElement("span");
    heard.className = "sw-visually-hidden";
    heard.textContent = lo === hi ? ", waves " + lo + " metres today"
                                  : ", waves " + lo + " to " + hi + " metres today";
    slot.appendChild(seen);
    slot.appendChild(heard);
  }

  var lats = stops.map(function (s) { return s.getAttribute("data-lat"); });
  var longs = stops.map(function (s) { return s.getAttribute("data-long"); });
  var url = "https://marine-api.open-meteo.com/v1/marine?latitude=" + lats.join(",") +
    "&longitude=" + longs.join(",") +
    "&hourly=wave_height&timezone=Asia%2FBeirut&forecast_days=1&cell_selection=sea";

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
