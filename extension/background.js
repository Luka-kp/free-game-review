// Toolbar button: on a chess.com game page, open that game in the review app.
// Change APP_URL if you host the app somewhere other than the local dev server.
const APP_URL = 'http://localhost:5173/';

chrome.action.onClicked.addListener((tab) => {
  const url = tab.url || '';
  const isGame = /chess\.com\/.*(live|daily)\/(game\/)?\d{5,}/.test(url);
  chrome.tabs.create({ url: isGame ? `${APP_URL}?game=${encodeURIComponent(url)}` : APP_URL });
});
