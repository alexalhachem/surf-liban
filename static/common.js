// NEW: constants and helpers shared by coast.js (home) and day-picker.js (forecast).
// Load it before either of them.

var SurfWindow = {
  TIME_ZONE: "Asia/Beirut",   // the time zone the forecasts are asked for
  FIRST_HOUR: 6,              // daylight hours, same as api_client.py
  LAST_HOUR: 17,

  // {min: 0.8, max: 1.2} -> "0.8–1.2 m" (one number when both are the same)
  waveRange: function (waves) {
    var min = waves.min.toFixed(1), max = waves.max.toFixed(1);
    return (min === max ? max : min + "\u2013" + max) + " m";
  },

  // The same range for screen readers: "0.8 to 1.2 metres"
  waveWords: function (waves) {
    return SurfWindow.waveRange(waves).replace("\u2013", " to ").replace(" m", " metres");
  }
};
