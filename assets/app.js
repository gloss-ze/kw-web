/* 关键词作战总表 · 前端公共脚本（只用 anon key；会话存 localStorage，过期前自动刷新）
 * 页面约定：页面加载 app.js 之前设置 window.KW_ROOT = "./" 或 "../"
 */
(function () {
  "use strict";
  var SB_URL = "https://jvcjkizlxsmlgvyncqga.supabase.co";
  var SB_ANON = "sb_publishable_wBwqicoNjinFddi1htY-QQ_oHMjnq2Z";
  var SESSION_KEY = "kw_session_v1";

  function root() { return window.KW_ROOT || "./"; }
  function getSession() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; }
  }
  function setSession(s) { try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {} }
  function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }

  function toLogin() { location.replace(root() + "index.html"); }
  function toTool() { location.replace(root() + "tool/index.html"); }

  function mkErr(msg, extra) {
    var e = new Error(msg || "请求失败");
    if (extra) for (var k in extra) e[k] = extra[k];
    return e;
  }

  function parseBody(text) {
    if (!text) return {};
    try { return JSON.parse(text); } catch (e) { return { message: text }; }
  }

  async function authPost(path, body) {
    var res;
    try {
      res = await fetch(SB_URL + path, {
        method: "POST",
        headers: { apikey: SB_ANON, "Content-Type": "application/json" },
        body: JSON.stringify(body || {})
      });
    } catch (e) {
      throw mkErr("网络连不上中转台（Supabase），检查网络后重试", { net: true });
    }
    var data = parseBody(await res.text());
    if (!res.ok) {
      var m = data.error_description || data.msg || data.message || data.error || ("HTTP " + res.status);
      throw mkErr(m, { status: res.status, code: data.error_code || data.error || "" });
    }
    return data;
  }

  function packSession(d, fallback) {
    var u = d.user || (fallback && fallback.user) || {};
    return {
      access_token: d.access_token,
      refresh_token: d.refresh_token || (fallback && fallback.refresh_token),
      expires_at: Math.floor(Date.now() / 1000) + (d.expires_in || 3600),
      user: { id: u.id || (fallback && fallback.user && fallback.user.id), email: u.email || (fallback && fallback.user && fallback.user.email) }
    };
  }

  async function signIn(email, password) {
    var d = await authPost("/auth/v1/token?grant_type=password", { email: email, password: password });
    if (!d.access_token) throw mkErr("登录失败：未拿到会话");
    var s = packSession(d);
    setSession(s);
    return s;
  }

  /* 注册：若项目开启邮箱确认，返回的 data 没有 session（需去邮箱点确认链接） */
  async function signUp(email, password) {
    var d = await authPost("/auth/v1/signup", { email: email, password: password });
    if (d.access_token) {
      var s = packSession(d);
      setSession(s);
      return { confirmed: true, session: s };
    }
    return { confirmed: false };
  }

  async function refreshSession() {
    var s = getSession();
    if (!s || !s.refresh_token) throw mkErr("登录已过期，请重新登录", { noSession: true });
    var d = await authPost("/auth/v1/token?grant_type=refresh_token", { refresh_token: s.refresh_token });
    if (!d.access_token) throw mkErr("登录已过期，请重新登录", { noSession: true });
    var ns = packSession(d, s);
    setSession(ns);
    return ns;
  }

  async function ensureAuth() {
    var s = getSession();
    if (!s || !s.access_token) return null;
    if (s.expires_at && s.expires_at - 30 < Date.now() / 1000) {
      try { s = await refreshSession(); } catch (e) { clearSession(); return null; }
    }
    return s;
  }

  async function signOut() {
    var s = getSession();
    clearSession();
    if (s && s.access_token) {
      try {
        await fetch(SB_URL + "/auth/v1/logout", {
          method: "POST",
          headers: { apikey: SB_ANON, Authorization: "Bearer " + s.access_token }
        });
      } catch (e) {}
    }
    location.replace(root() + "index.html");
  }

  /* 带登录态的请求：自动带 apikey + Bearer；401 时刷新一次 token 重试 */
  async function authedFetch(path, opts, retried) {
    var s = await ensureAuth();
    if (!s) throw mkErr("请先登录", { noSession: true });
    opts = opts || {};
    var headers = Object.assign({ apikey: SB_ANON, Authorization: "Bearer " + s.access_token }, opts.headers || {});
    var res;
    try {
      res = await fetch(SB_URL + path, Object.assign({}, opts, { headers: headers }));
    } catch (e) {
      throw mkErr("网络连接失败，请检查网络后重试", { net: true });
    }
    if (res.status === 401 && !retried) {
      try { await refreshSession(); return await authedFetch(path, opts, true); }
      catch (e) { clearSession(); throw mkErr("登录已过期，请重新登录", { noSession: true }); }
    }
    return res;
  }

  /* 错误翻译成人话 */
  function errorText(err) {
    var raw = (err && (err.message || err.msg || err.error_description)) || "操作失败";
    var code = (err && (err.code || err.error_code)) || "";
    var s = String(raw);
    if (/Invalid login credentials/i.test(s) || code === "invalid_credentials") return "邮箱或密码不正确";
    if (/Email not confirmed/i.test(s) || code === "email_not_confirmed") return "这个邮箱还没验证：先去邮箱点确认链接，再回来登录";
    if (/User already registered/i.test(s) || code === "user_already_exists") return "这个邮箱已经注册过，直接登录就行";
    if (/Password should be at least|password.*6/i.test(s)) return "密码至少 6 位";
    if (/Unable to validate email|invalid.*email/i.test(s)) return "邮箱格式不对，检查一下";
    if (/rate limit|Too many requests|over_email_send_rate_limit|429/i.test(s)) return "操作太频繁，等一两分钟再试";
    if (/Failed to fetch|NetworkError|network/i.test(s) || (err && err.net)) return s.indexOf("网络") >= 0 ? s : "网络连不上，检查网络后重试";
    if (/permission denied for table|row-level security/i.test(s)) return "没有权限：这个数据不属于当前账号（或登录已失效，重新登录）";
    if (/Bucket not found|Object not found/i.test(s)) return "收件箱存储不可用（Bucket 问题），请联系管理员";
    if (/Payload too large|exceeded the maximum/i.test(s)) return "文件太大了（上限约 20MB）";
    return s.slice(0, 200);
  }

  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  function formatTime(v) {
    if (!v) return "-";
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function formatClock(d) {
    d = d || new Date();
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c];
    });
  }

  window.KW = {
    SB_URL: SB_URL,
    getSession: getSession,
    setSession: setSession,
    clearSession: clearSession,
    signIn: signIn,
    signUp: signUp,
    signOut: signOut,
    ensureAuth: ensureAuth,
    refreshSession: refreshSession,
    authedFetch: authedFetch,
    errorText: errorText,
    formatTime: formatTime,
    formatClock: formatClock,
    esc: esc,
    toLogin: toLogin,
    toTool: toTool,
    root: root
  };
})();
