const box = document.getElementById("forecast-days");
const lat = box.dataset.lat;
const long = box.dataset.long;
const spotKey = box.dataset.spot;

const marineUrl = "https://marine-api.open-meteo.com/v1/marine?latitude=" + lat +
  "&longitude=" + long +
  "&hourly=wave_height,swell_wave_height,swell_wave_period,swell_wave_direction" +
  "&timezone=Asia%2FBeirut&forecast_days=4&cell_selection=sea";

const windUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + lat +
  "&longitude=" + long +
  "&hourly=wind_speed_10m,wind_direction_10m" +
  "&timezone=Asia%2FBeirut&forecast_days=4&wind_speed_unit=kmh";

async function loadForecast() {
  try {
    const [m, w] = await Promise.all([fetch(marineUrl), fetch(windUrl)]);
    if (!m.ok || !w.ok) throw new Error("Open-Meteo " + m.status + " / " + w.status);
    const marine = (await m.json()).hourly;
    const wind = (await w.json()).hourly;

    const res = await fetch("/api/forecast/" + spotKey, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({marine: marine, wind: wind})
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);
    box.innerHTML = data.html;
    // NEW: tell day-picker.js the days are now in the page
    box.dispatchEvent(new CustomEvent("forecast:loaded", { bubbles: true }));
    // /NEW
  } catch (e) {
    console.error(e);
    // NEW: friendly error note with a "Try again" button (was plain text)
    showError();
    // /NEW
  }
}

// NEW: the loading note from forecast.html, kept so "Try again" can show it again
const loadingHTML = box.innerHTML;

function showError() {
  box.innerHTML =
    '<div class="sw-note sw-note--error" role="alert">' +
      '<p class="sw-note__title">The forecast didn’t come through</p>' +
      '<p>We couldn’t reach the wave service just now. Check your connection, then give it another go.</p>' +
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