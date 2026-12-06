// NEW: background photo — same photo while you browse, a new one on refresh.
//
// Loaded right after <body> opens (not deferred), so the photo is set before
// anything is painted: no flash of the wrong picture.
//
//   - Clicking between pages: keep the photo stored for this tab (sessionStorage).
//   - Browser refresh: pick a new random photo (never the same one twice in a row).
//   - New session (new tab / browser restarted): nothing stored yet, so pick one.
//
// To add or remove a photo, edit PHOTOS only. Files live in static/img/.

(function () {
  "use strict";

  var PHOTOS = [
    { file: "pexels-jess-vide-5007218.jpg",   by: "jess-vide",  id: "5007218" },
    { file: "pexels-jess-vide-7502343.jpg",   by: "jess-vide",  id: "7502343" },
    { file: "pexels-matthardy-1533720.jpg",   by: "matthardy",  id: "1533720" },
    { file: "pexels-serhattugg-27094858.jpg", by: "serhattugg", id: "27094858" }
  ];
  var STORAGE_KEY = "sw-bg-photo";

  // static/img/ sits next to this script, so build the URL from our own src.
  var script = document.currentScript;
  var imgBase = script ? script.src.replace(/background\.js(\?.*)?$/, "img/") : "/static/img/";

  function wasReload() {
    var nav = performance.getEntriesByType && performance.getEntriesByType("navigation")[0];
    if (nav) return nav.type === "reload";
    return !!(performance.navigation && performance.navigation.type === 1); // older browsers
  }

  function findPhoto(file) {
    for (var i = 0; i < PHOTOS.length; i++) if (PHOTOS[i].file === file) return PHOTOS[i];
    return null;
  }

  // sessionStorage can throw (private mode, storage disabled): then just pick randomly.
  function readSaved() { try { return sessionStorage.getItem(STORAGE_KEY); } catch (e) { return null; } }
  function save(file) { try { sessionStorage.setItem(STORAGE_KEY, file); } catch (e) {} }

  function pickRandom(exceptFile) {
    var choices = PHOTOS.filter(function (p) { return p.file !== exceptFile; });
    if (!choices.length) choices = PHOTOS;
    return choices[Math.floor(Math.random() * choices.length)];
  }

  var saved = readSaved();
  var photo = wasReload() ? null : findPhoto(saved);
  if (!photo) {
    photo = pickRandom(saved);
    save(photo.file);
  }

  document.body.style.setProperty("--bg-photo", "url('" + imgBase + photo.file + "')");

  // The footer comes later in the page: fill in its photo credit once it exists.
  function updateCredit() {
    var credit = document.querySelector(".sw-photo-credit");
    var link = credit && credit.querySelector("a");
    if (!link) return;
    link.href = "https://www.pexels.com/photo/" + photo.id + "/";
    link.textContent = "@" + photo.by + " on Pexels";
    credit.hidden = false;
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", updateCredit);
  } else {
    updateCredit();
  }
})();
