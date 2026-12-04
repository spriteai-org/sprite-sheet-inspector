/* SpriteAI.io Sprite Sheet Inspector — service worker.
   Two jobs only:
   1. The toolbar button opens the side panel.
   2. The image right-click command "Inspect Sprite Sheet (SpriteAI.io)" opens the side panel
      and hands it the image URL through chrome.storage.session (memory only, cleared when
      Chrome closes). The panel reads the pixels itself; nothing is sent anywhere else. */

const MENU_ID = 'spriteai-inspect-sprite-sheet';

function enablePanelOnActionClick() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.warn('SpriteAI.io: could not set the side panel behaviour.', error));
}

chrome.runtime.onInstalled.addListener(() => {
  enablePanelOnActionClick();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Inspect Sprite Sheet (SpriteAI.io)',
      contexts: ['image'],
    });
  });
});

chrome.runtime.onStartup.addListener(enablePanelOnActionClick);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !info.srcUrl) return;
  const windowId = tab && tab.windowId >= 0 ? tab.windowId : null;

  // sidePanel.open() must run synchronously inside the click (user gesture), before any await.
  if (windowId !== null) {
    chrome.sidePanel
      .open({ windowId })
      .catch((error) => console.warn('SpriteAI.io: could not open the side panel.', error));
  }

  const key = 'pending:' + (windowId ?? 'any');
  chrome.storage.session
    .set({ [key]: { src: info.srcUrl, page: info.pageUrl || '', at: Date.now() } })
    .catch((error) => console.warn('SpriteAI.io: could not hand the image to the panel.', error));
});
