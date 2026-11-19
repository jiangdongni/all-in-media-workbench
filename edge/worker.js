// Keep a diagnostic receiver available even if a dependency fails to load.
let workerStartupError = '';
let workerReady = false;
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'worker-health' || sender.url !== chrome.runtime.getURL('popup.html')) return false;
  reply({ type: 'worker-health', ready: workerReady, error: workerStartupError,
    version: chrome.runtime.getManifest().version });
  return false;
});
try {
  importScripts('background.js');
  workerReady = true;
} catch (error) {
  workerStartupError = String(error?.message || error).slice(0, 500);
  console.error('ALL IN background startup failed:', error);
}
