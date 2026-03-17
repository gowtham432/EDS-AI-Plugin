const apiKeyInput = document.getElementById('api-key');
const toggleBtn = document.getElementById('toggle-visibility');
const saveBtn = document.getElementById('save-btn');
const clearBtn = document.getElementById('clear-btn');
const keyStatus = document.getElementById('key-status');
const saveFeedback = document.getElementById('save-feedback');
const clearFeedback = document.getElementById('clear-feedback');

// ── Load saved key on open ─────────────────────────────────
window.addEventListener('load', () => {
  chrome.storage.local.get(['openai_api_key'], (result) => {
    if (result.openai_api_key) {
      apiKeyInput.value = result.openai_api_key;
      showKeyStatus(result.openai_api_key);
    }
  });
});

// ── Show masked key status ─────────────────────────────────
function showKeyStatus(key) {
  if (!key) return;
  const masked = `${key.substring(0, 8)}${'*'.repeat(20)}${key.slice(-4)}`;
  keyStatus.textContent = `✓ Key saved: ${masked}`;
  keyStatus.classList.remove('hidden', 'error');
}

// ── Toggle show/hide ───────────────────────────────────────
toggleBtn.addEventListener('click', () => {
  if (apiKeyInput.type === 'password') {
    apiKeyInput.type = 'text';
    toggleBtn.textContent = '🙈';
  } else {
    apiKeyInput.type = 'password';
    toggleBtn.textContent = '👁';
  }
});

// ── Save key ───────────────────────────────────────────────
saveBtn.addEventListener('click', () => {
  const key = apiKeyInput.value.trim();

  if (!key) {
    keyStatus.textContent = '⚠ Please enter an API key.';
    keyStatus.classList.remove('hidden');
    keyStatus.classList.add('error');
    return;
  }

  if (!key.startsWith('sk-')) {
    keyStatus.textContent = '⚠ Invalid key format — should start with sk-';
    keyStatus.classList.remove('hidden');
    keyStatus.classList.add('error');
    return;
  }

  chrome.storage.local.set({ openai_api_key: key }, () => {
    showKeyStatus(key);
    saveFeedback.classList.remove('hidden');
    clearFeedback.classList.add('hidden');
    setTimeout(() => saveFeedback.classList.add('hidden'), 3000);
  });
});

// ── Clear key ──────────────────────────────────────────────
clearBtn.addEventListener('click', () => {
  chrome.storage.local.remove(['openai_api_key'], () => {
    apiKeyInput.value = '';
    keyStatus.classList.add('hidden');
    clearFeedback.classList.remove('hidden');
    saveFeedback.classList.add('hidden');
    setTimeout(() => clearFeedback.classList.add('hidden'), 3000);
  });
});