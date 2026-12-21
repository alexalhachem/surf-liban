const box = document.getElementById("forecast-days");
const lat = box.dataset.lat;
const long = box.dataset.long;
const spotKey = box.dataset.spot;

const marineUrl = "https://marine-api.open-meteo.com/v1/marine?latitude=" + lat +
  "&longitude=" + long +
  "&hourly=wave_height,swell_wave_height,swell_wave_period,swell_wave_direction" +
  ",sea_surface_temperature" + // NEW: water temperature
  "&timezone=Asia%2FBeirut&forecast_days=4&cell_selection=sea";

const windUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + lat +
  "&longitude=" + long +
  "&hourly=wind_speed_10m,wind_direction_10m" +
  ",weather_code,temperature_2m&daily=sunrise,sunset" + // NEW: sky, air temperature, sun times
  "&timezone=Asia%2FBeirut&forecast_days=4&wind_speed_unit=kmh";

let busy = false; // NEW: true when Open-Meteo answered "too many requests" (429)

async function loadForecast() {
  busy = false; // NEW
  try {
    // NEW: give up after 15 s, so a hung request ends in "Try again" instead of loading forever
    const signal = AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined;
    // /NEW
    const [m, w] = await Promise.all([fetch(marineUrl, {signal}), fetch(windUrl, {signal})]); // NEW: + signal
    // NEW: 429 = Open-Meteo's request limit was reached, not a problem with the visitor's connection
    if (m.status === 429 || w.status === 429) { busy = true; }
    // /NEW
    if (!m.ok || !w.ok) throw new Error("Open-Meteo " + m.status + " / " + w.status);
    const marine = (await m.json()).hourly;
    // NEW: the weather answer also has a daily block (sunrise, sunset)
    const weather = await w.json();
    const wind = weather.hourly;
    const daily = weather.daily;
    // /NEW

    const res = await fetch("/api/forecast/" + spotKey, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({marine: marine, wind: wind, daily: daily}), // NEW: + daily
      signal: signal // NEW
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    if (!data.days.length) throw new Error("No forecast days."); // NEW: never leave the page blank
    box.innerHTML = data.html;
    // NEW: tell day-picker.js the days are now in the page (and hand it the data)
    box.dispatchEvent(new CustomEvent("forecast:loaded", { bubbles: true, detail: { days: data.days } }));
    // /NEW
    // NEW: after "Try again", move keyboard focus on to the selected day
    if (document.activeElement === box) {
      const tab = document.querySelector('.sw-daytab[aria-selected="true"]');
      if (tab) tab.focus();
    }
    box.removeAttribute("tabindex");
    // /NEW
  } catch (e) {
    console.error(e);
    // NEW: friendly error note with a "Try again" button (was plain text)
    showError();
    // /NEW
  }
}

// NEW: the loading skeleton from forecast.html, kept so "Try again" can show it again
const loadingHTML = box.innerHTML;

function showError() {
  box.innerHTML =
    '<div class="sw-note sw-note--error" role="alert">' +
      '<svg class="sw-note__mark" viewBox="0 0 32 20" aria-hidden="true" focusable="false">' +
        '<path d="M1 13c4 0 4-5 8-5s4 5 8 5 4-5 8-5 4 5 6 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
      '<p class="sw-note__title">The forecast didn’t come through</p>' +
      // NEW: a different line when the wave service is busy (429), so we don't blame the visitor's connection
      (busy
        ? '<p>The wave service is busy right now. Give it a few minutes, then try again.</p>'
        : '<p>We couldn’t reach the wave service just now. Check your connection, then give it another go.</p>') +
      // /NEW
      '<button type="button" class="btn sw-note__retry">Try again</button>' +
    '</div>';
  box.querySelector(".sw-note__retry").addEventListener("click", function () {
    box.innerHTML = loadingHTML;
    box.setAttribute("tabindex", "-1");   // keep keyboard focus nearby while it reloads
    box.focus();
    loadForecast();
  });
}
// /NEW

loadForecast();