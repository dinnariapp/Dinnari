/* ============================================================================
 * Dinari — الربط التلقائي مع حساب Google للمستخدم + تفعيل الجهاز + العرض التسويقي
 * ============================================================================ */
(function () {
  const CFG = {
    CLIENT_ID: "104045665192-ljbqjvam4l6td2g7rvkmo05fcfanef6e.apps.googleusercontent.com",
    LICENSE_URL: "https://script.google.com/macros/s/AKfycbyhpTl1_c3NgqAtBnyqShG7w52m8TSOeAn6t8Rww5t59rYAkEPawHEWpjylrbEomVgeaA/exec",
    CONTACT: "https://t.me/fmsDZ",
    SHEET_NAME: "Dinari - بياناتي"
  };
  const SCOPES = "openid email https://www.googleapis.com/auth/drive.file";
  const K = {
    SID: "dinari_sheet_id",
    ON: "dinari_cloud_on",
    EMAIL: "dinari_cloud_email",
    DIRTY: "dinari_dirty",
    PLAN: "dinari_plan",
    LIC: "dinari_lic_ok",
    MSG: "dinari_lic_msg",
    TOK: "dinari_tok",
    TOK_EXP: "dinari_tok_exp"
  };
  const TABS = {
    Transactions: ["ID", "Date", "Type", "Desc", "Person", "SentAmt", "SentCur", "SentAcc", "RecAmt", "RecCur", "RecAcc", "Fee", "CostDA", "FXGainDA", "DueDate", "FeeCur", "FeeAcc", "origin", "accrualConfirmed"],
    Accounts: ["Name", "Category", "DefaultCur"],
    People: ["Name", "Email", "Phone", "Notes"],
    Reminders: ["ID", "Person", "Email", "Amount", "Currency", "Type", "DueDate", "RepeatDays", "Status", "LastSent", "Note"],
    Subscriptions: ["id", "entryKind", "name", "amount", "currency", "cycle", "customDays", "nextDueDate", "processingMode", "paymentAccount", "expenseAccount", "provider", "active", "pendingNotification", "lastProcessedDueDate", "lastPaidDate", "notes", "createdAt"]
  };
  const STATE_KEY = { Transactions: "transactions", Accounts: "accounts", People: "peopleContacts", Reminders: "reminders" };
  const $ = id => document.getElementById(id);
  const placeholder = v => /PUT_YOUR|YOUR_/.test(v);

  let token = sessionStorage.getItem(K.TOK) || null;
  let tokenExp = Number(sessionStorage.getItem(K.TOK_EXP) || 0);
  let tokenClient = null;
  let pushTimer = null;
  let pushing = false;

  function loadGIS() {
    return new Promise((res, rej) => {
      if (window.google && google.accounts && google.accounts.oauth2) return res();
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.onload = res;
      s.onerror = () => rej(new Error("تعذر الاتصال بخدمة Google"));
      document.head.appendChild(s);
    });
  }

  async function getToken(interactive) {
    if (token && Date.now() < tokenExp - 60000) return token;
    await loadGIS();
    const savedEmail = localStorage.getItem(K.EMAIL) || "";
    return new Promise((resolve, reject) => {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CFG.CLIENT_ID,
        scope: SCOPES,
        hint: savedEmail || undefined,
        callback: r => {
          if (r.error) return reject(new Error(r.error));
          token = r.access_token;
          tokenExp = Date.now() + (r.expires_in || 3600) * 1000;
          try {
            sessionStorage.setItem(K.TOK, token);
            sessionStorage.setItem(K.TOK_EXP, String(tokenExp));
          } catch (e) {}
          resolve(token);
        },
        error_callback: e => reject(new Error(e.type || "cancelled"))
      });
      const reqOpts = { prompt: interactive ? (savedEmail ? "select_account" : "consent") : "" };
      if (savedEmail) reqOpts.login_hint = savedEmail;
      tokenClient.requestAccessToken(reqOpts);
    });
  }

  async function api(url, opt = {}) {
    const t = await getToken(false);
    const r = await fetch(url, { ...opt, headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" } });
    if (!r.ok) throw new Error("Google API " + r.status);
    return r.json();
  }

  async function ensureTabsExist(sid) {
    const meta = await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}?fields=sheets.properties.title`);
    const existing = new Set((meta.sheets || []).map(s => s.properties && s.properties.title));
    const missing = Object.keys(TABS).filter(name => !existing.has(name));
    if (missing.length > 0) {
      await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({ requests: missing.map(title => ({ addSheet: { properties: { title } } })) })
      });
    }
  }

  async function ensureSheet() {
    let id = localStorage.getItem(K.SID);
    if (id) {
      try {
        await api(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=spreadsheetId`);
        await ensureTabsExist(id);
        return id;
      } catch (e) { id = null; }
    }
    const q = encodeURIComponent(`name='${CFG.SHEET_NAME}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`);
    const found = await api(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=files(id)`);
    if (found.files && found.files.length) {
      id = found.files[0].id;
      await ensureTabsExist(id);
    } else {
      const c = await api("https://sheets.googleapis.com/v4/spreadsheets", {
        method: "POST",
        body: JSON.stringify({
          properties: { title: CFG.SHEET_NAME, locale: "fr_FR" },
          sheets: Object.keys(TABS).map(n => ({ properties: { title: n } }))
        })
      });
      id = c.spreadsheetId;
      await pushAll(id);
    }
    localStorage.setItem(K.SID, id);
    return id;
  }

  function listOfTab(n) {
    if (n === "Subscriptions") {
      return (window.MaliSubscriptions && typeof window.MaliSubscriptions.loadSubscriptions === "function")
        ? window.MaliSubscriptions.loadSubscriptions()
        : (state.subscriptions || []);
    }
    return state[STATE_KEY[n]] || [];
  }

  const rowsOf = n => [
    TABS[n],
    ...listOfTab(n).map(o => TABS[n].map(h => {
      const v = o[h] ?? o[h.charAt(0).toLowerCase() + h.slice(1)];
      return v === undefined || v === null ? "" : v;
    }))
  ];

  // ختم النسخة: يمنع جهازاً متأخراً أو فارغاً من الكتابة فوق السحابة
const REV = "dinari_rev";
const driveFile = sid => `https://www.googleapis.com/drive/v3/files/${sid}?fields=appProperties`;
const cloudRev = async sid => ((await api(driveFile(sid))).appProperties || {}).rev || "";
const localHasData = () => Object.keys(TABS).some(n => n !== "Accounts" && listOfTab(n).length);

async function pushAll(sid, force) {
    sid = sid || localStorage.getItem(K.SID);
    if (!sid) return;
    await ensureTabsExist(sid);
if (!force) {
const r = await cloudRev(sid);
if ((r && r !== localStorage.getItem(REV)) || (!localHasData() && await hasData(sid))) throw new Error("CONFLICT");
}
const names = Object.keys(TABS);
await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchClear`, {
      method: "POST", body: JSON.stringify({ ranges: names })
    });
    await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({ valueInputOption: "RAW", data: names.map(n => ({ range: n + "!A1", values: rowsOf(n) })) })
    });
    const rev = String(Date.now()) + Math.random().toString(36).slice(2, 7);
await api(driveFile(sid), { method: "PATCH", body: JSON.stringify({ appProperties: { rev } }) });
localStorage.setItem(REV, rev);
localStorage.setItem(K.DIRTY, "0");
}

async function pullAll(sid) {
await ensureTabsExist(sid);
const pulledRev = await cloudRev(sid);
    const names = Object.keys(TABS);
    const qs = names.map(n => "ranges=" + encodeURIComponent(n)).join("&");
    const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchGet?${qs}&valueRenderOption=UNFORMATTED_VALUE`);
    d.valueRanges.forEach((vr, i) => {
      const tabName = names[i];
      const v = vr.values || [];
      if (v.length < 2) {
        if (tabName === "Subscriptions") {
          if (window.MaliSubscriptions) window.MaliSubscriptions.saveSubscriptions([]);
        } else if (tabName !== "Accounts") {
          state[STATE_KEY[tabName]] = [];
        }
        return;
      }
      const h = v[0];
      const objs = v.slice(1).map(r => Object.fromEntries(h.map((k, j) => [k, r[j] ?? ""])));
      if (tabName === "Subscriptions") {
        if (window.MaliSubscriptions) window.MaliSubscriptions.saveSubscriptions(objs);
      } else {
        state[STATE_KEY[tabName]] = objs;
      }
    });
    if (!state.accounts.length) state.accounts = [...DEFAULT_ACCOUNTS];
    localStorage.setItem(REV, pulledRev);
localStorage.setItem(K.DIRTY, "0");
persistLocal();
    renderAll();
  }

  function schedulePush() {
    localStorage.setItem(K.DIRTY, "1");
    clearTimeout(pushTimer);
    pushTimer = setTimeout(flush, 1500);
  }

  async function flush() {
    if (pushing || localStorage.getItem(K.ON) !== "1" || !navigator.onLine) return;
    pushing = true;
    try {
      await pushAll();
      setStatus("تمت المزامنة ✓");
    } catch (e) {
      // لا نفتح نافذة منبثقة مزعجة عند فشل التجديد الصامت في الخلفية
      localStorage.setItem(K.DIRTY, "1");
      const clash = e.message === "CONFLICT";
setStatus(clash ? "لم يُرفع شيء: السحابة تغيّرت من جهاز آخر. اضغط «مزامنة الآن»" : "اضغط «مزامنة الآن» لتجديد الجلسة");
if (clash) showToast("لم تتم المزامنة: اضغط «مزامنة الآن»");
    }
    pushing = false;
  }

  async function licenseCheck() {
    if (placeholder(CFG.LICENSE_URL)) return { active: true, plan: "CLOUD" };
    let url = `${CFG.LICENSE_URL}?action=checkLicense&deviceId=${encodeURIComponent(state.deviceId)}`;
    if (state.licenseEmail) url += "&email=" + encodeURIComponent(state.licenseEmail);
    const r = await fetch(url);
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  /* ---- ربط مع الدوال الحالية ---- */
  window.verifyDeviceOnServer = async function () {
    const d = await licenseCheck();
    localStorage.setItem(K.PLAN, d.plan || "LOCAL");
    if (d.active) { localStorage.setItem(K.LIC, "1"); localStorage.removeItem(K.MSG); }
    else { localStorage.removeItem(K.LIC); localStorage.setItem(K.MSG, d.message || ""); }
    return d.active ? { approved: true, paymentMsg: "" } : { approved: false, paymentMsg: d.message || "الجهاز بانتظار التفعيل من البائع." };
  };
  window.postToSheet = async function () { if (localStorage.getItem(K.ON) === "1") schedulePush(); };
  window.syncFromSheet = async function (show = true) {
    if (localStorage.getItem(K.ON) !== "1") return;
    try {
      await getToken(show);
const firstLink = !localStorage.getItem(K.SID);
      const sid = await ensureSheet();
      const cloudHas = await hasData(sid);
      const localEmpty = !(state.transactions && state.transactions.length > 0);
      if (cloudHas && !localEmpty && firstLink) {
if (!show || !confirm(ASK_RESTORE)) { localStorage.removeItem(K.SID); return; }
await pullAll(sid);
} else if (cloudHas && localEmpty) {
        await pullAll(sid);
      } else if (localStorage.getItem(K.DIRTY) === "1" || !cloudHas) {
        await pushAll(sid);
      } else {
        await pullAll(sid);
      }
      setStatus("تمت المزامنة ✓");
      if (show) showToast("تمت المزامنة مع حسابك بنجاح");
    } catch (e) {
if (e.message === "CONFLICT") {
if (!show) return setStatus("السحابة تغيّرت من جهاز آخر. اضغط «مزامنة الآن»");
try {
const sid = localStorage.getItem(K.SID);
if (confirm("بيانات Google تختلف عن هذا الجهاز.\nموافق: استرداد نسخة Google (تُحذف تعديلات هذا الجهاز غير المرفوعة).\nإلغاء: خيارات أخرى.")) await pullAll(sid);
else if (localHasData() && confirm("هل تريد استبدال نسخة Google ببيانات هذا الجهاز؟\nإلغاء: عدم تغيير أي شيء.")) await pushAll(sid, true);
else return setStatus("لم يتغير شيء");
setStatus("تمت المزامنة ✓");
} catch (err) { setStatus("لم تكتمل المزامنة: " + err.message); }
return;
}
setStatus("اضغط «مزامنة الآن» لإعادة الاتصال بحساب Google");
    }
  };
  window.resetPaymentLock = function () {};
  const origUI = window.updateDeviceAndEmailUI;
  window.updateDeviceAndEmailUI = function () { origUI(); gate(); renderCard(); renderReferralBanners(); };

  async function hasData(sid) {
const names = Object.keys(TABS).filter(n => n !== "Accounts");
const qs = names.map(n => "ranges=" + encodeURIComponent(n + "!A2:C3")).join("&");
const d = await api(`https://sheets.googleapis.com/v4/spreadsheets/${sid}/values:batchGet?${qs}`);
return (d.valueRanges || []).some(v => v.values && v.values.length);
}

const ASK_RESTORE = "وُجدت بيانات محفوظة في حسابك على Google.\nموافق: استردادها (تحل محل بيانات هذا الجهاز).\nإلغاء: عدم تغيير أي شيء.";

async function connect() {
    try {
      if (localStorage.getItem(K.PLAN) !== "CLOUD" && !placeholder(CFG.LICENSE_URL)) {
        const d = await licenseCheck();
        localStorage.setItem(K.PLAN, d.plan || "LOCAL");
        if (d.plan !== "CLOUD") return showToast("ميزة الربط السحابي تتطلب التفعيل — شاهد العرض في الأسفل");
      }
      setStatus("جاري طلب الموافقة من Google...");
      await getToken(true);
      const info = await (await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: "Bearer " + token } })).json();
      state.licenseEmail = info.email || "";
      localStorage.setItem(K.EMAIL, state.licenseEmail);
      const d = await licenseCheck();
      if (d.plan !== "CLOUD" && !placeholder(CFG.LICENSE_URL)) return showToast("حسابك غير مفعّل لميزة الربط بعد");

      localStorage.setItem(K.PLAN, "CLOUD");
