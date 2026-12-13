// AI Panel - Background Service Worker

// Shared AI tables (URL patterns / display names / hostname helpers) live in
// shared/constants.js — the single source of truth also used by the side panel
// and split view. Must be imported before anything reads AI_URL_PATTERNS.
importScripts('shared/constants.js');

// Content-script file per AI. The filename convention is content/<aiType>.js.
const AI_SITE_SCRIPTS = {};
for (const aiType of AI_TYPES) {
  AI_SITE_SCRIPTS[aiType] = `content/${aiType}.js`;
}

// Every site script depends on the shared helper stack (content/dom-utils.js +
// content/base.js), which must be injected first, in order. The list is derived
// from the site scripts so a new AI can never be registered with an incomplete
// file list again — previously base.js (and dom-utils.js for chatgpt) were
// missing, so on-demand re-injection into an already-open tab silently no-opped
// at `if (!window.AIPanelBase?.boot(AI_TYPE)) return;` and messages never
// reached the page even though the tab was "connected".
const CONTENT_SCRIPT_FILES = {};
for (const [aiType, siteScript] of Object.entries(AI_SITE_SCRIPTS)) {
  CONTENT_SCRIPT_FILES[aiType] = ['content/dom-utils.js', 'content/base.js', siteScript];
}

// Store latest responses using chrome.storage.session (persists across service worker restarts)
// Always expose every known AI key (derived from AI_URL_PATTERNS) so callers get
// a consistent shape even for AIs that have never produced a response.
function emptyResponses() {
  const responses = {};
  for (const aiType of Object.keys(AI_URL_PATTERNS)) {
    responses[aiType] = null;
  }
  return responses;
}

async function getStoredResponses() {
  const result = await chrome.storage.session.get('latestResponses');
  const stored = result.latestResponses || {};
  // Backfill any newly added AI with null while preserving existing values
  const responses = emptyResponses();
  for (const aiType of Object.keys(responses)) {
    if (Object.prototype.hasOwnProperty.call(stored, aiType)) {
      responses[aiType] = stored[aiType];
    }
  }
  return responses;
}

async function setStoredResponse(aiType, content) {
  const responses = await getStoredResponses();
  responses[aiType] = content;
  await chrome.storage.session.set({ latestResponses: responses });
}

// Open side panel when extension icon is clicked
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId });
});

// Set side panel behavior
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Listen for messages from side panel and content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ success: false, error: err.message }));
  return true; // Keep channel open for async response
});

