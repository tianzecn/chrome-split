const STORAGE_KEY = "splitMateState";
const SPLIT_VIEW_NONE =
  typeof chrome.tabs.SPLIT_VIEW_ID_NONE === "number"
    ? chrome.tabs.SPLIT_VIEW_ID_NONE
    : -1;

const MESSAGE = {
  ACTIVATE_SOURCE: "SPLITMATE_ACTIVATE_SOURCE",
  CONTENT_READY: "SPLITMATE_CONTENT_READY",
  DEACTIVATE_SPLIT: "SPLITMATE_DEACTIVATE_SPLIT",
  GET_STATUS: "SPLITMATE_GET_STATUS",
  OPEN_LINK: "SPLITMATE_OPEN_LINK",
  SET_SOURCE_ACTIVE: "SPLITMATE_SET_SOURCE_ACTIVE",
  TOGGLE_SOURCE: "SPLITMATE_TOGGLE_SOURCE"
};

chrome.runtime.onInstalled.addListener(() => {
  refreshBadges().catch(console.warn);
});

chrome.runtime.onStartup.addListener(() => {
  refreshBadges().catch(console.warn);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((error) => {
      console.warn("SplitMate message failed:", error);
      sendResponse({
        ok: false,
        action: "allow",
        error: error.message || String(error)
      });
    });

  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  removePairsForTab(tabId, "分屏目标已关闭，SplitMate 已停用。").catch(
    console.warn
  );
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (
    Object.prototype.hasOwnProperty.call(changeInfo, "splitViewId") ||
    Object.prototype.hasOwnProperty.call(changeInfo, "url")
  ) {
    validatePairsForTab(tabId).catch(console.warn);
  }

  if (Object.prototype.hasOwnProperty.call(changeInfo, "title")) {
    refreshStoredTitles(tabId).catch(console.warn);
  }
});

async function handleMessage(message, sender) {
  switch (message?.type) {
    case MESSAGE.ACTIVATE_SOURCE:
      return activateSource(message.tabId);
    case MESSAGE.CONTENT_READY:
      return getContentState(sender.tab?.id);
    case MESSAGE.DEACTIVATE_SPLIT:
      return deactivateSplit(message.tabId);
    case MESSAGE.GET_STATUS:
      return getPopupStatus(message.tabId);
    case MESSAGE.OPEN_LINK:
      return openLinkInTarget(message, sender);
    case MESSAGE.TOGGLE_SOURCE:
      return toggleSource(sender.tab?.id);
    default:
      return { ok: false, error: "未知消息。" };
  }
}

async function activateSource(tabId) {
  const sourceTab = await getRequiredTab(tabId);
  assertSupportedTab(sourceTab);

  const splitViewId = getSplitViewId(sourceTab);
  if (!isRealSplitViewId(splitViewId)) {
    return {
      ok: false,
      error: "当前页不在 Chrome Split view 中。"
    };
  }

  const splitTabs = await querySplitTabs(sourceTab.windowId, splitViewId);
  const targetTab = splitTabs.find((tab) => tab.id !== sourceTab.id);

  if (!targetTab) {
    return {
      ok: false,
      error: "未找到同一分屏中的目标页。"
    };
  }

  const state = await readState();
  const key = getPairKey(sourceTab.windowId, splitViewId);
  const pair = {
    key,
    windowId: sourceTab.windowId,
    splitViewId,
    sourceTabId: sourceTab.id,
    targetTabId: targetTab.id,
    sourceTitle: normalizeTitle(sourceTab),
    targetTitle: normalizeTitle(targetTab),
    enabled: true,
    enabledAt: Date.now(),
    lastError: "",
    lastNotice: "已启用：左侧链接将打开到右侧分屏。"
  };

  state.pairs[key] = pair;
  setNotice(state, sourceTab.id, pair.lastNotice, "info");
  await writeState(state);
  await refreshBadges();
  await notifySourceTab(pair, pair.lastNotice);

  return {
    ok: true,
    status: await buildStatusForTab(sourceTab.id, state)
  };
}

async function deactivateSplit(tabId) {
  const tab = await getRequiredTab(tabId);
  const splitViewId = getSplitViewId(tab);
  const state = await readState();
  const key = isRealSplitViewId(splitViewId)
    ? getPairKey(tab.windowId, splitViewId)
    : findPairKeyByTab(state, tab.id);

  if (!key || !state.pairs[key]) {
    return {
      ok: false,
      error: "当前分屏没有启用 SplitMate。"
    };
  }

  const pair = state.pairs[key];
  delete state.pairs[key];
  setNotice(state, pair.sourceTabId, "SplitMate 已停用。", "info");
  await writeState(state);
  await refreshBadges();
  await notifySourceTab(pair, "SplitMate 已停用。", false);

  return {
    ok: true,
    status: await buildStatusForTab(tab.id, state)
  };
}

