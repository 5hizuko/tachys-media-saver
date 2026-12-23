const fields = ['gifFormat', 'maxQuality', 'folder', 'askWhere'].map((id) => document.getElementById(id));

XMS.getSettings().then((settings) => {
  for (const el of fields) {
    if (el.type === 'checkbox') el.checked = settings[el.id];
    else el.value = String(settings[el.id]);
  }
});

for (const el of fields) {
  el.addEventListener(el.type === 'text' ? 'input' : 'change', () => {
    const value = el.type === 'checkbox' ? el.checked : el.id === 'maxQuality' ? Number(el.value) : el.value.trim();
    chrome.storage.sync.set({ [el.id]: value });
  });
}
