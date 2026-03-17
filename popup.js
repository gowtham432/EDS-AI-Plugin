// API key is loaded from Chrome storage (set in Settings page)
let OPENAI_API_KEY = '';

// Load API key from Chrome storage on startup
async function loadApiKey() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['openai_api_key'], (result) => {
      if (result.openai_api_key) {
        OPENAI_API_KEY = result.openai_api_key;
        resolve(true);
      } else {
        resolve(false);
      }
    });
  });
}

// DOM Elements
const repoName = document.getElementById('repo-name');
const userInput = document.getElementById('user-input');
const generateBtn = document.getElementById('generate-btn');
const loading = document.getElementById('loading');
const error = document.getElementById('error');
const errorMessage = document.getElementById('error-message');
const resultArea = document.getElementById('result-area');
const resultOutput = document.getElementById('result-output');
const copyBtn = document.getElementById('copy-btn');
const copySuccess = document.getElementById('copy-success');

// ─────────────────────────────────────────────────────────────
// REPO DETECTION
// ─────────────────────────────────────────────────────────────

async function detectRepo() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const url = tabs[0]?.url || '';
      const match = url.match(/da\.live\/#?\/edit#\/([^/]+)\/([^/]+)/);
      if (match) {
        resolve({ org: match[1], site: match[2] });
      } else {
        const match2 = url.match(/da\.live\/edit#\/([^/]+)\/([^/]+)/);
        if (match2) {
          resolve({ org: match2[1], site: match2[2] });
        } else {
          resolve(null);
        }
      }
    });
  });
}

// ─────────────────────────────────────────────────────────────
// GITHUB API
// ─────────────────────────────────────────────────────────────

async function getBlockNames(org, site) {
  const response = await fetch(
    `https://api.github.com/repos/${org}/${site}/contents/blocks`
  );
  if (!response.ok) throw new Error('Could not read blocks from GitHub');
  const data = await response.json();
  return data
    .filter((item) => item.type === 'dir')
    .map((item) => item.name);
}

async function getBlockCode(org, site, blockName) {
  let response = await fetch(
    `https://api.github.com/repos/${org}/${site}/contents/blocks/${blockName}/${blockName}.js`
  );
  // Fallback to adobe boilerplate
  if (!response.ok) {
    response = await fetch(
      `https://api.github.com/repos/adobe/aem-boilerplate/contents/blocks/${blockName}/${blockName}.js`
    );
  }
  if (!response.ok) throw new Error(`Block "${blockName}" not found in repo or Adobe boilerplate`);
  const data = await response.json();
  return atob(data.content);
}

// ─────────────────────────────────────────────────────────────
// INTENT DETECTION
// Detect what the user is asking for:
//   - "fields"     → list available fields as plain text
//   - "scenarios"  → return all variants with example tables
//   - "generate"   → generate a table for specific fields
// ─────────────────────────────────────────────────────────────

async function detectIntent(userRequest) {
  const lower = userRequest.toLowerCase();

  if (
    lower.includes('what fields') ||
    lower.includes('available fields') ||
    lower.includes('which fields') ||
    lower.includes('what are the fields') ||
    lower.includes('list fields') ||
    lower.includes('show fields')
  ) {
    return 'fields';
  }

  if (
    lower.includes('all scenarios') ||
    lower.includes('all variations') ||
    lower.includes('all variants') ||
    lower.includes('possible scenarios') ||
    lower.includes('give me all') ||
    lower.includes('show all')
  ) {
    return 'scenarios';
  }

  return 'generate';
}

// ─────────────────────────────────────────────────────────────
// IDENTIFY BLOCK
// ─────────────────────────────────────────────────────────────

async function identifyBlock(userRequest, blockNames) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 50,
      messages: [
        {
          role: 'system',
          content: `You are an AEM Edge Delivery Services assistant.
Available blocks: ${blockNames.join(', ')}.
Reply with ONLY the block name that best matches the user request.
If no match found reply with "unknown".`,
        },
        { role: 'user', content: userRequest },
      ],
    }),
  });
  const data = await response.json();
  return data.choices[0].message.content.trim().toLowerCase();
}

// ─────────────────────────────────────────────────────────────
// EXTRACT FIELDS FROM BLOCK CODE
// Returns array of field names the block supports
// ─────────────────────────────────────────────────────────────