async function getPopupStatus(tabId) {
  const state = await readState();

  if (!tabId) {
    return {
      ok: true,
      status: {
        canActivate: false,
        role: "none",
        stateText: "未找到当前标签页。",
        details: {}
      }
    };
  }

  return {
    ok: true,
    status: await buildStatusForTab(tabId, state)
  };
}

async function getContentState(tabId) {
  if (!tabId) {
    return { ok: true, active: false };
  }

  const state = await readState();
  const pair = findPairBySourceTab(state, tabId);

  if (!pair) {
    return { ok: true, assigned: false, active: false };
  }

  const validation = await validatePair(pair, state);
  if (!validation.valid) {
    await writeState(state);
    await refreshBadges();
    return {
      ok: true,
      assigned: false,
      active: false,
      notice: validation.reason
    };
  }

  return {
    ok: true,
    assigned: true,
    active: pair.enabled !== false,
    targetTitle: validation.targetTab.title || pair.targetTitle || "目标页"
  };
}

async function toggleSource(sourceTabId) {
  if (!sourceTabId) {
    return {
      ok: false,
      assigned: false,
      active: false,
      error: "未找到源页。"
    };
  }

  const state = await readState();
  const pair = findPairBySourceTab(state, sourceTabId);
  if (!pair) {
    return {
      ok: false,
      assigned: false,
      active: false,
      error: "当前页不是 SplitMate 源页。"
    };
  }

  const validation = await validatePair(pair, state);
  if (!validation.valid) {
    setNotice(state, sourceTabId, validation.reason, "error");
    await writeState(state);
    await refreshBadges();
    await notifySourceTab(pair, validation.reason, false);
    return {
      ok: false,
      assigned: false,
      active: false,
      error: validation.reason
    };
  }

  pair.enabled = pair.enabled === false;
  pair.lastError = "";
  pair.lastNotice = pair.enabled ? "SplitMate 已开启。" : "SplitMate 已暂停。";
  setNotice(state, sourceTabId, pair.lastNotice, "info");
  await writeState(state);
  await refreshBadges();
  await notifySourceTab(pair, pair.lastNotice);

  return {
    ok: true,
    assigned: true,
    active: pair.enabled,
    notice: pair.lastNotice,
    targetTitle: validation.targetTab.title || pair.targetTitle || "目标页"
  };
}

async function openLinkInTarget(message, sender) {
  const sourceTabId = sender.tab?.id;
  if (!sourceTabId || !message?.url) {
    return {
      ok: false,
      action: "allow",
      error: "缺少源页或链接。"
    };
  }

  const state = await readState();
  const pair = findPairBySourceTab(state, sourceTabId);
  if (!pair) {
    return {
      ok: true,
      action: "allow",
      notice: "SplitMate 未在当前页启用。"
    };
  }

  if (pair.enabled === false) {
    return {
      ok: true,
      action: "allow",
      notice: "SplitMate 已暂停。"
    };
  }

  const validation = await validatePair(pair, state);
  if (!validation.valid) {
    setNotice(state, sourceTabId, validation.reason, "error");
    await writeState(state);
    await refreshBadges();
    await notifySourceTab(pair, validation.reason, false);
    return {
      ok: true,
      action: "allow",
      notice: validation.reason
    };
  }

  try {
    await chrome.tabs.update(pair.targetTabId, { url: message.url });
    pair.lastError = "";
    pair.lastNotice = "已在目标分屏打开链接。";
    pair.targetTitle = validation.targetTab.title || pair.targetTitle;
    setNotice(state, sourceTabId, pair.lastNotice, "info");
    await writeState(state);

    return {
      ok: true,
      action: "handled",
      notice: pair.lastNotice
    };
  } catch (error) {
    const reason = `目标分屏无法打开该链接：${error.message || error}`;
    pair.lastError = reason;
    setNotice(state, sourceTabId, reason, "error");
    await writeState(state);

    return {
      ok: false,
      action: "allow",
      error: reason
    };
  }
}

