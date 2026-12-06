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
    "Paddle out or sleep in? Let's check.",
    "Wax on. Let's see what the sea says.",
    "Read the sea before you load the car.",
    "Dawn patrol or a late session? Let's find out.",
    "Glassy, choppy or flat? Have a look first.",
    "Somewhere on this coast, a wave has your name on it.",
    "Check the swell, then go chase it.",
    "Is today the day? Pick a spot and see.",
    "Four days of swell, one quick look."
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
  var LOOP = true;          // false = type one line and stop
  var WORD_DELAY = 220;     // ms between words
  var PAUSE = 4000;         // ms a full line stays before the next one
  var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  var i = Math.floor(Math.random() * LEADS.length);   // random first line

  function typeLine(text, done) {
    lead.textContent = "";
    var words = text.split(" ");
    var n = 0;
    var timer = setInterval(function () {
      var span = document.createElement("span");
      span.className = "word";
      span.textContent = words[n] + " ";
      lead.appendChild(span);                 // each word fades in via CSS
      n++;
      if (n === words.length) { clearInterval(timer); done(); }
    }, WORD_DELAY);
  }

  function next() {
    var text = LEADS[i];
    i = (i + 1) % LEADS.length;               // next line, wrap around
    if (reduceMotion) { lead.textContent = text; return; }   // no animation
    typeLine(text, function () {
      if (LOOP) setTimeout(next, PAUSE);
    });
  }

  next();
  // ===== /NEW =====
})();