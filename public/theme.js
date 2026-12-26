/*
 * Sets light or dark before anything is drawn, so the page never flashes in the wrong colors.
 * The choice is made under Settings and kept on this device only. Without one, the device's own setting is followed.
 */
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let choice = null;
    try { choice = localStorage.getItem('duewright-theme'); } catch { /* Storage is blocked: follow the device. */ }
    document.documentElement.dataset.theme = choice === 'light' || choice === 'dark' ? choice : dark.matches ? 'dark' : 'light';
  };
  apply();
  dark.addEventListener('change', apply);
  addEventListener('storage', apply);
  addEventListener('duewright-theme', apply);
})();