async function handleMessage(message, sender) {
  switch (message.type) {
    case 'SEND_MESSAGE':
      return await sendMessageToAI(message.aiType, message.message);

    case 'SEND_FILES':
      return await sendFilesToAI(message.aiType, message.files);

    case 'GET_RESPONSE':
      // Query content script directly for real-time response (not from storage)
      return await getResponseFromContentScript(message.aiType);

    case 'CHECK_CONNECTION':
      // Liveness probe used by the side panel to verify a content script is
      // actually reachable (and re-inject it if it went missing).
      return await checkAIConnection(message.aiType);

    case 'RESPONSE_CAPTURED':
      // Content script captured a response
      await setStoredResponse(message.aiType, message.content);
      // Forward to side panel (include content for discussion mode)
      notifySidePanel('RESPONSE_CAPTURED', { aiType: message.aiType, content: message.content });
      return { success: true };

    case 'ENSURE_TAB': {
      // A-plan auto-open: the side panel asks for a model tab that is not
      // currently open. Create it in the background, then poll until the
      // content script is reachable (checkAIConnection pings and re-injects
      // if needed), so the following SEND_MESSAGE lands on a live tab.
      const aiType = message.aiType;
      const home = (typeof AI_HOME_URLS !== 'undefined' && AI_HOME_URLS[aiType]) || null;
      if (!home) return { success: false, error: 'unknown aiType: ' + aiType };
      const deadline = Date.now() + 60000;
      let tabId = null;
      while (Date.now() < deadline) {
        // 已创建过则直接用该 tab 检查 —— 首次加载的重定向(chatgpt 登录检查、
        // grok -> accounts.x.ai)会让 hostname 匹配瞬间失败, 重查会误判
        // 「不存在」而再建一个(实测 chatgpt/grok 双标签)。
        if (tabId !== null) {
          try {
            const inputCheck = await sendTabMessage(tabId, { type: 'CHECK_INPUT' });
            if (inputCheck?.ready) {
              await resetEphemeralState(tabId, aiType);
              return { success: true };
            }
          } catch (err) { /* content script not injected yet */ }
          await new Promise(r => setTimeout(r, 1500));
          continue;
        }
        const probe = await checkAIConnection(aiType);
        if (probe.connected) {
          // 已有可用标签(之前就开着) —— 找到它的 id 后走同一就绪检查。
          // incognito/temp 等临时对话面不算可用(见 isEphemeralChatUrl),
          // 命中时留在下面新建普通 tab。
          try {
            const tabsNow = await chrome.tabs.query({});
            const patterns = AI_URL_PATTERNS[aiType] || [];
            const match = tabsNow.find(t => {
              try {
                if (isEphemeralChatUrl(t.url)) return false;
                const h = new URL(t.url).hostname.toLowerCase().replace(/^www\./, '');
                return patterns.some(pt => hostnameMatches(h, pt));
              } catch (e) { return false; }
            });
            tabId = match ? match.id : null;
            if (tabId) continue;
          } catch (err) { /* fall through */ }
        }
        // 尚无该站标签 —— 创建(仅一次, tabId 记忆后不再重查)
        try {
          const t = await chrome.tabs.create({ url: home, active: false });
          tabId = t.id;
        } catch (err) {
          return { success: false, error: err.message };
        }
        await new Promise(r => setTimeout(r, 1500));
      }
      return { success: false, error: 'timeout waiting for ' + aiType + ' composer to become ready' };
    }


    case 'DEBUGGER_SEND': {
      // 豆包只响应 trusted 输入(isTrusted=true, 合成 click/KeyboardEvent
      // 全部无效——CDP 实测)。content script 经此通道用 chrome.debugger 的
      // trusted 输入管线完成写入+发送; attach 期间该标签顶部会显示
      // Chrome 强制的「正在调试此浏览器」横幅, detach 后消失。
      const tabId = sender.tab?.id;
      if (!tabId) return { success: false, error: 'no sender tab' };
      const target = { tabId };
      try {
        await chrome.debugger.attach(target, '1.3');
      } catch (err) {
        if (!/Another debugger|already attached/i.test(err.message)) {
          return { success: false, error: 'attach failed: ' + err.message };
        }
      }
      try {
        const key = async (type, opts) =>
          await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', Object.assign({ type }, opts));
        // 先在 debugger 会话内聚焦编辑器 —— Input.insertText 落在当前焦点
        // 元素, 而标签激活/SPA 挂载过程中页面焦点未必在编辑器上(实测
        // 「对话框空白」: content script 侧的 focus() 时序对不上)。
        const focusRes = await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
          expression: "(function(){ var eds = Array.from(document.querySelectorAll('[contenteditable=\"true\"]')).filter(function(e){ return e.offsetParent; }); var ed = eds[eds.length - 1]; if (!ed) return 'NO_EDITOR'; ed.focus(); return 'focused'; })()",
          returnByValue: true
        });
        if (focusRes?.result?.value === 'NO_EDITOR') {
          return { success: false, error: 'composer not found on page' };
        }
        await new Promise(r => setTimeout(r, 300));
        // trusted Ctrl+A + Delete 清掉残留(重试场景输入框可能有旧文本)
        await key('keyDown', { modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
        await key('keyUp', { modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
        await key('keyDown', { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
        await key('keyUp', { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
        await chrome.debugger.sendCommand(target, 'Input.insertText', { text: message.text });
        await new Promise(r => setTimeout(r, 400)); // 让前端感知输入
        await key('keyDown', { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await key('keyUp', { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await new Promise(r => setTimeout(r, 500));
        return { success: true };
      } catch (err) {
        return { success: false, error: 'debugger input failed: ' + err.message };
      } finally {
        try { await chrome.debugger.detach(target); } catch (e) { /* already detached */ }
      }
    }

    // 适配器请求的硬导航(chrome.tabs.update 级别的完整重载)。
    // 与 content script 内的 location.reload 不同，浏览器级导航能清掉站点的
    // SPA 运行时状态(元宝的临时对话态就是这类 —— 软重载会被原样保留)。
    case 'HARD_NAVIGATE': {
      const tabId = sender.tab?.id;
      const url = message.url;
      if (!tabId || !url) return { success: false, error: 'missing tabId/url' };
      await chrome.tabs.update(tabId, { url });
      return { success: true };
    }

    case 'ACTIVATE_TAB':
      // 后台标签限制(gemini 等 Angular/Quill 站点在 hidden 标签里响应式更新
      // 被浏览器挂起, 点击发送无效——用户实测「只有手动点开 Gemini 标签才会
      // 激活对话」)。content script 提交失败时请求激活自己: 还原聚焦窗口 +
      // 激活标签, 让页面恢复 visible 后再重试。
      try {
        if (sender.tab?.windowId) {
          await chrome.windows.update(sender.tab.windowId, { focused: true, state: 'normal' });
        }
        if (sender.tab?.id) {
          await chrome.tabs.update(sender.tab.id, { active: true });
        }
      } catch (err) {
        // 窗口已聚焦/标签已激活等无害失败
      }
      return { success: true };

    case 'CONTENT_SCRIPT_READY':
      // Content script loaded and ready
      const aiType = getAITypeFromUrl(sender.tab?.url);
      if (aiType) {
        notifySidePanel('TAB_STATUS_UPDATE', { aiType, connected: true });
      }
      return { success: true };

    case 'OPEN_SPLITVIEW':
      // Open the split-screen dashboard in a new tab
      await chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel/splitview.html') });
      return { success: true };

    case 'SPLITVIEW_POLL':
      // Single poll: return debate status + latest responses for all mapped AIs
      return await handleSplitviewPoll();

    case 'PUBLISH_DEBATE_STATUS':
      // Side panel publishes debate state to session storage for the split view
      // to read. A terminal status (active: false, published on end/abort/reset)
      // clears the stored status so a freshly opened split view never shows a
      // stale, already-finished debate.
      if (message.status && message.status.active === false) {
        await chrome.storage.session.remove('debateStatus');
      } else {
        await chrome.storage.session.set({ debateStatus: message.status });
      }
      return { success: true };

    default:
      return { error: 'Unknown message type' };
  }
}

// ===== Split View support =====
async function handleSplitviewPoll() {
  // Read published status (covers both debate and discussion modes)
  const statusResult = await chrome.storage.session.get('debateStatus');
  const status = statusResult.debateStatus || null;

  // Determine which AIs to poll based on mode
  let aiTypes = ['claude', 'chatgpt', 'deepseek', 'glm'];
  if (status) {
    if (status.mode === 'discussion' && status.participants) {
      // Discussion mode: poll the 2 participants
      aiTypes = status.participants;
    } else if (status.roleAIMap) {
      // Debate mode: poll all mapped AIs
      const mapped = Object.values(status.roleAIMap);
      aiTypes = [...new Set(mapped)]; // dedupe
    }
  }

  // Fetch latest responses in parallel (real-time DOM content from content scripts)
  const responses = {};
  await Promise.all(aiTypes.map(async (ai) => {
    try {
      const resp = await getResponseFromContentScript(ai);
      responses[ai] = resp.content || '';
    } catch (e) {
      responses[ai] = '';
    }
  }));

  return { debateStatus: status, responses };
}

async function checkAIConnection(aiType) {
  try {
    const tab = await findAITab(aiType);
    if (!tab) return { connected: false, reason: 'no-tab' };
    // Ping the content script; sendMessageToContentScript re-injects it if it
    // went missing (e.g. the tab was opened before the extension was loaded).
    await sendMessageToContentScript(tab, aiType, { type: 'PING' });
    return { connected: true };
  } catch (err) {
    return { connected: false, reason: err.message };
  }
}

async function getResponseFromContentScript(aiType) {
  try {
    const tab = await findAITab(aiType);
    if (!tab) {
      // Fallback to stored response if tab not found — flagged stale so the
      // side panel can mark it as the previous round's reply instead of
      // presenting it unlabeled as current.
      const responses = await getStoredResponses();
      return { content: responses[aiType], stale: true, reason: 'no-tab' };
    }

    // Query content script for real-time DOM content. Must go through
    // sendMessageToContentScript (not bare tabs.sendMessage) so a missing or
    // invalidated content script — e.g. after an extension reload — gets
    // re-injected and retried. This used to be the only message path without
    // that self-heal, which made aggregation silently fall back to stored
    // (old) replies or null while every other path kept working.
    const response = await sendMessageToContentScript(tab, aiType, {
      type: 'GET_LATEST_RESPONSE'
    });

    return { content: response?.content || null };
  } catch (err) {
    // Fallback to stored response on error, flagged stale (see above)
    console.log('[AI Panel] Failed to get response from content script:', err.message);
    const responses = await getStoredResponses();
    return { content: responses[aiType], stale: true, reason: err.message };
  }
}

async function sendMessageToAI(aiType, message) {
  try {
    // Find the tab for this AI
    const tab = await findAITab(aiType);

    if (!tab) {
      return { success: false, error: `No ${aiType} tab found` };
    }

    // 发送前一刻的状态自愈(CDP 实测): 元宝这类站点的临时态是 SPA 运行时
    // 状态 —— 硬导航到根路径后 isTemporary 为 false，但页面跑一段时间会
    // 自己把 URL 翻回 ?chatMode=temp(与 localStorage 标记无关)。因此重置
    // 必须紧贴发送，而不是群发开始前。干净站点该调用零代价返回。
    await resetEphemeralState(tab.id, aiType);

    console.log('[AI Panel] Sending message to', aiType, 'tab:', tab.url);

    const response = await sendMessageToContentScript(tab, aiType, {
      type: 'INJECT_MESSAGE',
      message
    });

    // Pin affinity only on a successful send; failures leave the previous
    // choice (or none) so the next turn re-scores tabs normally.
    if (response?.success && tab.id !== undefined) {
      await saveAffinity(aiType, tab.id);
    }

    // Notify side panel
    notifySidePanel('SEND_RESULT', {
      aiType,
      success: response?.success,
      error: response?.error
    });

    return response;
  } catch (err) {
    notifySidePanel('SEND_RESULT', {
      aiType,
      success: false,
      error: err.message
    });
    return { success: false, error: err.message };
  }
}

async function resetEphemeralState(tabId, aiType) {
  // 适配器可选钩子: 站点状态里存在「粘性临时对话」时清理并重建页面。
  // 必须走 sendMessageToContentScript —— 它会在 cs 因扩展重载而失活时
  // 先重注入(直接在 chrome.tabs.sendMessage 上会静默失败, 重置变成假成功)。
  let result = null;
  try {
    const tab = await chrome.tabs.get(tabId);
    result = await sendMessageToContentScript(tab, aiType, { type: 'RESET_TO_NEW_CHAT' });
  } catch (err) {
    return; // 无此能力或注入失败: 交由各站 loginCheck 兜底
  }
  if (!result?.reset) return;
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    await sleep(1000);
    try {
      const ready = await sendTabMessage(tabId, { type: 'CHECK_INPUT' });
      if (ready?.ready) return;
    } catch (err) { /* 重导航中: 重试 */ }
  }
}

// 重置专用查找: 与 findAITab 同一套评分，但不排除临时/隐身对话面 —— 发送前
// 自愈需要能拿到脏 tab(URL 带 ?chatMode=temp 会被 isEphemeralChatUrl 挡在
// findAITab 外，而那正是要修的对象)。
async function findAITabForReset(aiType) {
  const patterns = AI_URL_PATTERNS[aiType];
  if (!patterns) return null;
  const tabs = await getAllTabs();
  const scored = [];
  for (const tab of tabs) {
    if (!tab.url) continue;
    let url;
    try { url = new URL(tab.url); } catch (e) { continue; }
    const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!patterns.some(p => hostnameMatches(hostname, p))) continue;
    let score = 0;
    if (tab.active) score += 30;
    if (!tab.discarded) score += 10;
    if (tab.frozen) score -= 20;
    if (tab.id === lastUsedTabIdByAI[aiType]) score += LAST_USED_TAB_BONUS;
    scored.push({ tab, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.tab || null;
}

// Edge's sleeping-tabs feature freezes background tabs. A frozen tab's content
// script can neither receive extension messages nor be injected — those calls
// hang instead of erroring (Chrome only freezes under memory pressure, so this
// stayed invisible before the Edge port). Waking uses the debugger's page
// lifecycle API, which does not switch tabs; if another debugger (e.g. an open
// DevTools) already owns the tab, fall back to a brief activation.
async function ensureTabAwake(tab) {
  if (!tab || tab.frozen !== true) return;
  const tabId = tab.id;

  let attached = false;
  try {
    await withTimeout(chrome.debugger.attach({ tabId }, '1.3'), 4000, 'debugger attach');
    attached = true;
    await withTimeout(
      chrome.debugger.sendCommand({ tabId }, 'Page.setWebLifecycleState', { state: 'active' }),
      4000, 'Page.setWebLifecycleState'
    );
  } catch (err) {
    console.log('[AI Panel] debugger wake failed for tab', tabId, err.message);
  } finally {
    if (attached) {
      try { await chrome.debugger.detach({ tabId }); } catch (e) { /* already detached */ }
    }
  }

  if (await isTabFrozen(tabId)) await activateTabToWake(tab);
}

async function isTabFrozen(tabId) {
  try {
    const fresh = await chrome.tabs.get(tabId);
    return fresh?.frozen === true;
  } catch (err) {
    return false; // tab gone — let the caller's message fail normally
  }
}

async function activateTabToWake(tab) {
  let previousActiveId = null;
  try {
    const [active] = await chrome.tabs.query({ windowId: tab.windowId, active: true });
    if (active && active.id !== tab.id) previousActiveId = active.id;
  } catch (err) { /* window gone */ }

  try {
    await chrome.tabs.update(tab.id, { active: true });
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && await isTabFrozen(tab.id)) {
      await sleep(150);
    }
  } catch (err) {
    return;
  } finally {
    if (previousActiveId !== null) {
      try { await chrome.tabs.update(previousActiveId, { active: true }); } catch (e) { /* closed */ }
    }
  }
}

// A frozen tab never answers, so bound every content-script round trip: without
// this, one sleeping tab hangs the whole aggregation (Promise.all) forever.
const CONTENT_MESSAGE_TIMEOUT_MS = 10000;

function sendTabMessage(tabId, payload) {
  return withTimeout(
    chrome.tabs.sendMessage(tabId, payload),
    CONTENT_MESSAGE_TIMEOUT_MS,
    'tabs.sendMessage'
  );
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

function isTimeoutError(err) {
  return /timed out|timeout/i.test(err?.message || '');
}

async function sendMessageToContentScript(tab, aiType, payload) {
  await ensureTabAwake(tab);
  try {
    return await sendTabMessage(tab.id, payload);
  } catch (err) {
    const timedOut = isTimeoutError(err);
    if (!timedOut && !shouldRetryContentScriptError(err)) throw err;

    // The freeze flag we scored may be stale (tab fell asleep milliseconds
    // ago): wake again and retry the same message before paying for injection.
    if (timedOut) {
      await ensureTabAwake({ ...tab, frozen: true });
      try {
        return await sendTabMessage(tab.id, payload);
      } catch (retryErr) {
        if (!isTimeoutError(retryErr) && !shouldRetryContentScriptError(retryErr)) throw retryErr;
      }
    }

    console.log('[AI Panel] Content script missing/stale for', aiType, 'injecting into tab:', tab.url);
    await injectContentScripts(tab.id, aiType);

    // Scripts boot synchronously (dom-utils → base → site), but a freshly
    // injected or still-navigating page may take a moment to register its
    // listener, so retry a couple of times with a small backoff.
    for (let attempt = 1; attempt <= 2; attempt++) {
      await sleep(300 * attempt);
      try {
        return await sendTabMessage(tab.id, payload);
      } catch (retryErr) {
        if (!isTimeoutError(retryErr) && !shouldRetryContentScriptError(retryErr)) throw retryErr;
      }
    }
    throw new Error(`Content script for ${aiType} did not respond after injection`);
  }
}

function shouldRetryContentScriptError(err) {
  const message = err?.message || '';
  return message.includes('Receiving end does not exist') ||
         message.includes('Extension context invalidated') ||
         message.includes('Could not establish connection') ||
         // The content script's async listener (return true) lost its response
         // port before sendResponse — its context was destroyed mid-flight
         // (e.g. the page navigated). Re-injecting and retrying is the best
         // way to self-heal; the trade-off is a possible duplicate message.
         message.includes('message channel closed before a response was received') ||
         message.includes('message port closed before a response was received');
}

async function injectContentScripts(tabId, aiType) {
  const files = CONTENT_SCRIPT_FILES[aiType];
  if (!files) return;

  await chrome.scripting.executeScript({
    target: { tabId },
    files
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function sendFilesToAI(aiType, files) {
  console.log('[AI Panel] Background: sendFilesToAI called for', aiType, 'files:', files?.length);
  try {
    const tab = await findAITab(aiType);

    if (!tab) {
      console.log('[AI Panel] Background: No tab found for', aiType);
      return { success: false, error: `No ${aiType} tab found` };
    }

    console.log('[AI Panel] Background: Sending INJECT_FILES to tab', tab.id, tab.url);
    const response = await sendMessageToContentScript(tab, aiType, {
      type: 'INJECT_FILES',
      files
    });

    console.log('[AI Panel] Background: Response from content script:', response);
    return response;
  } catch (err) {
    console.log('[AI Panel] Background: sendFilesToAI error:', err.message);
    return { success: false, error: err.message };
  }
}

// Remember which tab last accepted a message per AI. Debates run many turns
// over minutes, and findAITab's scoring includes an active-tab bonus — without
// affinity, the user merely switching window focus could silently redirect the
// rest of a debate to a different chat tab of the same model (fresh session,
// no context). The remembered tab gets a bonus above any natural score.
// Mirrored into chrome.storage.session: the SW is terminated after ~30s idle
// and an in-memory-only map used to reset on every wake-up, dropping the pin
// exactly when multi-turn debates need it. session storage is memory-backed
// and survives SW restarts.
const lastUsedTabIdByAI = {};
const LAST_USED_TAB_BONUS = 200;

async function loadAffinity() {
  try {
    const got = await chrome.storage.session.get('lastUsedTabIdByAI');
    Object.assign(lastUsedTabIdByAI, got.lastUsedTabIdByAI || {});
  } catch (e) { /* storage unavailable: stay in-memory only */ }
}
loadAffinity();

async function saveAffinity(aiType, tabId) {
  lastUsedTabIdByAI[aiType] = tabId;
  try {
    await chrome.storage.session.set({ lastUsedTabIdByAI });
  } catch (e) { /* storage unavailable: in-memory map still works until SW sleeps */ }
}

// Short-TTL shared snapshot of chrome.tabs.query({}). The side panel opens
// with 13 parallel CHECK_CONNECTION probes and the split view polls every
// 800ms; every findAITab/findAITabForReset call used to re-enumerate ALL
// browser tabs (O(13×N) tab objects per panel open, ~5 queries/sec while the
// split view is up). Within the TTL all lookups share one snapshot; per-AI
// scoring still runs fresh on each call. Tab add/update/close events
// invalidate immediately, so the TTL only bounds staleness for changes that
// fire no event (there are none in practice).
const TABS_SNAPSHOT_TTL_MS = 250;
let tabsSnapshot = null;
let tabsSnapshotAt = 0;

function invalidateTabsSnapshot() {
  tabsSnapshot = null;
  tabsSnapshotAt = 0;
}

async function getAllTabs() {
  const now = Date.now();
  if (tabsSnapshot && now - tabsSnapshotAt < TABS_SNAPSHOT_TTL_MS) {
    return tabsSnapshot;
  }
  tabsSnapshot = await chrome.tabs.query({});
  tabsSnapshotAt = now;
  return tabsSnapshot;
}

async function findAITab(aiType) {
  const patterns = AI_URL_PATTERNS[aiType];
  if (!patterns) return null;

  const tabs = await getAllTabs();
  const scoredTabs = [];

  for (const tab of tabs) {
    let score = scoreAITab(aiType, tab);
    if (score > -Infinity) {
      if (tab.id === lastUsedTabIdByAI[aiType]) score += LAST_USED_TAB_BONUS;
      scoredTabs.push({ tab, score });
    }
  }

  scoredTabs.sort((a, b) => b.score - a.score);
  return scoredTabs[0]?.tab || null;
}

// Hostname matching + URL→aiType resolution come from shared/constants.js.

// Chat-path bonuses for the ten adapters whose rule is the same shape:
// "pathname contains any of these prefixes → +100, otherwise +30".
// claude and mimo have bespoke rules below (exact paths / hash routing).
const AI_CHAT_PREFIXES = {
  chatgpt: ['/c/'],
  gemini: ['/app/'],
  deepseek: ['/chat/', '/a/chat/'],
  glm: ['/chat/', '/main/'],
  kimi: ['/chat/', '/conversation/'],
  grok: ['/conversation/', '/chat/'],
  qianwen: ['/chat/', '/conversation/'],
  minimax: ['/chat/', '/agent/'],
  doubao: ['/chat/', '/conversation/'],
  hunyuan: ['/chat/', '/conversation/']
};

function scoreAITab(aiType, tab) {
  if (!tab.url) return -Infinity;

  // incognito/temp 等临时对话面强烈降权但**不排除**: 有干净 tab 时优先干净的;
  // 只有脏 tab 时仍能被选中 —— 否则发送前的状态自愈(见 sendMessageToAI
  // 里的 resetEphemeralState)永远拿不到需要修的那个 tab。选后仍脏则由
  // 自愈/各站 loginCheck 决定报错还是修复。
  const ephemeralPenalty = isEphemeralChatUrl(tab.url) ? -1000 : 0;

  let url;
  try {
    url = new URL(tab.url);
  } catch (err) {
    return -Infinity;
  }

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  const patterns = AI_URL_PATTERNS[aiType];
  if (!patterns?.some(p => hostnameMatches(hostname, p))) return -Infinity;

  let score = 0;
  if (tab.active) score += 30;
  if (!tab.discarded) score += 10;
  // Edge sleeping tabs: prefer an awake tab of the same AI when both exist, so
  // a wake-up is only paid when no live alternative is available.
  if (tab.frozen) score -= 20;
  // Recency bonus: full +20 for a tab accessed moments ago, decaying to +0
  // over a 5-minute window. Previously this divided two epoch timestamps
  // (lastAccessed / Date.now()), which is always ≈ 1.0 and gave every tab +20.
  if (typeof tab.lastAccessed === 'number') {
    const recencyMs = Math.max(0, Date.now() - tab.lastAccessed);
    const recencyWindowMs = 5 * 60 * 1000;
    const recency = Math.max(0, 1 - recencyMs / recencyWindowMs);
    score += 20 * recency;
  }

  const prefixes = AI_CHAT_PREFIXES[aiType];
  if (prefixes) {
    score += prefixes.some(p => url.pathname.includes(p)) ? 100 : 30;
    return score + ephemeralPenalty;
  }

  if (aiType === 'claude') {
    if (url.hostname !== 'claude.ai') return -Infinity;

    // Claude Design and static/documentation surfaces also live under
    // claude.ai but do not expose the normal chat composer.
    if (url.pathname.startsWith('/design/')) return -Infinity;
    if (url.pathname.startsWith('/settings')) return -Infinity;

    if (url.pathname.startsWith('/chat/')) score += 120;
    else if (url.pathname === '/new' || url.pathname === '/') score += 100;
    else score += 20;
  }

  if (aiType === 'mimo') {
    // MiMo uses hash-based routing (#/c for chat)
    if (url.hash.includes('/c') || url.pathname.includes('/chat/')) score += 100;
    else score += 30;
  }

  return score + ephemeralPenalty;
}

async function notifySidePanel(type, data) {
  try {
    await chrome.runtime.sendMessage({ type, ...data });
  } catch (err) {
    // Side panel might not be open, ignore
  }
}

// Track tab updates
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  // Completed navigations and discard-state flips change findAITab scoring or
  // make a previously-missing AI reachable — drop the shared snapshot right
  // away. Other changeInfo fields (title, favicon...) don't affect scoring,
  // and invalidating on them would let high-frequency noise defeat the TTL.
  if (changeInfo.status === 'complete' || changeInfo.url || changeInfo.discarded !== undefined) {
    invalidateTabsSnapshot();
  }
  if (changeInfo.status === 'complete' && tab.url) {
    const aiType = getAITypeFromUrl(tab.url);
    if (aiType) {
      notifySidePanel('TAB_STATUS_UPDATE', { aiType, connected: true });
    }
  }
});

chrome.tabs.onRemoved.addListener(() => {
  invalidateTabsSnapshot();
});

// No dot-status closure tracking needed beyond the snapshot invalidation
// above: findAITab() re-scores live tabs (within a 250ms staleness bound),
// and the side panel re-checks its status dots on load and on
// TAB_STATUS_UPDATE.
