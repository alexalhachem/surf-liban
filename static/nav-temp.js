// NEW: wrapped in a function so these names don't clash with forecast.js,
// which also declares box/lat/long (that clash stopped this file on forecast pages)
(function () {
// /NEW
const pill = document.getElementById("water-temp");
const box = document.getElementById("forecast-days");   // only exists on forecast pages

// Use the current spot on forecast pages, Batroun everywhere else
const lat = box ? box.dataset.lat : 34.2553;
const long = box ? box.dataset.long : 35.6581;

const url = "https://marine-api.open-meteo.com/v1/marine?latitude=" + lat +
  "&longitude=" + long +
  "&current=sea_surface_temperature&timezone=Asia%2FBeirut&cell_selection=sea";

fetch(url)
  .then(res => res.ok ? res.json() : null)
  .then(data => {
    const temp = data && data.current && data.current.sea_surface_temperature;
    if (temp != null) {
        const t = Math.round(temp);
        let icon = "mild";
        if (t < 18) icon = "cold";
        if (t > 24) icon = "warm";
        // NEW: the level only colours the dot (CSS: .water-temp[data-level]); it is not shown as text
        pill.dataset.level = icon;
        pill.textContent = "Water " + t + "°C";
        // /NEW
        pill.hidden = false;                     // show only on success
    }
  })
  .catch(() => {});                            // on failure, stay hidden
// NEW
})();
// /NEW