const firstLink = !localStorage.getItem(K.SID);
      const sid = await ensureSheet();
      const cloudHas = await hasData(sid);
      const localEmpty = !(state.transactions && state.transactions.length > 0);

      // استيراد البيانات تلقائياً عند الربط من جهاز جديد إذا وُجدت بيانات في السحابة
      if (cloudHas && !localEmpty && firstLink && !confirm(ASK_RESTORE)) {
localStorage.removeItem(K.SID);
return setStatus("لم يتم الربط، ولم تتغير أي بيانات");
}
if (cloudHas && (localEmpty || firstLink || localStorage.getItem(K.DIRTY) !== "1")) {
        await pullAll(sid);
        setStatus("تم استيراد بياناتك من Google Drive بنجاح ✓");
        showToast("تم استيراد بياناتك من السحابة بنجاح");
      } else {
        await pushAll(sid);
        setStatus("تم الربط ورفع بياناتك إلى Google Drive ✓");
        showToast("تم الربط والمزامنة بنجاح");
      }
      localStorage.setItem(K.ON, "1");
persistLocal();
updateDeviceAndEmailUI();
    } catch (e) {
if (e.message === "CONFLICT") { localStorage.setItem(K.ON, "1"); return window.syncFromSheet(true); }
setStatus("لم يكتمل الربط: " + e.message); }
  }

  function disconnect() {
    localStorage.setItem(K.ON, "0");
localStorage.removeItem(K.SID);
localStorage.removeItem(REV);
token = null;
    tokenExp = 0;
    try { sessionStorage.removeItem(K.TOK); sessionStorage.removeItem(K.TOK_EXP); } catch (e) {}
    renderCard();
    renderReferralBanners();
    showToast("تم فصل الحساب — بياناتك باقية على الجهاز وفي جدولك");
  }

  function setStatus(m) { const e = $("cloud-status"); if (e) e.textContent = m; }

  function isCloudFullyActive() {
    return localStorage.getItem(K.ON) === "1" || localStorage.getItem(K.PLAN) === "CLOUD";
  }

  function buildInviteShareText() {
    const appUrl = window.location.origin + window.location.pathname.replace(/[^/]*$/, "home.html");
    return [
      "مرحباً! أستخدم تطبيق Dinari الذكي لإدارة أموالي، ديوني، ومخزوني بسهولة وخصوصية تامة على Google Drive.",
      "",
      `🎁 استخدم كود الدعوة الخاص بي: ${state.deviceId}`,
      "وسيتحصّل اشتراكك على تخفيض فوري 500 دج عند مراسلة البائع، كما ستحصل على نظام متكامل للسيولة والتوفير!",
      "",
      `رابط التطبيق: ${appUrl}`,
      `مراسلة البائع للتفعيل: ${CFG.CONTACT}`
    ].join("\n");
  }

    function referralBannerHtml() {
    const code = state.deviceId || "—";
    return `
      <div style="background: linear-gradient(135deg, #312e81 0%, #1e3a8a 100%); color: #ffffff;" class="rounded-2xl p-5 shadow-lg space-y-4 border border-indigo-200">
        <div class="space-y-1">
          <span style="background:#f59e0b; color:#0f172a;" class="inline-block px-2.5 py-0.5 rounded-full text-xs font-black">🎁 عرض خاص للتفعيل والمزامنة</span>
          <h3 class="text-base sm:text-lg font-black leading-snug text-white">☁️ احصل على المزامنة السحابية مجاناً أو فعّلها بـ 500 دج فقط!</h3>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="bg-white text-slate-900 rounded-xl p-3.5 shadow-sm space-y-1">
            <div class="font-black text-indigo-700 text-sm">1) الخيار المجاني (نظام الدعوة):</div>
            <p class="leading-relaxed text-slate-700">ادعُ صديقاً للاشتراك في Dinari وأعطه كود الدعوة الخاص بك؛ سيحصل صديقك على <strong class="text-emerald-700">تخفيض فوري 500 دج</strong> عند إرسال كودك للبائع، وتُفعّل لك <strong class="text-indigo-700">المزامنة السحابية مجاناً</strong> فور تفعيل اشتراكه!</p>
          </div>
          <div class="bg-white text-slate-900 rounded-xl p-3.5 shadow-sm space-y-1">
            <div class="font-black text-emerald-700 text-sm">2) الخيار المباشر:</div>
            <p class="leading-relaxed text-slate-700">فعّل المزامنة السحابية التلقائية على Google Drive فوراً مقابل <strong class="text-slate-900">500 دج فقط لمرة واحدة</strong> لحفظ بياناتك واسترجاعها من أي جهاز.</p>
          </div>
        </div>
        <div style="background: rgba(15,23,42,0.45);" class="rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border border-indigo-200">
          <div class="text-xs text-white">كود الدعوة الخاص بك: <span dir="ltr" style="background:#0f172a; color:#fbbf24;" class="font-mono font-black select-all px-2.5 py-1 rounded-lg inline-block mt-1 sm:mt-0">${code}</span></div>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-ref-copy="1" style="background:#fbbf24; color:#0f172a;" class="px-3 py-2 text-xs font-black rounded-lg">📋 نسخ كود الدعوة</button>
            <button type="button" data-ref-wa="1" class="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg">📤 مشاركة عبر واتساب</button>
            <a href="${CFG.CONTACT}" target="_blank" rel="noopener" class="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg text-center">💬 مراسلة البائع</a>
          </div>
        </div>
      </div>`;
  }

  function bindReferralActions(host) {
    if (!host) return;
    const copyBtn = host.querySelector("[data-ref-copy]");
    if (copyBtn) {
      copyBtn.onclick = () => {
        const text = state.deviceId || "";
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(() => {});
        if (typeof showToast === "function") showToast("تم نسخ كود الدعوة: " + text);
      };
    }
    const waBtn = host.querySelector("[data-ref-wa]");
    if (waBtn) {
      waBtn.onclick = () => {
        const msg = buildInviteShareText();
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(msg).catch(() => {});
        window.open("https://wa.me" + encodeURIComponent(msg), "_blank", "noopener");
      };
    }
  }

  function renderReferralBanners() {
    const show = !isCloudFullyActive();
    ["dash-referral-host", "settings-referral-host"].forEach(id => {
      const host = $(id);
      if (!host) return;
        if (!show) {
        host.innerHTML = "";
        host.className = "hidden";
        host.style.cssText = "display:none !important; margin:0 !important; padding:0 !important;";
      } else {
        host.className = "";
        host.style.cssText = "display:block;";
        host.innerHTML = referralBannerHtml();
        bindReferralActions(host);
      }

    });
  }
  window.renderReferralBanners = renderReferralBanners;

  function renderCard() {
    let c = $("cloud-card");
    if (!c) {
      c = document.createElement("div");
      c.id = "cloud-card";
      c.className = "bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-sm";
      const host = $("cloud-host-settings") || $("tab-accounts");
      if (host) host.prepend(c);
      ["license-webapp-input", "webapp-url-input", "user-license-email"].forEach(i => {
        const el = $(i);
        if (el && el.parentElement) (i === "webapp-url-input" ? el.parentElement.parentElement : el.parentElement).classList.add("hidden");
      });
    }
    const on = localStorage.getItem(K.ON) === "1";
    c.innerHTML = `
      <div class="font-extrabold text-slate-800">☁️ حفظ بياناتك في حسابك على Google</div>
      <p class="text-xs text-slate-500">ينشئ التطبيق تلقائياً جدولاً خاصاً بك في Google Drive (${CFG.SHEET_NAME}) يشمل المعاملات والحسابات والديون والتذكيرات والاشتراكات.</p>
      <div class="text-xs"><b>الحساب المربوط:</b> <span dir="ltr">${on ? (localStorage.getItem(K.EMAIL) || "") : "غير مربوط"}</span></div>
      <div class="flex flex-wrap gap-2">
        <button id="cloud-btn" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl">${on ? "مزامنة الآن" : "ربط حسابي في Google"}</button>
        ${on ? '<button id="cloud-off" class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl">فصل الحساب</button>' : ""}
      </div>
      <div id="cloud-status" class="text-[11px] text-slate-500"></div>`;

    $("cloud-btn").onclick = on ? () => window.syncFromSheet(true) : connect;
    if ($("cloud-off")) $("cloud-off").onclick = disconnect;
  }

  function gate() {
    let g = $("gate");
    const locked = !placeholder(CFG.LICENSE_URL) && localStorage.getItem(K.LIC) !== "1";
    state.paymentDueMsg = locked ? (localStorage.getItem(K.MSG) || "") : "";
    if (!locked) { if (g) g.remove(); return; }
    if (!g) {
      g = document.createElement("div");
      g.id = "gate";
      g.style.cssText = "position:fixed;inset:0;z-index:9999;background:#f8fafc;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center";
      document.body.appendChild(g);
    }
    g.innerHTML = `<div style="max-width:380px" class="space-y-4"><div style="font-size:42px">🔒</div>
      <h2 class="font-extrabold text-xl">تفعيل التطبيق</h2>
      <p class="text-sm text-slate-600">${localStorage.getItem(K.MSG) || "هذا الجهاز بانتظار التفعيل. أرسل المعرّف التالي إلى البائع على تيليغرام ثم اضغط «تحقق»."}</p>
      <div dir="ltr" class="font-mono font-bold bg-white border rounded-xl p-3 select-all">${state.deviceId}</div>
      <a href="${CFG.CONTACT}" target="_blank" rel="noopener" class="block text-indigo-700 font-bold text-sm">مراسلة البائع على تيليغرام</a>
      <button id="gate-btn" class="px-6 py-2 bg-indigo-600 text-white font-bold rounded-xl text-sm">تحقق</button></div>`;
    $("gate-btn").onclick = recheck;
g.firstElementChild.insertAdjacentHTML("beforeend", '<button id="gate-export" class="block mx-auto text-xs font-bold text-slate-600 underline">تصدير نسخة من بياناتي</button>');
$("gate-export").onclick = () => window.exportJSON();
  }

  async function recheck() {
    try { await window.verifyDeviceOnServer(); } catch (e) {
      if (localStorage.getItem(K.LIC) !== "1") localStorage.setItem(K.MSG, "تعذّر الاتصال بالخادم. تأكد من الإنترنت ثم اضغط «تحقق».");
    }
    gate();
    renderReferralBanners();
  }

  window.addEventListener("online", () => { flush(); recheck(); });
  window.addEventListener("DOMContentLoaded", () => setTimeout(() => {
    renderCard();
    renderReferralBanners();
    gate();
    if (navigator.onLine) recheck();
  }, 0));
})();