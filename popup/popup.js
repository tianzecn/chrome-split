const MESSAGE = {
  ACTIVATE_SOURCE: "SPLITMATE_ACTIVATE_SOURCE",
  DEACTIVATE_SPLIT: "SPLITMATE_DEACTIVATE_SPLIT",
  GET_STATUS: "SPLITMATE_GET_STATUS"
};

const stateText = document.getElementById("stateText");
const currentTitle = document.getElementById("currentTitle");
const sourceTitle = document.getElementById("sourceTitle");
const targetTitle = document.getElementById("targetTitle");
const notice = document.getElementById("notice");
const enableButton = document.getElementById("enableButton");
const disableButton = document.getElementById("disableButton");

let activeTabId = null;

document.addEventListener("DOMContentLoaded", refresh);
enableButton.addEventListener("click", activateCurrentTab);
disableButton.addEventListener("click", deactivateCurrentSplit);

async function refresh() {
  setBusy(true);

  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true
    });
    activeTabId = tab?.id || null;

    const response = await chrome.runtime.sendMessage({
      type: MESSAGE.GET_STATUS,
      tabId: activeTabId
    });

    renderStatus(response?.status);
  } catch (error) {
    renderError(error.message || String(error));
  } finally {
    setBusy(false);
  }
}

async function activateCurrentTab() {
  if (!activeTabId) {
    return;
  }

  setBusy(true);
  try {
    const response = await chrome.runtime.sendMessage({
      type: MESSAGE.ACTIVATE_SOURCE,
      tabId: activeTabId
    });

    if (!response?.ok) {
      renderError(response?.error || "启用失败。");
      return;
    }

    renderStatus(response.status);
  } catch (error) {
    renderError(error.message || String(error));
  } finally {
    setBusy(false);
  }
}

async function deactivateCurrentSplit() {
  if (!activeTabId) {
    return;
  }

  setBusy(true);
  try {
    const response = await chrome.runtime.sendMessage({
      type: MESSAGE.DEACTIVATE_SPLIT,
      tabId: activeTabId
    });

    if (!response?.ok) {
      renderError(response?.error || "停用失败。");
      return;
    }

    renderStatus(response.status);
  } catch (error) {
    renderError(error.message || String(error));
  } finally {
    setBusy(false);
  }
}

function renderStatus(status) {
  if (!status) {
    renderError("未读取到状态。");
    return;
  }

  const details = status.details || {};
  stateText.textContent = status.stateText || "-";
  currentTitle.textContent = details.currentTitle || "-";
  sourceTitle.textContent = details.sourceTitle || "-";
  targetTitle.textContent =
    details.targetTitle || details.candidateTargetTitle || "-";

  const message =
    details.lastError ||
    details.notice?.message ||
    details.lastNotice ||
    "";
  notice.textContent = message;
  notice.hidden = !message;

  enableButton.disabled = !status.canActivate;
  disableButton.disabled = status.role !== "source" && status.role !== "target";

  if (status.role === "source" && details.enabled === false) {
    enableButton.textContent = "恢复源页";
  } else {
    enableButton.textContent =
      status.role === "source" ? "重新设为源页" : "设为源页";
  }
}

function renderError(message) {
  stateText.textContent = "SplitMate 暂不可用。";
  currentTitle.textContent = "-";
  sourceTitle.textContent = "-";
  targetTitle.textContent = "-";
  notice.textContent = message;
  notice.hidden = false;
  enableButton.disabled = true;
  disableButton.disabled = true;
}

function setBusy(busy) {
  enableButton.disabled = busy || enableButton.disabled;
  disableButton.disabled = busy || disableButton.disabled;
}
