// Set the theme before first paint so there is no flash of the wrong colours.
(function () {
  try {
    var t = localStorage.getItem('jp-theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch (e) { /* storage blocked: follow the OS setting */ }
})();
