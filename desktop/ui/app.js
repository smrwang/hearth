(function () {
  "use strict";

  var REGISTRATION = {
    open: { label: "开放注册", detail: "可自行注册账号，也可直接登录" },
    invite: { label: "邀请注册", detail: "需要服务器提供的邀请码" },
    approval: { label: "申请审核", detail: "提交申请后等待管理员审核" },
    closed: { label: "仅限登录", detail: "不开放自助注册，由管理员建号" },
    unknown: { label: "由服务器决定", detail: "登录与注册方式以服务器页面为准" }
  };

  var els = {
    form: document.getElementById("connect-form"),
    serverInput: document.getElementById("server-url"),
    pasteBtn: document.getElementById("paste-btn"),
    probeBtn: document.getElementById("probe-btn"),
    probeLabel: document.getElementById("probe-label"),
    lastUsed: document.getElementById("last-used"),
    lastUsedText: document.getElementById("last-used-text"),
    deepInput: document.getElementById("deeplink-input"),
    parseBtn: document.getElementById("parse-btn"),
    inviteNote: document.getElementById("invite-note"),
    errorBox: document.getElementById("error-box"),
    errorText: document.getElementById("error-text"),
    preview: document.getElementById("preview-card"),
    avatar: document.getElementById("server-avatar"),
    logo: document.getElementById("server-logo"),
    serverName: document.getElementById("server-name"),
    serverOrigin: document.getElementById("server-origin"),
    registration: document.getElementById("server-registration"),
    description: document.getElementById("server-desc"),
    announcement: document.getElementById("server-announcement"),
    meta: document.getElementById("server-meta"),
    enterBtn: document.getElementById("enter-btn"),
    enterLabel: document.getElementById("enter-label"),
    changeBtn: document.getElementById("change-btn"),
    recents: document.getElementById("recents"),
    recentList: document.getElementById("recent-list"),
    clearRecentsBtn: document.getElementById("clear-recents-btn")
  };

  var state = {
    candidate: null,
    invite: null,
    busy: null,
    savedServerUrl: null
  };

  function invoke(command, args) {
    var tauri = window.__TAURI__;
    if (tauri && tauri.core && typeof tauri.core.invoke === "function") {
      return tauri.core.invoke(command, args || {});
    }
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === "function") {
      return window.__TAURI_INTERNALS__.invoke(command, args || {});
    }
    return Promise.reject(new Error("请通过 Hearth 桌面客户端打开连接页。"));
  }

  function describeError(error) {
    if (typeof error === "string" && error.trim()) return error;
    if (error && typeof error.message === "string" && error.message.trim()) return error.message;
    return "操作没有完成，请稍后重试。";
  }

  function looksLikeDeepLink(text) {
    return /^hearth:\/\//i.test(String(text || "").trim());
  }

  /**
   * Mirrors normalize_server_url in Rust closely enough to catch mistakes
   * before a round-trip. Rust remains authoritative for what is saved/opened.
   */
  function normalizeServerUrl(input) {
    var raw = String(input || "").trim();
    if (!raw) throw new Error("请输入 Hearth 服务器地址。");
    if (raw.indexOf("?") !== -1 || raw.indexOf("#") !== -1) {
      throw new Error("服务器地址里不要带 ? 参数或 # 片段，请单独粘贴连接链接。");
    }
    if (raw.indexOf("://") === -1) {
      raw = raw.indexOf("//") === 0 ? "https:" + raw : "https://" + raw;
    }

    var url;
    try {
      url = new URL(raw);
    } catch (_) {
      throw new Error("地址格式不正确，请填写完整地址，例如 https://chat.example.com。");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("仅支持 http(s) 服务器地址。");
    }
    if (url.username || url.password) {
      throw new Error("服务器地址里不要包含用户名或密码。");
    }
    var host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    var isLocal = host === "localhost" || host === "::1" || host.indexOf("127.") === 0 || host.slice(-10) === ".localhost";
    if (url.protocol === "http:" && !isLocal) {
      throw new Error("公网服务器请使用 https；http 仅用于本机调试地址。");
    }
    if (!url.hostname) throw new Error("服务器地址缺少主机名。");

    var path = url.pathname.replace(/\/+$/, "");
    return url.protocol + "//" + url.host + path;
  }

  function parseDeepLink(input) {
    var raw = String(input || "").trim();
    if (!raw) throw new Error("请粘贴服务器提供的连接链接。");
    var url;
    try {
      url = new URL(raw);
    } catch (_) {
      throw new Error("连接链接格式不正确，应以 hearth://connect 开头。");
    }
    if (url.protocol !== "hearth:" || url.hostname.toLowerCase() !== "connect") {
      throw new Error("连接链接格式不正确，应以 hearth://connect 开头。");
    }
    var server = url.searchParams.get("u");
    if (!server) throw new Error("连接链接里缺少服务器地址（u 参数）。");
    var invite = (url.searchParams.get("i") || "").trim();
    if (invite.length > 200) throw new Error("连接链接里的邀请码过长。");
    return { server: normalizeServerUrl(server), invite: invite || null };
  }

  function setInvite(invite) {
    state.invite = invite || null;
    if (state.invite) {
      els.inviteNote.textContent = "已识别邀请码：" + state.invite + "。进入服务器时会自动带上。";
      els.inviteNote.hidden = false;
    } else {
      els.inviteNote.hidden = true;
      els.inviteNote.textContent = "";
    }
  }

  function clearInvite() {
    state.invite = null;
    els.inviteNote.hidden = true;
    els.inviteNote.textContent = "";
  }

  function showError(message) {
    els.errorText.textContent = message;
    els.errorBox.hidden = false;
  }

  function clearError() {
    els.errorBox.hidden = true;
    els.errorText.textContent = "";
  }

  function resetPreview() {
    state.candidate = null;
    els.preview.hidden = true;
    els.enterBtn.disabled = true;
    els.logo.hidden = true;
    els.logo.removeAttribute("src");
    els.avatar.hidden = false;
  }

  function setBusy(kind) {
    state.busy = kind || null;
    var busy = Boolean(state.busy);
    els.probeBtn.disabled = busy;
    els.parseBtn.disabled = busy;
    els.enterBtn.disabled = busy || !state.candidate;
    els.changeBtn.disabled = busy;
    els.pasteBtn.disabled = busy;
    els.serverInput.disabled = busy;
    els.deepInput.disabled = busy;
    els.probeBtn.classList.toggle("is-busy", state.busy === "probe");
    els.enterBtn.classList.toggle("is-busy", state.busy === "enter");
    els.probeLabel.textContent = state.busy === "probe" ? "正在探测服务器…" : "连接服务器";
    els.enterLabel.textContent = state.busy === "enter" ? "正在打开…" : "进入 Hearth";
  }

  function registrationFor(kind) {
    return REGISTRATION[kind] || REGISTRATION.unknown;
  }

  function hostDescription(base) {
    try {
      var url = new URL(base);
      return url.host + (url.pathname && url.pathname !== "/" ? url.pathname.replace(/\/+$/, "") : "");
    } catch (_) {
      return base;
    }
  }

  function versionLabel(version) {
    if (!version) return "";
    return /^v/i.test(version) ? version : "v" + version;
  }

  function renderPreview(info, base) {
    var reg = registrationFor(info.registration);
    var regKind = REGISTRATION[info.registration] ? info.registration : "unknown";

    els.serverName.textContent = info.name;
    els.serverOrigin.textContent = hostDescription(base);
    els.registration.textContent = reg.label;
    els.registration.dataset.kind = regKind;
    els.avatar.textContent = Array.from(info.name.trim())[0] || "H";
    els.avatar.hidden = false;
    els.logo.hidden = true;
    els.logo.removeAttribute("src");
    if (info.logo) {
      els.logo.onload = function () {
        if (els.logo.naturalWidth > 0) {
          els.logo.hidden = false;
          els.avatar.hidden = true;
        }
      };
      els.logo.onerror = function () {
        els.logo.hidden = true;
        els.avatar.hidden = false;
      };
      els.logo.src = info.logo;
    }

    if (info.description) {
      els.description.textContent = info.description;
      els.description.hidden = false;
    } else {
      els.description.hidden = true;
    }
    if (info.announcement) {
      els.announcement.textContent = "站点公告：" + info.announcement;
      els.announcement.hidden = false;
    } else {
      els.announcement.hidden = true;
    }

    var meta = ["注册方式：" + reg.detail];
    if (info.version) meta.push("服务器版本 " + versionLabel(info.version));
    if (info.inviteRequired && !state.invite) meta.push("该服务器注册需要邀请码");
    if (info.minClientVersion) meta.push("客户端最低版本 " + versionLabel(info.minClientVersion));
    els.meta.textContent = meta.join(" · ");
    els.meta.hidden = false;

    els.preview.hidden = false;
    els.enterBtn.disabled = false;
    if (typeof els.preview.scrollIntoView === "function") {
      var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      els.preview.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
    }
  }

  async function probeServer(raw) {
    if (state.busy) return;
    var base;
    try {
      base = normalizeServerUrl(raw);
    } catch (error) {
      showError(describeError(error));
      return;
    }

    clearError();
    resetPreview();
    els.serverInput.value = base;
    setBusy("probe");
    try {
      var info = await invoke("probe_instance", { server_url: base });
      state.candidate = { base: base, info: info };
      renderPreview(info, base);
    } catch (error) {
      showError(describeError(error));
      els.serverInput.focus();
    } finally {
      setBusy(null);
    }
  }

  async function handleDeepLink(raw) {
    if (state.busy) return;
    var parsed;
    try {
      parsed = parseDeepLink(raw);
    } catch (error) {
      showError(describeError(error));
      return;
    }
    els.serverInput.value = parsed.server;
    els.deepInput.value = String(raw || "").trim();
    setInvite(parsed.invite);
    await probeServer(parsed.server);
  }

  async function enterServer() {
    if (!state.candidate || state.busy) return;
    clearError();
    setBusy("enter");
    try {
      await invoke("set_server_url", {
        server_url: state.candidate.base,
        name: state.candidate.info.name,
        registration: state.candidate.info.registration
      });
      await invoke("open_server", {
        server_url: state.candidate.base,
        invite: state.invite || null
      });
      state.savedServerUrl = state.candidate.base;
    } catch (error) {
      showError(describeError(error));
    } finally {
      setBusy(null);
    }
  }

  function recentLabel(item) {
    if (item.name) return item.name;
    try {
      var parsed = new URL(item.serverUrl);
      return parsed.host;
    } catch (_) {
      return item.serverUrl;
    }
  }

  function recentSubLabel(item) {
    try {
      var parsed = new URL(item.serverUrl);
      var path = parsed.pathname !== "/" ? parsed.pathname.replace(/\/+$/, "") : "";
      return parsed.host + path;
    } catch (_) {
      return "";
    }
  }

  function renderRecents(list) {
    els.recentList.replaceChildren();
    if (!list || !list.length) {
      els.recents.hidden = true;
      return;
    }
    list.forEach(function (item) {
      var label = recentLabel(item);
      var sub = recentSubLabel(item);
      var button = document.createElement("button");
      button.type = "button";
      button.className = "recent-chip";
      button.title = item.serverUrl;
      button.setAttribute("aria-label", "连接 " + label + "（" + item.serverUrl + "）");

      var dot = document.createElement("span");
      dot.className = "chip-dot";
      dot.setAttribute("aria-hidden", "true");
      button.appendChild(dot);

      var name = document.createElement("span");
      name.className = "chip-label";
      name.textContent = label;
      button.appendChild(name);

      if (sub && sub !== label) {
        var host = document.createElement("span");
        host.className = "chip-host";
        host.textContent = sub;
        button.appendChild(host);
      }

      button.addEventListener("click", function () {
        if (state.busy) return;
        clearError();
        resetPreview();
        clearInvite();
        els.serverInput.value = item.serverUrl;
        probeServer(item.serverUrl);
      });
      els.recentList.appendChild(button);
    });
    els.recents.hidden = false;
  }

  function showSavedServer(saved) {
    state.savedServerUrl = saved || null;
    els.lastUsed.hidden = !saved;
    if (saved) {
      els.lastUsedText.textContent = saved;
    }
  }

  async function loadInitialState() {
    var results = await Promise.allSettled([
      invoke("get_server_url"),
      invoke("get_recent_servers")
    ]);
    var saved = results[0];
    var recents = results[1];

    if (saved.status === "fulfilled" && typeof saved.value === "string" && saved.value) {
      showSavedServer(saved.value);
      if (!els.serverInput.value) els.serverInput.value = saved.value;
    } else {
      showSavedServer(null);
    }
    if (recents.status === "fulfilled" && Array.isArray(recents.value)) {
      renderRecents(recents.value);
    } else if (saved.status === "rejected" && recents.status === "rejected") {
      showError(describeError(recents.reason));
    }
  }

  function handleInputEdited() {
    if (state.candidate) resetPreview();
    clearError();
    if (state.invite) clearInvite();
  }

  els.form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (state.busy) return;
    var raw = els.serverInput.value.trim();
    if (!raw) {
      showError("请输入 Hearth 服务器地址。");
      els.serverInput.focus();
      return;
    }
    if (looksLikeDeepLink(raw)) {
      handleDeepLink(raw);
      return;
    }
    probeServer(raw);
  });

  els.deepInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      event.preventDefault();
      handleDeepLink(els.deepInput.value);
    }
  });

  els.parseBtn.addEventListener("click", function () {
    handleDeepLink(els.deepInput.value);
  });

  els.serverInput.addEventListener("input", handleInputEdited);

  els.serverInput.addEventListener("paste", function (event) {
    if (state.busy) return;
    var clipboard = event.clipboardData || window.clipboardData;
    var text = clipboard ? clipboard.getData("text") : "";
    if (looksLikeDeepLink(text)) {
      event.preventDefault();
      handleDeepLink(text);
    }
  });

  els.pasteBtn.addEventListener("click", async function () {
    if (state.busy) return;
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
        throw new Error("当前环境不支持剪贴板按钮，请点输入框后按 Ctrl+V 粘贴。");
      }
      var text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showError("剪贴板里没有文本。");
        return;
      }
      if (looksLikeDeepLink(text)) {
        handleDeepLink(text);
        return;
      }
      els.serverInput.value = text;
      handleInputEdited();
      els.serverInput.focus();
    } catch (error) {
      showError(describeError(error));
      els.serverInput.focus();
    }
  });

  els.enterBtn.addEventListener("click", enterServer);

  els.changeBtn.addEventListener("click", function () {
    if (state.busy) return;
    clearError();
    resetPreview();
    clearInvite();
    els.serverInput.value = "";
    els.serverInput.focus();
  });

  els.clearRecentsBtn.addEventListener("click", async function () {
    if (state.busy) return;
    try {
      await invoke("clear_recent_servers");
      renderRecents([]);
      clearError();
    } catch (error) {
      showError(describeError(error));
    }
  });

  // Optional debugging hook for automated desktop smoke tests. It does not
  // expose anything that the page's own buttons do not already allow.
  window.__hearthConnectPage = {
    state: state,
    parseDeepLink: parseDeepLink,
    normalizeServerUrl: normalizeServerUrl,
    probeServer: probeServer,
    enterServer: enterServer
  };

  setBusy(null);
  loadInitialState();
})();
