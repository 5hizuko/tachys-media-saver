// Helpers used by both the content script and the background worker.
globalThis.XMS = (() => {
  const DEFAULTS = {
    folder: '',          // subfolder of Downloads, blank = straight into Downloads
    askWhere: false,     // always show the Save As dialog
    gifFormat: 'gif',    // 'gif' or 'mp4'
    gifFps: 0,           // 0 = same as the original
    gifQuality: 'high',  // 'high', 'medium' or 'low'
    gifLimitMb: 0,       // 0 = no limit
    maxQuality: 0        // 0 = best available, otherwise 1080 or 720
  };

  const getSettings = () => chrome.storage.sync.get(DEFAULTS);

  // "1080p" means the short side, so portrait videos are labelled correctly too.
  function height(variant) {
    const m = /\/(\d+)x(\d+)\//.exec(variant.url);
    return m ? Math.min(+m[1], +m[2]) : 0;
  }

  // Highest bitrate MP4 that fits under the quality cap (or the smallest one if none do).
  function pickVariant(variants, cap) {
    const mp4 = (variants || [])
      .filter((v) => /^https:\/\/video\.twimg\.com\/.+\.mp4(\?|$)/.test(v.url))
      .sort((a, b) => b.bitrate - a.bitrate);
    if (!mp4.length) return null;
    if (!cap) return mp4[0];
    return mp4.find((v) => height(v) <= cap) || mp4[mp4.length - 1];
  }

  return { DEFAULTS, getSettings, height, pickVariant };
})();
