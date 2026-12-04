/* Preferences live in chrome.storage.local; the right-click hand-off lives in
   chrome.storage.session. Outside the extension (local preview / tests) the same calls
   fall back to localStorage and a no-op, so the panel still runs. */

const ext = typeof chrome !== 'undefined' && chrome.storage ? chrome : null;
const PREFS = 'prefs:v2';

export async function loadPrefs() {
  try {
    if (ext) return (await ext.storage.local.get(PREFS))[PREFS] || null;
    return JSON.parse(localStorage.getItem(PREFS) || 'null');
  } catch {
    return null;
  }
}

let timer = 0;
export function savePrefs(prefs) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try {
      if (ext) ext.storage.local.set({ [PREFS]: prefs });
      else localStorage.setItem(PREFS, JSON.stringify(prefs));
    } catch {
      /* preferences are a convenience; ignore quota or privacy-mode errors */
    }
  }, 250);
}

async function currentWindowId() {
  try {
    if (ext && ext.windows) return (await ext.windows.getCurrent()).id;
  } catch {
    /* fall through */
  }
  return null;
}

/** Take (read and clear) an image URL the right-click command left for this window. */
async function takePending(windowId) {
  if (!ext) return null;
  const keys = ['pending:' + windowId, 'pending:any'];
  const found = await ext.storage.session.get(keys);
  const key = keys.find((k) => found[k]);
  if (!key) return null;
  await ext.storage.session.remove(key);
  const item = found[key];
  return Date.now() - item.at < 5 * 60 * 1000 ? item : null;
}

/** Calls `onImage({src, page})` for every right-click hand-off meant for this window. */
export async function watchPending(onImage) {
  if (!ext) return;
  const windowId = await currentWindowId();
  const check = async () => {
    const item = await takePending(windowId);
    if (item) onImage(item);
  };
  ext.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session') return;
    if (Object.keys(changes).some((k) => k.startsWith('pending:') && changes[k].newValue)) check();
  });
  check();
}
