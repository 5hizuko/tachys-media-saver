const fields = [...document.querySelectorAll('select, input')];
const isNumber = (id) => typeof XMS.DEFAULTS[id] === 'number';

function refresh() {
  const mp4 = document.getElementById('gifFormat').value === 'mp4';
  for (const select of document.querySelectorAll('.gif-only select')) select.disabled = mp4;
}

XMS.getSettings().then((settings) => {
  for (const el of fields) {
    if (el.type === 'checkbox') el.checked = settings[el.id];
    else el.value = String(settings[el.id]);
  }
  refresh();
});

for (const el of fields) {
  el.addEventListener(el.type === 'text' ? 'input' : 'change', () => {
    const value = el.type === 'checkbox' ? el.checked : isNumber(el.id) ? Number(el.value) : el.value.trim();
    chrome.storage.sync.set({ [el.id]: value });
    refresh();
  });
}

// Enter in the subfolder box shouldn't reload the popup.
document.querySelector('form').addEventListener('submit', (event) => event.preventDefault());