async function extractFields(blockCode) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 200,
      messages: [
        {
          role: 'system',
          content: `You are an AEM EDS expert.
Analyze the block JS code and extract all supported field names (keys used in key-value rows).
Reply with ONLY a comma-separated list of field names. Nothing else.
Example: heading, description, image, button-text, button-link, badge`,
        },
        { role: 'user', content: blockCode },
      ],
    }),
  });
  const data = await response.json();
  const raw = data.choices[0].message.content.trim();
  return raw.split(',').map((f) => f.trim()).filter(Boolean);
}

// ─────────────────────────────────────────────────────────────
// VALIDATE REQUESTED FIELDS
// Check if user-requested fields exist in the block
// Returns { valid: true } or { valid: false, unknown: [], available: [] }
// ─────────────────────────────────────────────────────────────

async function validateFields(userRequest, blockCode) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 300,
      messages: [
        {
          role: 'system',
          content: `You are an AEM EDS expert.
Given a block's JS code and a user request, check if all the fields the user asked for are supported by the block.

Respond ONLY with JSON in this exact format:
{
  "valid": true
}
OR
{
  "valid": false,
  "unknown_fields": ["text"],
  "available_fields": ["heading", "description", "image", "button-text", "button-link", "badge"]
}

No explanation. No markdown. Just JSON.`,
        },
        {
          role: 'user',
          content: `Block code:\n${blockCode}\n\nUser request: ${userRequest}`,
        },
      ],
    }),
  });
  const data = await response.json();
  try {
    return JSON.parse(data.choices[0].message.content.trim());
  } catch {
    // If parsing fails, assume valid and continue
    return { valid: true };
  }
}

// ─────────────────────────────────────────────────────────────
// GENERATE TABLE (specific fields only)
// ─────────────────────────────────────────────────────────────

async function generateTable(userRequest, blockName, blockCode) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 500,
      messages: [
        {
          role: 'system',
          content: `You are an AEM Edge Delivery Services block assistant.
Based on the block code provided, generate a da.live table structure.

Rules:
- First row must be the block name: | ${blockName} | |
- Use ONLY the fields the user explicitly asked for — do NOT add extra fields
- If the user asked for "heading and button", include ONLY heading and button rows
- Use key-value rows based on what the block JS expects
- Return ONLY the markdown table, nothing else
- No explanation, no code blocks, just the table

Block code:
${blockCode}`,
        },
        { role: 'user', content: userRequest },
      ],
    }),
  });
  const data = await response.json();
  return data.choices[0].message.content.trim();
}

// ─────────────────────────────────────────────────────────────
// GENERATE ALL SCENARIOS
// Returns one example table per variant, stacked
// ─────────────────────────────────────────────────────────────

async function generateAllScenarios(blockName, blockCode) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 1000,
      messages: [
        {
          role: 'system',
          content: `You are an AEM Edge Delivery Services block assistant.
Analyze the block JS code and generate example da.live tables for ALL supported variants/scenarios.

Rules:
- For each variant, add a comment line above like: // Variant: default
- First row of each table must be the block name with variant if applicable: | ${blockName} | | or | ${blockName} (split) | |
- Use realistic placeholder content in value cells
- Stack all variants one after another separated by a blank line
- Return ONLY the tables and comment labels, nothing else

Block code:
${blockCode}`,
        },
        {
          role: 'user',
          content: `Show me all scenarios for the ${blockName} block`,
        },
      ],
    }),
  });
  const data = await response.json();
  return data.choices[0].message.content.trim();
}

// ─────────────────────────────────────────────────────────────
// UI HELPERS
// ─────────────────────────────────────────────────────────────

function showError(message) {
  error.classList.remove('hidden');
  errorMessage.innerHTML = message; // innerHTML so we can render field lists
  loading.classList.add('hidden');
  generateBtn.disabled = false;
}

function hideAll() {
  loading.classList.add('hidden');
  error.classList.add('hidden');
  resultArea.classList.add('hidden');
  copySuccess.classList.add('hidden');
}

function showResult(content) {
  loading.classList.add('hidden');
  resultArea.classList.remove('hidden');
  resultOutput.textContent = content;
  generateBtn.disabled = false;
}

// ─────────────────────────────────────────────────────────────
// MAIN GENERATE HANDLER
// ─────────────────────────────────────────────────────────────

