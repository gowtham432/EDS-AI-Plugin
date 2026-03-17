// content.js runs inside da.live page

// Listen for messages from popup.js
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'INSERT_TABLE') {
    insertTable(message.table);
    sendResponse({ success: true });
  }
});

// Insert table into da.live editor
function insertTable(tableText) {
  // Find the active editor element in da.live
  const editor = document.querySelector('.da-editor-container [contenteditable="true"]');
  
  if (!editor) {
    console.warn('EDS Assistant: Could not find da.live editor');
    return;
  }

  // Focus the editor first
  editor.focus();

  // Use execCommand to insert at cursor position
  document.execCommand('insertText', false, tableText);
}