// NEW: home page copy — a different friendly line on every visit.
//
// Loaded right after the hero and the spots label, so the text is swapped
// before the page is painted. The text written in home.html stays as the
// fallback when JavaScript is off.

(function () {
  "use strict";

  // Under the big "Surf Window" title.
  var LEADS = [
    "Ready to grab your board?",
    "Skip the coffee run. The sea is serving.",
    "Wax on. Let's see what the sea says.",
    "Read the sea before you load the car.",
    "Technically, this counts as checking the weather.",
    "Fall gracefully. The sea keeps no records.",
    "Somewhere on this coast, a wave has your name on it.",
    "Every legend started with a wipeout.",
    "Is today the day? Pick a spot and see.",
    "My happiness comes in waves."
  ];

  // Small label above the spot cards (it also names that list for screen readers).
  var SPOT_LABELS = [
    "Pick your break",
    "Where are we paddling out?",
    "Choose your lineup",
    "Where to today?",
    "Your breaks, north to south",
    "Find your peak"
  ];

  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

  var lead = document.querySelector(".sw-hero .sw-lead");
  var label = document.getElementById("spots-label");
  if (label) label.textContent = pick(SPOT_LABELS);
  if (!lead) return;

  // ===== NEW: word-by-word typing for the lead line =====
  // Every line is also laid out invisibly in the same spot (the "sizers"), so the lead
  // is always as tall as its longest line and nothing below it moves. A line's words
  // are all placed at once and only faded in, so they never shift either. Same rhythm
  // for every line, whatever the text. The look (drift, blur, easing) is in theme.css.
  var LOOP = true;       // false = type one line and stop
  var WORD_STEP = 160;   // ms between words
  var WORD_IN = 600;     // ms for one word to fade in
  var HOLD = 4000;       // ms the full line stays
  var OUT = 500;         // ms for the line to fade away
  var GAP = 250;         // ms of calm before the next line

  var i = Math.floor(Math.random() * LEADS.length);   // random first line
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    lead.textContent = LEADS[i];                       // no animation
    return;
  }

  lead.textContent = "";
  lead.classList.add("sw-typing");
  lead.style.setProperty("--type-step", WORD_STEP + "ms");
  lead.style.setProperty("--type-in-dur", WORD_IN + "ms");
  lead.style.setProperty("--type-out-dur", OUT + "ms");
  LEADS.forEach(function (text) {
    var sizer = document.createElement("span");
    sizer.className = "sw-typing__sizer";
    sizer.setAttribute("aria-hidden", "true");
    sizer.textContent = text;
    lead.appendChild(sizer);
  });
  var line = document.createElement("span");
  line.setAttribute("aria-hidden", "true");
  lead.appendChild(line);
  var spoken = document.createElement("span");   // screen readers get the whole line once
  spoken.className = "sw-visually-hidden";
  lead.appendChild(spoken);

  // A random line that is never the one just shown.
  function nextIndex(current) {
    var n = Math.floor(Math.random() * (LEADS.length - 1));   // pick among the other lines
    return n >= current ? n + 1 : n;                          // skip over the current one
  }

  function show() {
    var words = LEADS[i].split(" ");
    spoken.textContent = LEADS[i];
    line.className = "sw-typing__line";           // words start hidden
    line.textContent = "";
    words.forEach(function (word, k) {
      var span = document.createElement("span");
      span.className = "sw-word";
      span.style.setProperty("--i", k);           // CSS delays word k by k steps
      span.textContent = word;
      line.appendChild(span);
      if (k < words.length - 1) line.appendChild(document.createTextNode(" "));
    });
    void line.offsetWidth;                        // so the words fade in from hidden
    line.classList.add("is-in");

    if (!LOOP) return;
    setTimeout(function () {
      line.classList.add("is-out");
      setTimeout(function () {
        i = nextIndex(i);                         // random, never the same line twice in a row
        show();
      }, OUT + GAP);
    }, (words.length - 1) * WORD_STEP + WORD_IN + HOLD);
  }

  requestAnimationFrame(show);   // start with the first paint
  // ===== /NEW =====
})();