generateBtn.addEventListener('click', async () => {
  const request = userInput.value.trim();
  if (!request) return;

  hideAll();
  loading.classList.remove('hidden');
  generateBtn.disabled = true;

  try {
    // 0. Check API key is loaded
    if (!OPENAI_API_KEY) {
      showError('⚠️ No API key set. <a href="#" id="open-settings">Open Settings</a> to add your OpenAI key.');
      document.addEventListener('click', (e) => {
        if (e.target.id === 'open-settings') chrome.runtime.openOptionsPage();
      });
      return;
    }

    // 1. Get repo info
    const repo = await detectRepo();
    if (!repo) {
      showError('Please open a da.live page first!');
      return;
    }

    // 2. Detect intent first
    const intent = await detectIntent(request);
    console.log('🧠 Intent detected:', intent);

    // 3. Get block names from GitHub
    const blockNames = await getBlockNames(repo.org, repo.site);
    console.log('📦 Blocks found:', blockNames);

    // 4. Identify block name
    // For fields/scenarios: match block name directly from request text
    // For generate: use AI to identify from full request
    let blockName;
    if (intent === 'fields' || intent === 'scenarios') {
      blockName = blockNames.find((name) => request.toLowerCase().includes(name.toLowerCase()));
      if (!blockName) {
        showError(`Could not find a block name in your request.<br>Available blocks: <strong>${blockNames.join(', ')}</strong>`);
        return;
      }
    } else {
      blockName = await identifyBlock(request, blockNames);
      if (blockName === 'unknown') {
        showError(`No matching block found.<br>Available blocks: <strong>${blockNames.join(', ')}</strong>`);
        return;
      }
    }
    console.log('🎯 Block identified:', blockName);

    // 5. Read the block's JS code
    const blockCode = await getBlockCode(repo.org, repo.site, blockName);
    console.log('📄 Block code fetched:', blockCode.substring(0, 200));

    // ── Intent: List available fields ──────────────────────
    if (intent === 'fields') {
      const fields = await extractFields(blockCode);
      showResult(
        `Available fields for "${blockName}" block:\n\n${fields.map((f) => `• ${f}`).join('\n')}`
      );
      return;
    }

    // ── Intent: All scenarios ──────────────────────────────
    if (intent === 'scenarios') {
      const scenarios = await generateAllScenarios(blockName, blockCode);
      showResult(scenarios);
      return;
    }

    // ── Intent: Insert into document ──────────────────────
    if (intent === 'insert') {
      const table = await generateTable(request, blockName, blockCode);
      console.log('📋 Table generated for insert:', table);

      // Send to content.js to inject into da.live
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        chrome.tabs.sendMessage(tabs[0].id, { type: 'INSERT_TABLE', table }, (response) => {
          if (chrome.runtime.lastError || !response?.success) {
            // Fallback — show in popup if injection fails
            showResult(table);
            showError('⚠️ Could not insert directly. Table shown below — copy and paste manually.');
          } else {
            showResult(`✅ Block inserted into document!

${table}`);
          }
        });
      });
      return;
    }

    // ── Intent: Generate table ─────────────────────────────

    // 6. Validate requested fields exist in the block
    const validation = await validateFields(request, blockCode);
    console.log('✅ Validation result:', validation);

    if (!validation.valid) {
      const unknownList = validation.unknown_fields?.join(', ') || 'some fields';
      const availableList = validation.available_fields?.join(', ') || 'unknown';
      showError(
        `⚠️ The field(s) <strong>${unknownList}</strong> don't exist in the <strong>${blockName}</strong> block.<br><br>
        Available fields: <strong>${availableList}</strong><br><br>
        Please update your prompt and try again.`
      );
      return;
    }

    // 7. Generate table
    const table = await generateTable(request, blockName, blockCode);
    console.log('📋 Table generated:', table);
    showResult(table);

  } catch (err) {
    showError(err.message);
  }
});

// ─────────────────────────────────────────────────────────────
// SETTINGS BUTTON
// ─────────────────────────────────────────────────────────────

document.getElementById('settings-btn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

// ─────────────────────────────────────────────────────────────
// COPY TO CLIPBOARD
// ─────────────────────────────────────────────────────────────

copyBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(resultOutput.textContent).then(() => {
    copySuccess.classList.remove('hidden');
    setTimeout(() => copySuccess.classList.add('hidden'), 3000);
  });
});

// ─────────────────────────────────────────────────────────────
// INIT — detect repo on popup open
// ─────────────────────────────────────────────────────────────

window.addEventListener('load', async () => {
  const [repo, hasKey] = await Promise.all([detectRepo(), loadApiKey()]);

  if (repo) {
    repoName.textContent = `${repo.org}/${repo.site}`;
  } else {
    repoName.textContent = 'Open a da.live page first';
  }

  if (!hasKey) {
    showError(
      '⚠️ No API key found. <a href="#" id="open-settings">Open Settings</a> to add your OpenAI key.'
    );
    document.addEventListener('click', (e) => {
      if (e.target.id === 'open-settings') chrome.runtime.openOptionsPage();
    });
  }
});