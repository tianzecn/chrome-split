(function initSplitMateContent() {
  if (window.top !== window) {
    return;
  }

  const MESSAGE = {
    CONTENT_READY: "SPLITMATE_CONTENT_READY",
    OPEN_LINK: "SPLITMATE_OPEN_LINK",
    SET_SOURCE_ACTIVE: "SPLITMATE_SET_SOURCE_ACTIVE",
    TOGGLE_SOURCE: "SPLITMATE_TOGGLE_SOURCE"
  };

  const DOWNLOAD_EXTENSIONS = new Set([
    ".7z",
    ".bz2",
    ".dmg",
    ".deb",
    ".exe",
    ".gz",
    ".iso",
    ".msi",
    ".pkg",
    ".rar",
    ".rpm",
    ".tar",
    ".tgz",
    ".xz",
    ".zip"
  ]);
  const QUIET_NOTICE_MESSAGES = new Set([
    "已在目标分屏打开链接。",
    "SplitMate 已开启。",
    "SplitMate 已暂停。",
    "SplitMate 已停用。",
    "已启用：左侧链接将打开到右侧分屏。"
  ]);

  let sourceActive = false;
  let sourceAssigned = false;
  let targetTitle = "目标页";

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== MESSAGE.SET_SOURCE_ACTIVE) {
      return;
    }

    sourceAssigned = Boolean(message.assigned);
    sourceActive = Boolean(message.active);
    targetTitle = message.targetTitle || targetTitle;
    renderFloatingToggle();

    showNoticeIfNeeded(message.notice, sourceActive ? "info" : "warn");
  });

  chrome.runtime
    .sendMessage({ type: MESSAGE.CONTENT_READY })
    .then((response) => {
      sourceAssigned = Boolean(response?.assigned);
      sourceActive = Boolean(response?.active);
      targetTitle = response?.targetTitle || targetTitle;
      renderFloatingToggle();

      showNoticeIfNeeded(response?.notice, "warn");
    })
    .catch(() => {
      sourceActive = false;
    });

  document.addEventListener("click", handleClick, true);

  function handleClick(event) {
    if (isSplitMateControl(event.target)) {
      return;
    }

    if (!sourceActive || !isPlainPrimaryClick(event)) {
      return;
    }

    const anchor = findAnchor(event.target);
    if (!anchor || shouldLetBrowserHandle(anchor)) {
      return;
    }

    const url = normalizeHref(anchor);
    if (!url) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    chrome.runtime
      .sendMessage({
        type: MESSAGE.OPEN_LINK,
        url
      })
      .then((response) => {
        if (response?.action === "handled") {
          return;
        }

        showNoticeIfNeeded(response?.error || response?.notice, "warn");
        performDefaultNavigation(anchor, url);
      })
      .catch((error) => {
        showToast(`SplitMate 失效，按默认方式打开：${error.message}`, "warn");
        performDefaultNavigation(anchor, url);
      });
  }

  function renderFloatingToggle() {
    const hostId = "splitmate-floating-toggle";
    let host = document.getElementById(hostId);

    if (!sourceAssigned) {
      host?.remove();
      return;
    }

    if (!host) {
      host = document.createElement("button");
      host.id = hostId;
      host.type = "button";
      host.addEventListener(
        "click",
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          toggleSourceFromPage();
        },
        true
      );
      document.documentElement.appendChild(host);
    }

    host.textContent = sourceActive ? "SplitMate ON" : "SplitMate OFF";
    host.title = sourceActive
      ? `点击暂停：链接正打开到 ${targetTitle}`
      : "点击恢复 SplitMate";
    host.setAttribute("aria-pressed", String(sourceActive));
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.right = "18px";
    host.style.bottom = "18px";
    host.style.zIndex = "2147483647";
    host.style.display = "inline-flex";
    host.style.alignItems = "center";
    host.style.justifyContent = "center";
    host.style.minWidth = "116px";
    host.style.height = "34px";
    host.style.padding = "0 12px";
    host.style.border = "1px solid rgba(255, 255, 255, 0.42)";
    host.style.borderRadius = "999px";
    host.style.boxShadow = "0 10px 28px rgba(15, 23, 42, 0.24)";
    host.style.color = "#ffffff";
    host.style.cursor = "pointer";
    host.style.fontFamily =
      "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
    host.style.fontSize = "12px";
    host.style.fontWeight = "700";
    host.style.letterSpacing = "0";
    host.style.lineHeight = "34px";
    host.style.userSelect = "none";
    host.style.background = sourceActive ? "#1f9d63" : "#b45309";
  }

  function toggleSourceFromPage() {
    chrome.runtime
      .sendMessage({ type: MESSAGE.TOGGLE_SOURCE })
      .then((response) => {
        sourceAssigned = Boolean(response?.assigned);
        sourceActive = Boolean(response?.active);
        targetTitle = response?.targetTitle || targetTitle;
        renderFloatingToggle();
        if (!response?.ok || response?.error) {
          showNoticeIfNeeded(response?.error || response?.notice, "warn");
        }
      })
      .catch((error) => {
        showToast(`SplitMate 开关失败：${error.message}`, "warn");
      });
  }

  function isSplitMateControl(target) {
    return (
      target instanceof Element &&
      Boolean(target.closest("#splitmate-floating-toggle"))
    );
  }

  function isPlainPrimaryClick(event) {
    return (
      event.button === 0 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey
    );
  }

  function showNoticeIfNeeded(message, level) {
    if (!message || QUIET_NOTICE_MESSAGES.has(message) || level === "info") {
      return;
    }

    showToast(message, level);
  }

  function findAnchor(target) {
    if (!(target instanceof Element)) {
      return null;
    }

    return target.closest("a[href]");
  }

  function shouldLetBrowserHandle(anchor) {
    if (anchor.hasAttribute("download")) {
      return true;
    }

    const href = anchor.getAttribute("href");
    if (!href || href.trim() === "") {
      return true;
    }

    if (href.trim().startsWith("#")) {
      return true;
    }

    const url = normalizeHref(anchor);
    if (!url) {
      return true;
    }

    if (isSamePageAnchor(url)) {
      return true;
    }

    if (isLikelyDownloadUrl(url)) {
      return true;
    }

    return !isSupportedProtocol(url);
  }

  function normalizeHref(anchor) {
    try {
      return new URL(anchor.getAttribute("href"), location.href).href;
    } catch (_error) {
      return "";
    }
  }

  function isSamePageAnchor(url) {
    const target = new URL(url);
    const current = new URL(location.href);
    return (
      target.origin === current.origin &&
      target.pathname === current.pathname &&
      target.search === current.search &&
      target.hash
    );
  }

  function isLikelyDownloadUrl(url) {
    try {
      const { pathname } = new URL(url);
      const lowerPath = pathname.toLowerCase();
      return [...DOWNLOAD_EXTENSIONS].some((extension) =>
        lowerPath.endsWith(extension)
      );
    } catch (_error) {
      return false;
    }
  }

  function isSupportedProtocol(url) {
    try {
      const protocol = new URL(url).protocol;
      return protocol === "http:" || protocol === "https:" || protocol === "file:";
    } catch (_error) {
      return false;
    }
  }

  function performDefaultNavigation(anchor, url) {
    const target = (anchor.getAttribute("target") || "_self").toLowerCase();

    if (target === "_self") {
      window.location.href = url;
      return;
    }

    if (target === "_top") {
      window.top.location.href = url;
      return;
    }

    if (target === "_parent") {
      window.parent.location.href = url;
      return;
    }

    window.open(url, target, "noopener");
  }

  function showToast(message, level) {
    const hostId = "splitmate-toast-host";
    let host = document.getElementById(hostId);

    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      host.style.all = "initial";
      host.style.position = "fixed";
      host.style.top = "18px";
      host.style.right = "18px";
      host.style.zIndex = "2147483647";
      document.documentElement.appendChild(host);
    }

    const toast = document.createElement("div");
    toast.textContent = message;
    toast.style.fontFamily =
      "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
    toast.style.fontSize = "13px";
    toast.style.lineHeight = "18px";
    toast.style.maxWidth = "300px";
    toast.style.marginTop = "8px";
    toast.style.padding = "10px 12px";
    toast.style.borderRadius = "8px";
    toast.style.boxShadow = "0 10px 28px rgba(15, 23, 42, 0.22)";
    toast.style.color = "#ffffff";
    toast.style.background = level === "info" ? "#1f9d63" : "#b45309";
    toast.style.transition = "opacity 180ms ease, transform 180ms ease";
    toast.style.opacity = "1";
    toast.style.transform = "translateY(0)";

    host.appendChild(toast);

    window.setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(-4px)";
    }, 1500);

    window.setTimeout(() => {
      toast.remove();
      if (!host.childElementCount) {
        host.remove();
      }
    }, 1800);
  }
})();
