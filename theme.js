// Light and dark mode. Follows the computer until the sun/moon button is used.
// Loaded before the popup is drawn, and kept in localStorage, so there is no flash.
const system = matchMedia('(prefers-color-scheme: dark)');
const root = document.documentElement;

function showTheme() {
  root.dataset.theme = localStorage.getItem('theme') || (system.matches ? 'dark' : 'light');
  const button = document.getElementById('theme');
  if (button) button.title = root.dataset.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
}

showTheme();
system.addEventListener('change', showTheme);

document.addEventListener('DOMContentLoaded', () => {
  showTheme();
  document.getElementById('theme').addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    // Switching back to match the computer goes back to following it.
    if (next === (system.matches ? 'dark' : 'light')) localStorage.removeItem('theme');
    else localStorage.setItem('theme', next);
    showTheme();
  });
});
