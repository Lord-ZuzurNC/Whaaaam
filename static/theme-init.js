// Runs synchronously in <head>, before first paint, so a light-theme user never
// sees a dark flash. A separate file because the page's Content-Security-Policy
// blocks inline scripts. app.js owns the switch itself.
(function () {
  var VALID = ["latte", "macchiato"];
  var theme = null;
  try {
    var fromUrl = new URLSearchParams(window.location.search).get("theme");
    if (VALID.indexOf(fromUrl) !== -1) theme = fromUrl;
    if (!theme) {
      var saved = localStorage.getItem("theme");
      if (VALID.indexOf(saved) !== -1) theme = saved;
    }
  } catch (e) {
    // Private mode or blocked storage: fall through to the default.
  }
  document.documentElement.setAttribute("data-theme", theme || "macchiato");
})();