async function buildStatusForTab(tabId, state = null) {
  const currentState = state || (await readState());
  const tab = await safeGetTab(tabId);

  if (!tab) {
    return {
      canActivate: false,
      role: "none",
      stateText: "当前标签页不可用。",
      details: {}
    };
  }

  const notice = currentState.notices[String(tabId)] || null;
  const supported = isSupportedUrl(tab.url || "");
  const splitViewId = getSplitViewId(tab);
  const inSplit = isRealSplitViewId(splitViewId);
  const key = inSplit ? getPairKey(tab.windowId, splitViewId) : null;
  const pair = key ? currentState.pairs[key] : findPairByTab(currentState, tab.id);
  const splitTabs = inSplit ? await querySplitTabs(tab.windowId, splitViewId) : [];
  const targetCandidate = splitTabs.find((splitTab) => splitTab.id !== tab.id);

  if (!supported) {
    return {
      canActivate: false,
      role: "unsupported",
      stateText: "当前页面不支持注入内容脚本。",
      details: {
        currentTitle: normalizeTitle(tab),
        currentTabId: tab.id,
        splitViewId: inSplit ? splitViewId : null,
        notice
      }
    };
  }

  if (!inSplit) {
    return {
      canActivate: false,
      role: "none",
      stateText: "当前页不在 Chrome Split view 中。",
      details: {
        currentTitle: normalizeTitle(tab),
        currentTabId: tab.id,
        notice
      }
    };
  }

  if (!targetCandidate) {
    return {
      canActivate: false,
      role: "none",
      stateText: "当前分屏没有可用目标页。",
      details: {
        currentTitle: normalizeTitle(tab),
        currentTabId: tab.id,
        splitViewId,
        notice
      }
    };
  }

  if (!pair) {
    return {
      canActivate: true,
      role: "none",
      stateText: "当前分屏尚未启用。",
      details: {
        currentTitle: normalizeTitle(tab),
        currentTabId: tab.id,
        splitViewId,
        candidateTargetTitle: normalizeTitle(targetCandidate),
        notice
      }
    };
  }

  const sourceTab = await safeGetTab(pair.sourceTabId);
  const targetTab = await safeGetTab(pair.targetTabId);
  const role =
    tab.id === pair.sourceTabId
      ? "source"
      : tab.id === pair.targetTabId
        ? "target"
        : "none";

  return {
    canActivate: true,
    role,
    stateText:
      role === "source"
        ? pair.enabled === false
          ? "当前源页已暂停。"
          : "当前页是源页。"
        : role === "target"
          ? "当前页是目标页。"
          : "当前分屏已启用。",
    details: {
      currentTitle: normalizeTitle(tab),
      currentTabId: tab.id,
      splitViewId,
      sourceTitle: sourceTab ? normalizeTitle(sourceTab) : pair.sourceTitle,
      targetTitle: targetTab ? normalizeTitle(targetTab) : pair.targetTitle,
      sourceTabId: pair.sourceTabId,
      targetTabId: pair.targetTabId,
      enabled: pair.enabled !== false,
      lastError: pair.lastError,
      lastNotice: pair.lastNotice,
      notice
    }
  };
}

async function validatePairsForTab(tabId) {
  const state = await readState();
  let changed = false;

  for (const pair of Object.values(state.pairs)) {
    if (pair.sourceTabId !== tabId && pair.targetTabId !== tabId) {
      continue;
    }

    const validation = await validatePair(pair, state);
    if (!validation.valid) {
      setNotice(state, pair.sourceTabId, validation.reason, "error");
      changed = true;
      await notifySourceTab(pair, validation.reason, false);
    }
  }

  if (changed) {
    await writeState(state);
    await refreshBadges();
  }
}

async function validatePair(pair, state) {
  const sourceTab = await safeGetTab(pair.sourceTabId);
  if (!sourceTab) {
    delete state.pairs[pair.key];
    return { valid: false, reason: "源页已关闭，SplitMate 已停用。" };
  }

  const targetTab = await safeGetTab(pair.targetTabId);
  if (!targetTab) {
    delete state.pairs[pair.key];
    return { valid: false, reason: "目标页已关闭，SplitMate 已停用。" };
  }

  const sameWindow = sourceTab.windowId === targetTab.windowId;
  const sameSplit =
    getSplitViewId(sourceTab) === pair.splitViewId &&
    getSplitViewId(targetTab) === pair.splitViewId &&
    isRealSplitViewId(pair.splitViewId);

  if (!sameWindow || !sameSplit) {
    delete state.pairs[pair.key];
    return {
      valid: false,
      reason: "源页和目标页已不在同一分屏，SplitMate 已停用。"
    };
  }

  pair.sourceTitle = normalizeTitle(sourceTab);
  pair.targetTitle = normalizeTitle(targetTab);
  return { valid: true, sourceTab, targetTab };
}

