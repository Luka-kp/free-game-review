// Toolbar button: on a chess.com game page, open that game in the Free Game
// Review app (it registers freegamereview:// links when installed). The browser
// asks once whether to allow opening the app.
chrome.action.onClicked.addListener((tab) => {
  const url = tab.url || '';
  const isGame = /chess\.com\/.*(live|daily)\/(game\/)?\d{5,}/.test(url);
  const link = isGame ? `freegamereview://review?game=${encodeURIComponent(url)}` : 'freegamereview://open';
  chrome.tabs.update(tab.id, { url: link });
});
