// NEW: day picker — show ONE forecast day at a time.
//
// forecast.js puts the days into #forecast-days, then fires "forecast:loaded".
// This file turns each <section class="day" data-date="YYYY-MM-DD"> into a tab
// panel and builds a tab list (Today, Tomorrow, "Tue 8 Dec", ...) inside
// .sw-slot--daypicker. Switching tabs only hides/shows panels: no refetch.
//
// Keyboard (WAI-ARIA tabs pattern): Left/Right arrows move between days,
// Home/End jump to the first/last day, Tab moves into the visible day.

(function () {
  "use strict";

  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // forecast.js asks Open-Meteo for Beirut time, so "today" means today in Beirut.
  var FORECAST_TIME_ZONE = "Asia/Beirut";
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

  // Today's calendar date in the forecast's time zone.
  function todayInForecastZone() {
    try {
      var parts = new Intl.DateTimeFormat("en-US", {
        timeZone: FORECAST_TIME_ZONE, year: "numeric", month: "numeric", day: "numeric"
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

  // ---------- building the tabs ----------

  function buildPicker(box) {
    var panels = Array.prototype.slice.call(box.querySelectorAll("section.day[data-date]"));
    var mount = document.querySelector(".sw-slot--daypicker");
    if (!panels.length || !mount) return;

    var today = todayInForecastZone();
    var list = document.createElement("div");
    list.className = "sw-daytabs";
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Forecast days");

    var tabs = panels.map(function (panel, i) {
      var iso = panel.getAttribute("data-date");
      var tabId = "day-tab-" + i;
      var panelId = panel.id || "day-panel-" + i;

      var tab = document.createElement("button");
      tab.type = "button";
      tab.className = "sw-daytab";
      tab.id = tabId;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panelId);
      tab.title = shortDate(parseIsoDate(iso)); // full date on hover for Today/Tomorrow

      var label = document.createElement("span");
      label.className = "sw-daytab__label";
      label.textContent = friendlyLabel(iso, today);
      tab.appendChild(label);

      // Reuse the day's own rating badge (word + colour) as the small pill.
      var badge = panel.querySelector(".sw-day__title .sw-rating");
      if (badge) {
        var sep = document.createElement("span");
        sep.className = "sw-visually-hidden";
        sep.textContent = ", ";               // screen readers say "Today, Good"
        tab.appendChild(sep);
        tab.appendChild(badge.cloneNode(true));
      }

      // Day heading: "Today · Mon 7 Dec", "Tomorrow · Tue 8 Dec", or "Wed 9 Dec".
      var heading = panel.querySelector(".sw-day__date");
      if (heading) {
        var friendly = friendlyLabel(iso, today), full = shortDate(parseIsoDate(iso));
        heading.textContent = friendly;
        if (friendly !== full) {
          var when = document.createElement("span");
          when.className = "sw-day__when";
          when.textContent = full;
          heading.appendChild(document.createTextNode(" "));
          heading.appendChild(when);
        }
      }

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
      scrollTabIntoStrip(tabs[index]);
      updateEdges();
      if (fromUser) {
        tabs[index].focus({ preventScroll: true });
        keepPanelStartVisible(panels[index]);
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

    // If the reader had scrolled down into a long day, start the new day just
    // under the sticky picker instead of leaving them in the middle (or past the
    // end) of it. If the top of the day is already visible, don't move at all.
    // "Start" = the first visible thing under the picker (later: the chart card).
    function keepPanelStartVisible(panel) {
      var start = mount.nextElementSibling;
      while (start && start.getClientRects().length === 0) start = start.nextElementSibling;
      start = start || panel;
      var pickerBottom = mount.getBoundingClientRect().bottom;
      var startTop = start.getBoundingClientRect().top;
      var gap = parseFloat(getComputedStyle(mount.parentElement).rowGap) || 0;
      if (startTop < pickerBottom + gap) {
        window.scrollBy(0, startTop - pickerBottom - gap);
      }
    }

    select(0, false); // land on day 1
  }

  // ---------- hook into forecast.js ----------

  document.addEventListener("forecast:loaded", function (e) {
    buildPicker(e.target);
  });

  // In case the days were already in the page before this file ran.
  var box = document.getElementById("forecast-days");
  if (box && box.querySelector("section.day[data-date]")) buildPicker(box);
})();