async function removePairsForTab(tabId, reason) {
  const state = await readState();
  let changed = false;

  for (const pair of Object.values(state.pairs)) {
    if (pair.sourceTabId === tabId || pair.targetTabId === tabId) {
      delete state.pairs[pair.key];
      if (pair.sourceTabId !== tabId) {
        setNotice(state, pair.sourceTabId, reason, "error");
        await notifySourceTab(pair, reason, false);
      }
      changed = true;
    }
  }

  if (changed) {
    await writeState(state);
    await refreshBadges();
  }
}

async function refreshStoredTitles(tabId) {
  const state = await readState();
  let changed = false;

  for (const pair of Object.values(state.pairs)) {
    if (pair.sourceTabId !== tabId && pair.targetTabId !== tabId) {
      continue;
    }

    const tab = await safeGetTab(tabId);
    if (!tab) {
      continue;
    }

    if (pair.sourceTabId === tabId) {
      pair.sourceTitle = normalizeTitle(tab);
    }
    if (pair.targetTabId === tabId) {
      pair.targetTitle = normalizeTitle(tab);
    }
    changed = true;
  }

  if (changed) {
    await writeState(state);
  }
}

async function notifySourceTab(pair, notice = "", assigned = true) {
  try {
    await chrome.tabs.sendMessage(pair.sourceTabId, {
      type: MESSAGE.SET_SOURCE_ACTIVE,
      assigned,
      active: assigned && pair.enabled !== false,
      notice,
      targetTitle: pair.targetTitle || "目标页"
    });
  } catch (_error) {
    // Content scripts are unavailable on restricted pages and during reloads.
  }
}

async function refreshBadges() {
  const state = await readState();
  const sourcePairs = new Map(
    Object.values(state.pairs).map((pair) => [pair.sourceTabId, pair])
  );

  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map(async (tab) => {
      const pair = sourcePairs.get(tab.id);
      await chrome.action.setBadgeText({
        tabId: tab.id,
        text: pair ? (pair.enabled === false ? "OFF" : "ON") : ""
      });
      if (pair) {
        await chrome.action.setBadgeBackgroundColor({
          tabId: tab.id,
          color: pair.enabled === false ? "#B45309" : "#2FA866"
        });
      }
    })
  );
}

async function querySplitTabs(windowId, splitViewId) {
  if (!isRealSplitViewId(splitViewId)) {
    return [];
  }

  return chrome.tabs.query({
    windowId,
    splitViewId
  });
}

async function getRequiredTab(tabId) {
  const tab = await safeGetTab(tabId);
  if (!tab) {
    throw new Error("未找到当前标签页。");
  }
  return tab;
}

async function safeGetTab(tabId) {
  if (!tabId) {
    return null;
  }

  try {
    return await chrome.tabs.get(tabId);
  } catch (_error) {
    return null;
  }
}

function assertSupportedTab(tab) {
  if (!isSupportedUrl(tab.url || "")) {
    throw new Error("当前页面不支持 SplitMate。");
  }
}

function isSupportedUrl(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:" || protocol === "file:";
  } catch (_error) {
    return false;
  }
}

function isRealSplitViewId(splitViewId) {
  return typeof splitViewId === "number" && splitViewId !== SPLIT_VIEW_NONE;
}

function getSplitViewId(tab) {
  return typeof tab?.splitViewId === "number" ? tab.splitViewId : SPLIT_VIEW_NONE;
}

function getPairKey(windowId, splitViewId) {
  return `${windowId}:${splitViewId}`;
}

function findPairBySourceTab(state, tabId) {
  return Object.values(state.pairs).find((pair) => pair.sourceTabId === tabId);
}

function findPairByTab(state, tabId) {
  return Object.values(state.pairs).find(
    (pair) => pair.sourceTabId === tabId || pair.targetTabId === tabId
  );
}

function findPairKeyByTab(state, tabId) {
  const pair = findPairByTab(state, tabId);
  return pair?.key || "";
}

function setNotice(state, tabId, message, level) {
  if (!tabId || !message) {
    return;
  }

  state.notices[String(tabId)] = {
    message,
    level,
    at: Date.now()
  };
}

function normalizeTitle(tab) {
  return tab?.title || tab?.url || `Tab ${tab?.id || ""}`.trim();
}

async function readState() {
  const stored = await chrome.storage.session.get(STORAGE_KEY);
  const state = stored[STORAGE_KEY] || {};

  return {
    pairs: state.pairs || {},
    notices: state.notices || {}
  };
}

async function writeState(state) {
  await chrome.storage.session.set({
    [STORAGE_KEY]: {
      pairs: state.pairs || {},
      notices: state.notices || {}
    }
  });
}
