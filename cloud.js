/* Dinari — الربط التلقائي مع حساب Google للمستخدم + تفعيل الجهاز. يعدّل البائع الثوابت التالية فقط */
(function () {
  const CFG = {
    CLIENT_ID: "104045665192-ljbqjvam4l6td2g7rvkmo05fcfanef6e.apps.googleusercontent.com",
    LICENSE_URL: "https://script.google.com/macros/s/AKfycbyhpTl1_c3NgqAtBnyqShG7w52m8TSOeAn6t8Rww5t59rYAkEPawHEWpjylrbEomVgeaA/exec",
    CONTACT: "https://t.me/fmsDZ",
    SHEET_NAME: "Dinari - بياناتي"
  };
  const SCOPES = "openid email https://www.googleapis.com/auth/drive.file";
  const K = { SID: "dinari_sheet_id", ON: "dinari_cloud_on", EMAIL: "dinari_cloud_email", DIRTY: "dinari_dirty", PLAN: "dinari_plan", LIC: "dinari_lic_ok", MSG: "dinari_lic_msg" };
  const TABS = {
    Transactions: ["ID","Date","Type","Desc","Person","SentAmt","SentCur","SentAcc","RecAmt","RecCur","RecAcc","Fee","CostDA","FXGainDA","DueDate"],
    Accounts: ["Name","Category","DefaultCur"],
    People: ["Name","Email","Phone","Notes"],
    Reminders: ["ID","Person","Email","Amount","Currency","Type","DueDate","RepeatDays","Status","LastSent","Note"]
  };
  const STATE_KEY = { Transactions: "transactions", Accounts: "accounts", People: "peopleContacts", Reminders: "reminders" };
  const $ = id => document.getElementById(id);
  const placeholder = v => /PUT_YOUR|YOUR_/.test(v);
  let token = null, tokenExp = 0, tokenClient = null, pushTimer = null, pushing = false;

  function loadGIS() {
    return new Promise((res, rej) => {
      if (window.google && google.accounts && google.accounts.oauth2) return res();
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.onload = res; s.onerror = () => rej(new Error("تعذر الاتصال بخدمة Google"));
      document.head.appendChild(s);
    });
  }
  async function getToken(interactive) {
    if (token && Date.now() < tokenExp - 60000) return token;
    await loadGIS();
    return new Promise((resolve, reject) => {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CFG.CLIENT_ID, scope: SCOPES,
        callback: r => {
          if (r.error) return reject(new Error(r.error));
          token = r.access_token; tokenExp = Date.now() + (r.expires_in || 3600) * 1000; resolve(token);
        },
        error_callback: e => reject(new Error(e.type || "cancelled"))
      });
      tokenClient.requestAccessToken({ prompt: interactive ? "consent" : "" });
    });
  }
  async function api(url, opt = {}) {
    const t = await getToken(false);
    const r = await fetch(url, { ...opt, headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" } });
    if (!r.ok) throw new Error("Google API " + r.status);
    return r.json();
  }
  async function ensureSheet() {
    let id = localStorage.getItem(K.SID);
    if (id) { try { await api(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=spreadsheetId`); return id; } catch (e) { id = null; } }
    const q = encodeURIComponent(`name='${CFG.SHEET_NAME}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
    const found = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)`);
    if (found.files && found.files.length) id = found.files[0].id;
    else {
      const c = await api("https://sheets.googleapis.com/v4/spreadsheets", { method: "POST", body: JSON.stringify({
        properties: { title: CFG.SHEET_NAME, locale: "fr_FR" }, sheets: Object.keys(TABS).map(n => ({ properties: { title: n } })) }) });
      id = c.spreadsheetId;
      await pushAll(id);
    }
    localStorage.setItem(K.SID, id); return id;
  }
  const rowsOf = n => [TABS[n], ...state[STATE_KEY[n]].map(o => TABS[n].map(h => o[h] ?? o[h.charAt(0).toLowerCase() + h.slice(1)] ?? ""))];
  async function pushAll(sid) {
    sid = sid || localStorage.getItem(K.SID); if (!sid) return;
    const names = Object.keys(TABS);
    await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchClear`, { method: "POST", body: JSON.stringify({ ranges: names }) });
    await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchUpdate`, { method: "POST",
      body: JSON.stringify({ valueInputOption: "RAW", data: names.map(n => ({ range: n + "!A1", values: rowsOf(n) })) }) });
    localStorage.setItem(K.DIRTY, "0");
  }
  async function pullAll(sid) {
    const names = Object.keys(TABS);
    const qs = names.map(n => "ranges=" + n).join("&");
    const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchGet?${qs}&valueRenderOption=UNFORMATTED_VALUE`);
    d.valueRanges.forEach((vr, i) => {
      const v = vr.values || []; if (v.length < 2) { if (names[i] !== "Accounts") state[STATE_KEY[names[i]]] = []; return; }
      const h = v[0]; state[STATE_KEY[names[i]]] = v.slice(1).map(r => Object.fromEntries(h.map((k, j) => [k, r[j] ?? ""])));
    });
    if (!state.accounts.length) state.accounts = [...DEFAULT_ACCOUNTS];
    persistLocal(); renderAll();
  }
  function schedulePush() {
    localStorage.setItem(K.DIRTY, "1");
    clearTimeout(pushTimer); pushTimer = setTimeout(flush, 1500);
  }
  async function flush() {
    if (pushing || localStorage.getItem(K.ON) !== "1" || !navigator.onLine) return;
    pushing = true;
    try { await pushAll(); setStatus("تمت المزامنة ✓"); } catch (e) { setStatus("تعذرت المزامنة — ستُعاد المحاولة تلقائياً"); }
    pushing = false;
  }
  async function licenseCheck() {
    if (placeholder(CFG.LICENSE_URL)) return { active: true, plan: "CLOUD" };
    let url = `${CFG.LICENSE_URL}?action=checkLicense&deviceId=${encodeURIComponent(state.deviceId)}`;
    if (token) url += "&token=" + encodeURIComponent(token);
    const r = await fetch(url); if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  /* ---- ربط مع الدوال الحالية ---- */
  window.verifyDeviceOnServer = async function () {
    const d = await licenseCheck();
    localStorage.setItem(K.PLAN, d.plan || "LOCAL");
    if (d.active) { localStorage.setItem(K.LIC, "1"); localStorage.removeItem(K.MSG); } else { localStorage.removeItem(K.LIC); localStorage.setItem(K.MSG, d.message || ""); }
    return d.active ? { approved: true, paymentMsg: "" } : { approved: false, paymentMsg: d.message || "الجهاز بانتظار التفعيل من البائع." };
  };
  window.postToSheet = async function () { if (localStorage.getItem(K.ON) === "1") schedulePush(); };
  window.syncFromSheet = async function (show = true) {
    if (localStorage.getItem(K.ON) !== "1") return;
    try {
      await getToken(false); const sid = await ensureSheet();
      if (localStorage.getItem(K.DIRTY) === "1") await pushAll(sid); else await pullAll(sid);
      setStatus("تمت المزامنة ✓"); if (show) showToast("تمت المزامنة مع حسابك");
    } catch (e) { setStatus("اضغط «ربط حسابي» لإعادة الاتصال"); }
  };
  window.resetPaymentLock = function () {};
  const origUI = window.updateDeviceAndEmailUI;
  window.updateDeviceAndEmailUI = function () { origUI(); gate(); renderCard(); };

  async function connect() {
    try {
      if (localStorage.getItem(K.PLAN) !== "CLOUD" && !placeholder(CFG.LICENSE_URL)) {
        const d = await licenseCheck(); localStorage.setItem(K.PLAN, d.plan || "LOCAL");
        if (d.plan !== "CLOUD") return showToast("ميزة الربط بالبريد تتطلب ترقية — تواصل مع البائع");
      }
      setStatus("جاري طلب الموافقة من Google...");
      await getToken(true);
      const info = await (await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + token } })).json();
      state.licenseEmail = info.email || ""; localStorage.setItem(K.EMAIL, state.licenseEmail);
      const d = await licenseCheck();                       // يسجّل البريد الموثّق عند البائع
      if (d.plan !== "CLOUD" && !placeholder(CFG.LICENSE_URL)) return showToast("حسابك غير مفعّل لميزة الربط بعد");
      localStorage.setItem(K.ON, "1"); const sid = await ensureSheet();
      if (localStorage.getItem(K.DIRTY) === "1" || !(await hasData(sid))) await pushAll(sid); else await pullAll(sid);
      persistLocal(); updateDeviceAndEmailUI(); setStatus("تم الربط وإنشاء جدولك في Google Drive ✓"); showToast("تم الربط بنجاح");
    } catch (e) { setStatus("لم يكتمل الربط: " + e.message); }
  }
  async function hasData(sid) { const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values/Transactions!A2:A3`); return !!(d.values && d.values.length); }
  function disconnect() { localStorage.setItem(K.ON, "0"); token = null; tokenExp = 0; renderCard(); showToast("تم فصل الحساب — بياناتك باقية على الجهاز وفي جدولك"); }
  let installEv = null;
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEv = e; renderCard(); });
  window.addEventListener("appinstalled", () => { installEv = null; renderCard(); });
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  function installBlock() {
    if (standalone()) return "";
    if (installEv) return '<button id="install-btn" class="w-full py-3 bg-emerald-600 text-white font-bold rounded-xl">⬇️ تثبيت التطبيق على هاتفي</button>';
    const ios = /iphone|ipad/i.test(navigator.userAgent);
    return '<div class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 leading-7">' + (ios
      ? "لتثبيت التطبيق: افتح الرابط في <b>Safari</b> ← زر المشاركة ← <b>إضافة إلى الشاشة الرئيسية</b>."
      : "لتثبيت التطبيق: افتح الرابط في <b>Chrome</b> (وليس داخل تيليغرام) ← القائمة ⋮ ← <b>تثبيت التطبيق</b> أو <b>إضافة إلى الشاشة الرئيسية</b>.") + "</div>";
  }
  function setStatus(m) { const e = $("cloud-status"); if (e) e.textContent = m; }

  function renderCard() {
    let c = $("cloud-card");
    if (!c) {
      c = document.createElement("div"); c.id = "cloud-card"; c.className = "bg-white border border-slate-200 rounded-2xl p-5 space-y-3";
      const host = $("tab-accounts"); if (host) host.prepend(c);
      ["license-webapp-input", "webapp-url-input", "user-license-email"].forEach(i => { const el = $(i); if (el && el.parentElement) el.parentElement.classList.add("hidden"); });
    }
    const on = localStorage.getItem(K.ON) === "1";
    c.innerHTML = `<div class="font-extrabold text-slate-800">☁️ حفظ بياناتك في حسابك على Google</div>
      <p class="text-xs text-slate-500">ينشئ التطبيق تلقائياً جدولاً خاصاً بك في Google Drive، ولا يصل أحد إلى بياناتك غيرك.</p>
      <div class="text-xs"><b>الحساب:</b> <span dir="ltr">${on ? (localStorage.getItem(K.EMAIL) || "") : "غير مربوط"}</span></div>
      <div class="flex gap-2"><button id="cloud-btn" class="px-4 py-2 bg-indigo-600 text-white text-xs font-bold rounded-xl">${on ? "مزامنة الآن" : "ربط حسابي في Google"}</button>
      ${on ? '<button id="cloud-off" class="px-4 py-2 bg-slate-100 text-slate-700 text-xs font-bold rounded-xl">فصل</button>' : ""}</div>
       <div id="cloud-status" class="text-[11px] text-slate-500"></div>
  <div class="text-[11px] text-slate-400 pt-1">بالربط أو الاستخدام، فإنك توافق على <a href="privacy.html" target="_blank" class="text-indigo-600 underline font-bold">سياسة الخصوصية</a> و<a href="terms.html" target="_blank" class="text-indigo-600 underline font-bold">شروط الاستخدام</a>.</div>${installBlock()}`;
    if ($("install-btn")) $("install-btn").onclick = async () => { installEv.prompt(); await installEv.userChoice; installEv = null; renderCard(); };
    $("cloud-btn").onclick = on ? () => window.syncFromSheet(true) : connect;
    if ($("cloud-off")) $("cloud-off").onclick = disconnect;
  }

  function gate() {
    let g = $("gate");
    const locked = !placeholder(CFG.LICENSE_URL) && localStorage.getItem(K.LIC) !== "1";
    state.paymentDueMsg = locked ? (localStorage.getItem(K.MSG) || "") : "";
    if (!locked) { if (g) g.remove(); return; }
    if (!g) { g = document.createElement("div"); g.id = "gate"; g.style.cssText = "position:fixed;inset:0;z-index:9999;background:#f8fafc;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center"; document.body.appendChild(g); }
    g.innerHTML = `<div style="max-width:380px" class="space-y-4"><div style="font-size:42px">🔒</div>
      <h2 class="font-extrabold text-xl">تفعيل التطبيق</h2>
      <p class="text-sm text-slate-600">${localStorage.getItem(K.MSG) || "هذا الجهاز بانتظار التفعيل. أرسل المعرّف التالي إلى البائع على تيليغرام ثم اضغط «تحقق»."}</p>
      <div dir="ltr" class="font-mono font-bold bg-white border rounded-xl p-3 select-all">${state.deviceId}</div>
      <a href="${CFG.CONTACT}" class="block text-indigo-700 font-bold text-sm">مراسلة البائع على تيليغرام</a>
  <button id="gate-btn" class="px-6 py-2 bg-indigo-600 text-white font-bold rounded-xl text-sm">تحقق</button>
  <div class="pt-3 text-xs text-slate-400 flex items-center justify-center gap-3">
    <a href="home.html" target="_blank" class="underline hover:text-indigo-600">حول التطبيق</a>
    <span>•</span>
    <a href="privacy.html" target="_blank" class="underline hover:text-indigo-600">سياسة الخصوصية</a>
    <span>•</span>
    <a href="terms.html" target="_blank" class="underline hover:text-indigo-600">شروط الاستخدام</a>
  </div></div>`;

    $("gate-btn").onclick = recheck;
  }
  async function recheck() {
    try { await window.verifyDeviceOnServer(); } catch (e) { if (localStorage.getItem(K.LIC) !== "1") localStorage.setItem(K.MSG, "تعذّر الاتصال بالخادم. تأكد من الإنترنت ثم اضغط «تحقق»."); }
    gate();
  }
  window.addEventListener("online", () => { flush(); recheck(); });
  window.addEventListener("DOMContentLoaded", () => setTimeout(() => { renderCard(); gate(); if (navigator.onLine) recheck(); }, 0));
})();
