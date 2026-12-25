// Runs synchronously in <head>, before first paint, so a light-theme user never
// sees a dark flash. A separate file because the page's Content-Security-Policy
// blocks inline scripts. app.js owns the switch itself.
(function () {
  // A CSP in a <meta> cannot forbid framing, so a framed copy shows nothing.
  if (window.top !== window.self) document.documentElement.hidden = true;

  var choices = { theme: ["macchiato", "latte"], accent: ["mauve", "orange"] };
  Object.keys(choices).forEach(function (name) {
    var chosen = new URLSearchParams(location.search).get(name);
    try {
      if (choices[name].indexOf(chosen) === -1) chosen = localStorage.getItem(name);
    } catch (e) {
      // Private mode or blocked storage: fall through to the default.
    }
    if (choices[name].indexOf(chosen) === -1) chosen = choices[name][0];
    document.documentElement.setAttribute("data-" + name, chosen);
  });
})();
