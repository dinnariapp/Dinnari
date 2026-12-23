/* ============================================================================
 * Dinari — الواجهة العصرية، دعم الأصول وصافي الثروة، والجرد الذكي (ui.js)
 * ============================================================================ */
(function (global) {
  "use strict";

  const $ = id => document.getElementById(id);
  const NEEDS_PERSON = ["إقراض", "اقتراض", "أمانة", "تسوية"];
  const LK = "dinari_type_learn";
  const AUDIT_DRAFTS_KEY = "dinari_audit_drafts_v1";

  let learn = {};
  try { learn = JSON.parse(localStorage.getItem(LK) || "{}"); } catch (e) { learn = {}; }

  let auditDrafts = {};
  try {
    const rawDrafts = JSON.parse(localStorage.getItem(AUDIT_DRAFTS_KEY) || "{}");
    if (rawDrafts && typeof rawDrafts === "object") auditDrafts = rawDrafts;
  } catch (e) { auditDrafts = {}; }

  let manualTypeMode = false;
  let deferredInstallPrompt = null;
  let auditRenderList = [];
  let debtFilterMode = "all";
  let hideZeroedDebts = true;
  let activePersonTxFilter = "";

  const round2Audit = n => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

  function persistAuditDrafts() {
    try { localStorage.setItem(AUDIT_DRAFTS_KEY, JSON.stringify(auditDrafts)); } catch (e) {}
  }

  function getCurrentEngine() {
    if (global.lastEngineResult) return global.lastEngineResult;
    if (typeof lastEngineResult !== "undefined" && lastEngineResult) return lastEngineResult;
    if (typeof runMaliValuationEngine === "function" && global.state) {
      const eng = runMaliValuationEngine(global.state.transactions || []);
      global.lastEngineResult = eng;
      return eng;
    }
    return {};
  }

  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  }[c]));

  function getCat(accName) {
    if (global.MaliEngine && typeof global.MaliEngine.getAccountCategory === "function") {
      return global.MaliEngine.getAccountCategory(accName);
    }
    const a = (state.accounts || []).find(x => x.Name === accName);
    return a ? String(a.Category || "").toLowerCase() : "";
  }

  function getCatMeta(catId) {
    if (global.MaliEngine && typeof global.MaliEngine.getAccountCategoryMeta === "function") {
      return global.MaliEngine.getAccountCategoryMeta(catId);
    }
    return { id: catId, label: catId, shortLabel: catId, badgeClass: "bg-slate-100 text-slate-700 border-slate-200" };
  }

  function defaultCur() {
    return (global.MaliEngine && typeof global.MaliEngine.getDefaultCurrency === "function")
      ? global.MaliEngine.getDefaultCurrency() : "DA";
  }

  function currencies() {
    return (global.MaliEngine && typeof global.MaliEngine.getAllCurrencies === "function")
      ? global.MaliEngine.getAllCurrencies() : ["DA", "EUR", "USD"];
  }

  function populateCurrencySelect(selectEl, allowNew, fallbackToDefault) {
    if (!selectEl) return;
    const prev = selectEl.value;
    const list = currencies();
    selectEl.innerHTML = list.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("") +
      (allowNew ? '<option value="__new">＋ عملة جديدة…</option>' : "");
    const targetDef = fallbackToDefault ? defaultCur() : (prev || defaultCur());
    selectEl.value = [...selectEl.options].some(o => o.value === prev && prev) ? prev : targetDef;

    if (allowNew && !selectEl.dataset.curHook) {
      selectEl.dataset.curHook = "1";
      selectEl.addEventListener("change", () => {
        if (selectEl.value !== "__new") return;
        const c = (prompt("اكتب رمز العملة الجديدة (مثل GBP أو SAR):") || "").trim().toUpperCase().replace(/\s+/g, "");
        if (c && global.MaliEngine) global.MaliEngine.addCustomCurrency(c);
        fillAllCurrencySelects(false);
        if (c) selectEl.value = c;
        if (typeof syncRecvIfSameCur === "function") syncRecvIfSameCur();
      });
    }
  }

  function fillAllCurrencySelects(forceDefaultOnBlank) {
    populateCurrencySelect($("tx-sent-cur"), true, forceDefaultOnBlank);
    populateCurrencySelect($("tx-rec-cur"), true, forceDefaultOnBlank);
    populateCurrencySelect($("acc-cur"), true, forceDefaultOnBlank);
    populateCurrencySelect($("edit-acc-cur"), true, false);
    populateCurrencySelect($("sub-cur"), true, forceDefaultOnBlank);
    populateCurrencySelect($("default-currency-select"), false, true);
    if ($("default-currency-select")) $("default-currency-select").value = defaultCur();
  }

  function renderCurrenciesManager() {
    const sel = $("default-currency-select"), host = $("currencies-list-host");
    if (sel) { populateCurrencySelect(sel, false, true); sel.value = defaultCur(); }
    if (!host || !global.MaliEngine) return;
    const def = defaultCur();
    host.innerHTML = currencies().map(c => {
      const usage = global.MaliEngine.checkCurrencyUsage(c), isDef = c === def;
      return `
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
          <div>
            <div class="font-extrabold text-sm text-slate-900">${esc(c)} ${isDef ? '<span class="mr-1 px-2 py-0.5 text-[10px] rounded-full bg-indigo-100 text-indigo-800">العملة الافتراضية</span>' : ""}</div>
            <div class="text-[11px] text-slate-500">${usage.inUse ? esc(usage.reasons.join(" • ")) : "غير مستخدمة حالياً — يمكن حذفها"}</div>
          </div>
          <div class="flex items-center gap-1.5">
            ${!isDef ? `<button type="button" onclick="MaliUI.chooseDefaultCurrency('${esc(c)}')" class="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold rounded-lg">تعيين افتراضية</button>` : ""}
            ${c !== "DA" ? `<button type="button" onclick="MaliUI.removeCurrencyAction('${esc(c)}')" class="px-2.5 py-1.5 ${usage.inUse ? "bg-slate-200 text-slate-500" : "bg-rose-50 hover:bg-rose-100 text-rose-700"} text-[11px] font-bold rounded-lg">حذف</button>` : ""}
          </div>
        </div>`;
    }).join("");
  }

  function chooseDefaultCurrency(cur) {
    if (!global.MaliEngine) return;
    const res = global.MaliEngine.setDefaultCurrency(cur);
    if (res.ok && typeof showToast === "function") showToast(`تم تعيين ${res.currency} كعملة افتراضية`);
  }

  function addCurrencyFromSettings(e) {
    e.preventDefault();
    const inp = $("new-cur-input");
    if (!inp || !global.MaliEngine) return;
    const res = global.MaliEngine.addCustomCurrency(inp.value);
    if (!res.ok) { if (typeof showToast === "function") showToast(res.error); return; }
    inp.value = ""; fillAllCurrencySelects(false); renderCurrenciesManager();
    if (typeof showToast === "function") showToast(`تمت إضافة العملة ${res.currency}`);
  }

  function removeCurrencyAction(cur) {
    if (!global.MaliEngine) return;
    const res = global.MaliEngine.deleteCurrency(cur);
    if (!res.ok) { if (typeof showToast === "function") showToast(res.error); return; }
    renderCurrenciesManager();
    if (typeof showToast === "function") showToast(`تم حذف العملة ${cur} نهائياً`);
  }

  function isStandaloneMode() {
    return window.matchMedia("(display-mode: standalone)").matches || Boolean(window.navigator.standalone);
  }

  function refreshInstallButtons() {
    const installed = isStandaloneMode();
    ["header-install-btn", "settings-install-card"].forEach(id => {
      const el = $(id);
      if (el) el.classList.toggle("hidden", installed);
    });
    if ($("settings-install-desc")) {
      $("settings-install-desc").textContent = deferredInstallPrompt
        ? "جهازك جاهز الآن لتثبيت التطبيق مباشرة على الشاشة الرئيسية."
        : "يمكنك تثبيت Dinari كتطبيق مستقل على أندرويد أو آيفون للعمل السريع وبدون إنترنت.";
    }
  }

  async function triggerPwaInstall() {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          deferredInstallPrompt = null;
          if (typeof showToast === "function") showToast("تم بدء تثبيت التطبيق على هاتفك");
        }
      } catch (e) {}
      refreshInstallButtons();
      return;
    }
    openPwaGuideModal();
  }

  function openPwaGuideModal() {
    const modal = $("pwa-install-modal"), body = $("pwa-install-guide-body");
    if (!modal || !body) return;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    body.innerHTML = isIos
      ? `<div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs leading-relaxed space-y-2">
           <div class="font-extrabold text-indigo-900 text-sm">التثبيت على آيفون / آيباد (iOS):</div>
           <div>1. افتح الرابط في متصفح <strong>Safari</strong>.</div>
           <div>2. اضغط زر <strong>المشاركة</strong> أسفل الشاشة.</div>
           <div>3. اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong> ثم «إضافة».</div>
         </div>`
      : `<div class="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs leading-relaxed space-y-2">
           <div class="font-extrabold text-emerald-900 text-sm">التثبيت على أندرويد (Android):</div>
           <div>1. افتح الرابط في متصفح <strong>Chrome</strong> (خارج تيليغرام).</div>
           <div>2. اضغط قائمة <strong>(⋮)</strong> بالأعلى.</div>
           <div>3. اختر <strong>«تثبيت التطبيق»</strong> أو <strong>«الإضافة إلى الشاشة الرئيسية»</strong>.</div>
         </div>`;
    modal.classList.remove("hidden");
    if (global.lucide) lucide.createIcons();
  }
  function closePwaGuideModal() { if ($("pwa-install-modal")) $("pwa-install-modal").classList.add("hidden"); }

  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); deferredInstallPrompt = e; refreshInstallButtons(); });
  window.addEventListener("appinstalled", () => { deferredInstallPrompt = null; refreshInstallButtons(); if (typeof showToast === "function") showToast("تم تثبيت Dinari على جهازك"); });

  function relocateCloudCardToSettings() {
    const card = $("cloud-card"), settingsHost = $("cloud-host-settings");
    if (card && settingsHost && card.parentElement !== settingsHost) settingsHost.prepend(card);
    if (typeof global.renderReferralBanners === "function") global.renderReferralBanners();
  }
  const origUpdateDevUI = global.updateDeviceAndEmailUI;
  global.updateDeviceAndEmailUI = function () {
    const r = typeof origUpdateDevUI === "function" ? origUpdateDevUI.apply(this, arguments) : undefined;
    setTimeout(relocateCloudCardToSettings, 0);
    return r;
  };

  function inferTxType() {
    const s = $("tx-sent-acc") ? $("tx-sent-acc").value : "";
    const r = $("tx-rec-acc") ? $("tx-rec-acc").value : "";
    const sCat = s ? getCat(s) : "", rCat = r ? getCat(r) : "";
    if (rCat === "receivable") return "إقراض";
    if (sCat === "receivable" && rCat === "liquid") return "تسوية";
    if (sCat === "payable" && rCat !== "payable") return "اقتراض";
    if (sCat === "liquid" && rCat === "payable") return "تسوية";
    if (r === "أمانات" || s === "أمانات") return "أمانة";
    if (rCat === "expense") return "مصروف";
    if (sCat === "income") return "دخل";
    if (!s && r && rCat === "liquid") return "دخل";
    if (s && !r) return "مصروف";
    if (rCat === "trade" || sCat === "trade") return "شراء عملة-تجارة";
    if (learn[s + ">" + r]) return learn[s + ">" + r];
    return "تحويل";
  }

  function toggleBox(el, on) { if (el) el.classList.toggle("hidden", !on); }

  function updateAutoTypeBadge() {
    const t = $("tx-type"), lbl = $("tx-inferred-label"), wrap = $("tx-manual-type-wrap");
    if (!t) return;
    if (lbl) lbl.textContent = t.value;
    if (wrap) wrap.classList.toggle("hidden", !manualTypeMode);
    if ($("tx-toggle-type-btn")) $("tx-toggle-type-btn").textContent = manualTypeMode ? "إخفاء" : "تغيير";
  }

  function checkTxConflict() {
    const box = $("tx-conflict-box");
    if (!box || !global.MaliEngine || typeof global.MaliEngine.detectTransactionConflict !== "function") return;
    const t = $("tx-type") ? $("tx-type").value : "";
    const s = $("tx-sent-acc") ? $("tx-sent-acc").value : "";
    const r = $("tx-rec-acc") ? $("tx-rec-acc").value : "";
    const conflict = global.MaliEngine.detectTransactionConflict(t, s, r);
    if (!conflict) { box.classList.add("hidden"); return; }
    $("tx-conflict-msg").textContent = conflict.message;
    const b1 = $("tx-conflict-fix-type"), b2 = $("tx-conflict-fix-acc");
    b1.textContent = "(1) " + conflict.fixTypeLabel;
    b1.onclick = () => {
      $("tx-type").value = conflict.suggestedType;
      manualTypeMode = false;
      updateAutoTypeBadge(); layoutTxForm(); checkTxConflict();
    };
    b2.textContent = "(2) " + conflict.fixAccountLabel;
    b2.onclick = () => {
      const res = global.MaliEngine.renameOrReclassifyAccount(conflict.targetAccount, { Category: conflict.suggestedAccCategory });
      if (res.ok) { if (typeof showToast === "function") showToast(`تم تحديث تصنيف «${conflict.targetAccount}»`); checkTxConflict(); }
    };
    box.classList.remove("hidden");
  }

  function layoutTxForm() {
    const t = $("tx-type");
    if (!t) return;
    const needPerson = NEEDS_PERSON.includes(t.value);
    toggleBox($("tx-person-box"), needPerson);
    toggleBox($("tx-due-box"), needPerson);
  }

  function refreshTxModal() {
    const t = $("tx-type");
    if (!t) return;
    const isEdit = !!($("tx-edit-id") && $("tx-edit-id").value);
    manualTypeMode = isEdit;
    if (!isEdit) {
      t.value = inferTxType();
      const def = defaultCur();
      if ($("tx-sent-cur")) $("tx-sent-cur").value = def;
      if ($("tx-rec-cur")) $("tx-rec-cur").value = def;
    }
    fillAllCurrencySelects(!isEdit);
    updateAutoTypeBadge(); layoutTxForm(); checkTxConflict();
  }

  function initTxSmartForm() {
    const t = $("tx-type");
    if (!t) return;
    [...t.options].forEach(o => { if (o.value.includes("أليكسبراس")) o.remove(); });
    if ($("tx-desc")) $("tx-desc").removeAttribute("required");
    if ($("tx-toggle-type-btn")) {
      $("tx-toggle-type-btn").addEventListener("click", () => { manualTypeMode = !manualTypeMode; updateAutoTypeBadge(); });
    }
    t.addEventListener("change", () => {
      manualTypeMode = true;
      if ($("tx-sent-acc") && $("tx-rec-acc")) {
        learn[$("tx-sent-acc").value + ">" + $("tx-rec-acc").value] = t.value;
        localStorage.setItem(LK, JSON.stringify(learn));
      }
      updateAutoTypeBadge(); layoutTxForm(); checkTxConflict();
    });
    ["tx-sent-acc", "tx-rec-acc"].forEach(i => {
      if ($(i)) $(i).addEventListener("change", () => { if (!manualTypeMode) t.value = inferTxType(); updateAutoTypeBadge(); layoutTxForm(); checkTxConflict(); });
    });
    ["tx-sent-amt", "tx-rec-amt"].forEach(i => {
      if ($(i)) $(i).addEventListener("input", () => { if (!manualTypeMode) t.value = inferTxType(); updateAutoTypeBadge(); layoutTxForm(); });
    });
    if ($("tx-form")) {
      $("tx-form").addEventListener("submit", () => {
        if ($("tx-desc") && !$("tx-desc").value.trim()) {
          const p = $("tx-person") ? $("tx-person").value.trim() : "";
          $("tx-desc").value = t.value + (p ? " - " + p : "");
        }
      }, true);
    }
    const origOpen = global.openModal;
    if (typeof origOpen === "function") {
      global.openModal = function () { const r = origOpen.apply(this, arguments); setTimeout(refreshTxModal, 20); return r; };
    }
    const origEdit = global.openEditTransaction;
    if (typeof origEdit === "function") {
      global.openEditTransaction = function () {
        fillAllCurrencySelects(false);
        const r = origEdit.apply(this, arguments);
        setTimeout(() => { manualTypeMode = true; updateAutoTypeBadge(); layoutTxForm(); checkTxConflict(); }, 20);
        return r;
      };
    }
  }

  function openFixDeficitAsDebt(accName, cur, amount) {
    if (typeof closeLiquidityModal === "function") closeLiquidityModal();
    if (typeof openModal === "function") openModal();
    setTimeout(() => {
      const payAcc = (state.accounts || []).find(a => getCat(a.Name) === "payable");
      if (payAcc && $("tx-sent-acc")) $("tx-sent-acc").value = payAcc.Name;
      if ($("tx-rec-acc")) $("tx-rec-acc").value = accName;
      if ($("tx-sent-cur")) $("tx-sent-cur").value = cur;
      if ($("tx-rec-cur")) $("tx-rec-cur").value = cur;
      if ($("tx-sent-amt")) $("tx-sent-amt").value = amount;
      if ($("tx-rec-amt")) $("tx-rec-amt").value = amount;
      if ($("tx-type")) $("tx-type").value = "اقتراض";
      if ($("tx-desc")) $("tx-desc").value = `تغطية عجز ${accName} (دين علينا)`;
      manualTypeMode = true;
      updateAutoTypeBadge(); layoutTxForm(); checkTxConflict();
    }, 40);
  }

  function openFixDeficitAsOpening(accName, cur, amount) {
    if (typeof openAccountTransactionsModal === "function") openAccountTransactionsModal(accName, cur);
    setTimeout(() => {
      const panel = $("quick-fix-panel");
      if (panel) panel.classList.remove("hidden");
      if ($("qf-mode")) $("qf-mode").value = "IN";
      if ($("qf-amt")) $("qf-amt").value = amount;
      if ($("qf-desc")) $("qf-desc").value = "رصيد افتتاحي لتصحيح السيولة";
    }, 30);
  }

  function setDebtFilter(mode, shouldScroll = false) {
    debtFilterMode = (mode === "receivable" || mode === "payable") ? mode : "all";
    const engine = getCurrentEngine();
    if (typeof global.renderPeople === "function") global.renderPeople(engine.peopleMap || {});

    if (shouldScroll) {
      setTimeout(() => {
        const targetId = debtFilterMode === "receivable"
          ? "debts-receivable-card"
          : (debtFilterMode === "payable" ? "debts-payable-card" : "debts-accounts-breakdown");
        const el = $(targetId) || $("debts-accounts-breakdown");
        if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 40);
    }
  }

  function toggleZeroedDebts() {
    hideZeroedDebts = !hideZeroedDebts;
    const engine = getCurrentEngine();
    if (typeof global.renderPeople === "function") global.renderPeople(engine.peopleMap || {});
  }

  function focusDebtsSection(mode) {
    if (typeof global.switchTab === "function") global.switchTab("people");
    setDebtFilter(mode, true);
  }

  function openPersonTransactions(personName) {
    const clean = String(personName || "").trim();
    if (!clean) return;
    activePersonTxFilter = clean;
    if ($("tx-search")) $("tx-search").value = clean;
    if ($("tx-filter-type")) $("tx-filter-type").value = "";
    if (typeof global.switchTab === "function") global.switchTab("transactions");
    if (typeof global.renderAll === "function") global.renderAll();
  }

  function clearPersonTxFilter() {
    activePersonTxFilter = "";
    if ($("tx-search")) $("tx-search").value = "";
    if (typeof global.renderAll === "function") global.renderAll();
  }

  function addTxForFilteredPerson() {
    const targetPerson = activePersonTxFilter || ($("tx-search") ? $("tx-search").value.trim() : "");
    if (typeof global.openModal === "function") global.openModal();
    setTimeout(() => {
      if (targetPerson && $("tx-person")) {
        $("tx-person").value = targetPerson;
        if ($("tx-type") && !NEEDS_PERSON.includes($("tx-type").value)) {
          $("tx-type").value = "إقراض";
          const recAcc = (state.accounts || []).find(a => getCat(a.Name) === "receivable");
          if (recAcc && $("tx-rec-acc")) $("tx-rec-acc").value = recAcc.Name;
        }
        manualTypeMode = true;
        updateAutoTypeBadge();
        layoutTxForm();
        checkTxConflict();
      }
    }, 40);
  }

  function phoneOf(name) {
    const c = (state.peopleContacts || []).find(x => String(x.Name || "").trim() === String(name || "").trim());
    let p = String((c && c.Phone) || "").replace(/[^\d+]/g, "");
    if (p.startsWith("+")) p = p.slice(1);
    else if (p.startsWith("00")) p = p.slice(2);
    else if (p.startsWith("0")) p = "213" + p.slice(1);
    return p;
  }

  function copyTextFallback(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).catch(() => {}); return; }
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    ta.remove();
  }

  function shareStatementWhatsApp(targetName) {
    const target = String(targetName || "").trim();
    if (!target) return;
    const text = global.MaliEngine && typeof global.MaliEngine.buildCustomerStatementText === "function"
      ? global.MaliEngine.buildCustomerStatementText(target, getCurrentEngine()) : ("كشف حساب: " + target);
    copyTextFallback(text);
    const phone = phoneOf(target);
    window.open(phone ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
    if (typeof showToast === "function") showToast("تم نسخ كشف الحساب وفتح واتساب");
  }

  function openCategoriesHelpModal() {
    const modal = $("categories-help-modal"), body = $("categories-help-body");
    if (!modal || !body) return;
    const cats = (global.MaliEngine && global.MaliEngine.ACCOUNT_CATEGORIES) || [];
    body.innerHTML = cats.map(c => `
      <div class="p-3.5 rounded-xl border ${c.badgeClass} space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <div class="font-extrabold text-sm">${esc(c.label)}</div>
          <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white/80">${esc(c.shortLabel)}</span>
        </div>
        <p class="text-xs leading-relaxed">${esc(c.summary)}</p>
        <div class="text-[11px] font-bold">كيف يؤثر؟ <span class="font-normal">${esc(c.impact)}</span></div>
        <div class="text-[11px]"><strong>أمثلة:</strong> ${esc(c.examples)}</div>
      </div>`).join("");
    modal.classList.remove("hidden");
    if (global.lucide) lucide.createIcons();
  }
  function closeCategoriesHelpModal() { if ($("categories-help-modal")) $("categories-help-modal").classList.add("hidden"); }

  function openEditAccountModal(accName) {
    const clean = String(accName || "").trim();
    const acc = (state.accounts || []).find(a => a && String(a.Name).trim() === clean) || { Name: clean, Category: getCat(clean), DefaultCur: defaultCur() };
    fillAllCurrencySelects(false);
    $("edit-acc-old-name").value = clean;
    $("edit-acc-name").value = acc.Name || clean;
    const catVal = getCat(acc.Name || clean);
    $("edit-acc-cat").value = ["liquid", "asset", "trade", "receivable", "payable", "expense"].includes(catVal) ? catVal : "liquid";
    if ($("edit-acc-cur")) $("edit-acc-cur").value = acc.DefaultCur || defaultCur();
    $("edit-account-modal").classList.remove("hidden");
    if (global.lucide) lucide.createIcons();
  }
  function closeEditAccountModal() { if ($("edit-account-modal")) $("edit-account-modal").classList.add("hidden"); }

  function saveEditAccount(e) {
    e.preventDefault();
    if (!global.MaliEngine) return;
    const res = global.MaliEngine.renameOrReclassifyAccount($("edit-acc-old-name").value, {
      Name: $("edit-acc-name").value.trim(), Category: $("edit-acc-cat").value, DefaultCur: $("edit-acc-cur").value
    });
    if (!res.ok) { if (typeof showToast === "function") showToast(res.error || "تعذر التحديث"); return; }
    closeEditAccountModal();
    if (typeof showToast === "function") showToast("تم تحديث الحساب وإعادة الحساب");
  }

  function getExpenseOptionsHtml(selectedVal) {
    const expenseAccs = (state.accounts || []).filter(a => getCat(a.Name) === "expense");
    const list = expenseAccs.length ? expenseAccs : [{ Name: "مصاريف" }];
    return list.map(a => `<option value="${esc(a.Name)}"${a.Name === selectedVal ? " selected" : ""}>${esc(a.Name)}</option>`).join("");
  }

  function createAuditLineElement(idx, rowObj, isShortage) {
    const item = auditRenderList[idx];
    const row = document.createElement("div");
    row.className = "grid grid-cols-1 sm:grid-cols-12 gap-2 audit-line-row";

    const descInp = document.createElement("input");
    descInp.type = "text";
    descInp.value = rowObj.desc || "";
    descInp.placeholder = isShortage
      ? "اكتب أين ذهب المبلغ: نقل، أكل، مشتريات..."
      : "اكتب مصدر الزيادة: مبيعات، عمولة، هدية...";
    descInp.className = "sm:col-span-5 px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg";
    descInp.addEventListener("input", () => MaliAuditUI.onLineFieldInput(idx, rowObj, "desc", descInp.value));

    const amtInp = document.createElement("input");
    amtInp.type = "number";
    amtInp.step = "0.01";
    amtInp.value = rowObj.amount !== undefined && rowObj.amount !== null ? String(rowObj.amount) : "";
    amtInp.placeholder = "المبلغ";
    amtInp.className = "sm:col-span-3 px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg tabular-nums";
    amtInp.addEventListener("input", () => MaliAuditUI.onLineFieldInput(idx, rowObj, "amount", amtInp.value));

    row.appendChild(descInp);
    row.appendChild(amtInp);

    if (isShortage) {
      const sel = document.createElement("select");
      sel.className = "sm:col-span-3 px-2 py-2 text-xs bg-white border border-slate-200 rounded-lg";
      sel.innerHTML = getExpenseOptionsHtml(rowObj.targetAccount || "مصاريف");
      sel.addEventListener("change", () => MaliAuditUI.onLineFieldInput(idx, rowObj, "targetAccount", sel.value));
      row.appendChild(sel);
    } else {
      const tag = document.createElement("div");
      tag.className = "sm:col-span-3 text-[11px] text-emerald-700 self-center font-bold px-2";
      tag.textContent = "إضافة دخل (" + item.currency + ")";
      row.appendChild(tag);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "sm:col-span-1 text-rose-600 font-bold text-xs px-2 py-1";
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", () => MaliAuditUI.removeLineByObj(idx, rowObj, row));
    row.appendChild(delBtn);

    rowObj._el = row;
    return row;
  }

  function reconcileAuditLinesDom(idx) {
    const it = auditRenderList[idx];
    const linesHost = $(`audit-lines-${idx}`);
    if (!it || !linesHost) return;
    const k = it.account + "|" + it.currency;
    const draft = auditDrafts[k];
    if (!draft || !draft.itemized || !Array.isArray(draft.lines)) return;

    const actualNum = Number(draft.actual);
    if (isNaN(actualNum)) return;
    const diff = round2Audit(actualNum - it.bookBalance);
    const absDiff = Math.abs(diff);

    const linesSum = round2Audit(draft.lines.reduce((s, l) => {
      const a = Number(l.amount);
      return s + (a > 0 ? a : 0);
    }, 0));
    const remaining = round2Audit(absDiff - linesSum);

    if (remaining <= 0.005) {
      const hasPositive = draft.lines.some(l => Number(l.amount) > 0);
      for (let i = draft.lines.length - 1; i >= 0; i--) {
        const ln = draft.lines[i];
        if ((Number(ln.amount) || 0) <= 0) {
          if (hasPositive || draft.lines.length > 1) {
            if (ln._el && ln._el.parentNode) ln._el.parentNode.removeChild(ln._el);
            draft.lines.splice(i, 1);
          }
        }
      }
    } else {
      let emptySeen = 0;
      for (let i = 0; i < draft.lines.length; i++) {
        if ((Number(draft.lines[i].amount) || 0) <= 0) emptySeen++;
      }
      if (emptySeen > 1) {
        for (let i = draft.lines.length - 1; i >= 0 && emptySeen > 1; i--) {
          const ln = draft.lines[i];
          if ((Number(ln.amount) || 0) <= 0) {
            if (ln._el && ln._el.parentNode) ln._el.parentNode.removeChild(ln._el);
            draft.lines.splice(i, 1);
            emptySeen--;
          }
        }
      }
      const hasOpenEmpty = draft.lines.some(l => (Number(l.amount) || 0) <= 0);
      if (!hasOpenEmpty && draft.lines.length < 25) {
        const newLn = { desc: "", amount: "", targetAccount: "مصاريف" };
        draft.lines.push(newLn);
        linesHost.appendChild(createAuditLineElement(idx, newLn, diff < 0));
      }
    }

    persistAuditDrafts();
  }

  function updateAuditCardIndicatorsOnly(idx) {
    const it = auditRenderList[idx];
    if (!it) return;
    const k = it.account + "|" + it.currency;
    const draft = auditDrafts[k] || { actual: "", itemized: false, lines: [] };
    const hasInput = draft.actual !== "" && !isNaN(Number(draft.actual));
    const actualNum = hasInput ? Number(draft.actual) : it.bookBalance;
    const diff = round2Audit(actualNum - it.bookBalance);
    const absDiff = Math.abs(diff);

    const statusEl = $(`audit-status-${idx}`);
    if (statusEl) {
      if (!hasInput) {
        statusEl.className = "text-xs font-bold text-slate-400";
        statusEl.textContent = "أدخل الرصيد الفعلي الموجود لديك الآن";
      } else if (absDiff <= 0.001) {
        statusEl.className = "inline-block px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-extrabold";
        statusEl.textContent = "مطابق 100% ✓";
      } else if (diff < 0) {
        statusEl.className = "inline-block px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 text-xs font-extrabold";
        statusEl.textContent = `نقص (مصروفات غير مسجلة): ${fmt(absDiff)} ${it.currency}`;
      } else {
        statusEl.className = "inline-block px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 text-xs font-extrabold";
        statusEl.textContent = `زيادة (دخل غير مسجل): +${fmt(absDiff)} ${it.currency}`;
      }
    }

    const actWrap = $(`audit-actions-${idx}`), lumpBtn = $(`audit-lump-${idx}`);
    if (actWrap) actWrap.classList.toggle("hidden", !(hasInput && absDiff > 0.001));
    if (lumpBtn && hasInput && absDiff > 0.001) {
      lumpBtn.className = `px-3.5 py-2 ${diff < 0 ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"} text-white text-xs font-bold rounded-xl transition`;
      lumpBtn.textContent = diff < 0
        ? `تسجيل الفرق (${fmt(absDiff)}) كمصاريف الشهر`
        : `تسجيل الفرق (+${fmt(absDiff)}) كدخل عام`;
    }

    const drawerEl = $(`audit-drawer-${idx}`);
    if (drawerEl) {
      const showDrawer = Boolean(hasInput && absDiff > 0.001 && draft.itemized);
      drawerEl.classList.toggle("hidden", !showDrawer);
      if (showDrawer) {
        const linesSum = round2Audit((draft.lines || []).reduce((s, l) => s + ((Number(l.amount) > 0) ? Number(l.amount) : 0), 0));
        const rem = round2Audit(absDiff - linesSum);
        const totSpan = $(`audit-tot-diff-${idx}`), remSpan = $(`audit-rem-${idx}`);
        if (totSpan) totSpan.textContent = `توزيع الفرق (${fmt(absDiff)} ${it.currency})`;
        if (remSpan) {
          if (Math.abs(rem) <= 0.005) {
            remSpan.className = "font-extrabold text-emerald-700";
            remSpan.textContent = "المتبقي للتوزيع: 0.00 (مكتمل 100% ✓)";
          } else if (rem < 0) {
            remSpan.className = "font-extrabold text-rose-700";
            remSpan.textContent = `تجاوزت الفرق بـ ${fmt(Math.abs(rem))} ${it.currency}`;
          } else {
            remSpan.className = "font-bold text-amber-700";
            remSpan.textContent = `المتبقي للتوزيع: ${fmt(rem)} ${it.currency}`;
          }
        }
      }
    }
  }

  function renderAuditLinesList(idx) {
    const it = auditRenderList[idx], linesHost = $(`audit-lines-${idx}`);
    if (!it || !linesHost) return;
    const k = it.account + "|" + it.currency, draft = auditDrafts[k] || { actual: "", itemized: false, lines: [] };
    const actualNum = draft.actual !== "" && !isNaN(Number(draft.actual)) ? Number(draft.actual) : it.bookBalance;
    const diff = round2Audit(actualNum - it.bookBalance);
    linesHost.innerHTML = "";
    (draft.lines || []).forEach(rowObj => linesHost.appendChild(createAuditLineElement(idx, rowObj, diff < 0)));
  }

  function renderAuditTab() {
    const host = $("audit-rows-host");
    if (!host || !global.MaliEngine) return;
    const cfg = global.MaliEngine.getAuditConfig();
    if ($("audit-rem-enabled")) $("audit-rem-enabled").checked = cfg.enabled;
    if ($("audit-rem-days")) $("audit-rem-days").value = cfg.intervalDays;
    if ($("audit-rem-next")) $("audit-rem-next").value = cfg.nextAuditDate;
    if ($("audit-last-label")) $("audit-last-label").textContent = cfg.lastAuditDate || "لم يُنفذ جرد بعد";

    auditRenderList = global.MaliEngine.buildReconciliationItems(getCurrentEngine());
    if (auditRenderList.length === 0) {
      host.innerHTML = '<div class="bg-white rounded-2xl p-6 border border-slate-200 text-center text-xs text-slate-400">لا توجد حسابات سيولة مسجلة.</div>';
      return;
    }

    host.innerHTML = auditRenderList.map((it, idx) => {
      const k = it.account + "|" + it.currency, draft = auditDrafts[k] || { actual: "", itemized: false, lines: [] };
      return `
        <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3" id="audit-card-${idx}">
          <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
            <div class="md:col-span-4">
              <div class="font-extrabold text-slate-900">${esc(it.account)} <span class="text-xs text-slate-500">(${esc(it.currency)})</span></div>
              <div class="text-xs text-slate-500 mt-0.5">الرصيد المسجل في النظام: <strong class="text-slate-800 tabular-nums">${fmt(it.bookBalance)} ${esc(it.currency)}</strong></div>
            </div>
            <div class="md:col-span-4">
              <label class="block text-[11px] font-bold text-slate-600 mb-1">الرصيد الفعلي الموجود الآن:</label>
              <input type="number" step="0.01" id="audit-actual-${idx}" value="${esc(draft.actual)}" oninput="MaliAuditUI.onActualChange(${idx}, this.value)" placeholder="${it.bookBalance}" class="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl tabular-nums font-bold">
            </div>
            <div class="md:col-span-4 text-left md:text-right"><span id="audit-status-${idx}" class="text-xs font-bold text-slate-400">أدخل الرصيد الفعلي الموجود لديك الآن</span></div>
          </div>

          <div id="audit-actions-${idx}" class="hidden pt-2 border-t border-slate-100 flex flex-wrap gap-2">
            <button type="button" id="audit-lump-${idx}" onclick="MaliAuditUI.applyLumpSum(${idx})" class="px-3.5 py-2 bg-rose-600 text-white text-xs font-bold rounded-xl transition"></button>
            <button type="button" id="audit-toggle-item-${idx}" onclick="MaliAuditUI.toggleItemize(${idx})" class="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold rounded-xl transition">${draft.itemized ? "إخفاء التفصيل" : "تفصيل الفرق على بنود (نقل، أكل، مشتريات...)"}</button>
          </div>

          <div id="audit-drawer-${idx}" class="hidden p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div class="flex items-center justify-between text-xs"><span id="audit-tot-diff-${idx}" class="font-extrabold text-slate-800"></span><span id="audit-rem-${idx}" class="font-bold"></span></div>
            <div id="audit-lines-${idx}" class="space-y-2"></div>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" onclick="MaliAuditUI.addLine(${idx})" class="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 text-xs font-bold rounded-lg">+ إضافة بند</button>
              <button type="button" onclick="MaliAuditUI.applyItemized(${idx})" class="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg mr-auto">اعتماد وتوليد البنود</button>
            </div>
          </div>
        </div>`;
    }).join("");

    auditRenderList.forEach((_, idx) => {
      updateAuditCardIndicatorsOnly(idx);
      const it = auditRenderList[idx], draft = auditDrafts[it.account + "|" + it.currency];
      if (draft && draft.itemized) {
        renderAuditLinesList(idx);
        reconcileAuditLinesDom(idx);
        updateAuditCardIndicatorsOnly(idx);
      }
    });
  }

  global.MaliAuditUI = {
    onActualChange(idx, val) {
      const it = auditRenderList[idx];
      if (!it) return;
      const k = it.account + "|" + it.currency;
      if (!auditDrafts[k]) auditDrafts[k] = { actual: "", itemized: false, lines: [] };
      auditDrafts[k].actual = val;
      persistAuditDrafts();
      if (auditDrafts[k].itemized) reconcileAuditLinesDom(idx);
      updateAuditCardIndicatorsOnly(idx);
    },
    toggleItemize(idx) {
      const it = auditRenderList[idx];
      if (!it) return;
      const k = it.account + "|" + it.currency;
      if (!auditDrafts[k]) auditDrafts[k] = { actual: "", itemized: false, lines: [] };
      const draft = auditDrafts[k];
      draft.itemized = !draft.itemized;
      if (draft.itemized && (!draft.lines || draft.lines.length === 0)) {
        draft.lines = [{ desc: "", amount: "", targetAccount: "مصاريف" }];
      }
      persistAuditDrafts();
      if ($("audit-toggle-item-" + idx)) $("audit-toggle-item-" + idx).textContent = draft.itemized ? "إخفاء التفصيل" : "تفصيل الفرق على بنود (نقل، أكل، مشتريات...)";
      renderAuditLinesList(idx);
      if (draft.itemized) reconcileAuditLinesDom(idx);
      updateAuditCardIndicatorsOnly(idx);
    },
    onLineFieldInput(idx, rowObj, field, val) {
      const it = auditRenderList[idx];
      if (!it || !rowObj) return;
      rowObj[field] = val;
      if (field === "amount") reconcileAuditLinesDom(idx);
      else persistAuditDrafts();
      updateAuditCardIndicatorsOnly(idx);
    },
    addLine(idx) {
      const it = auditRenderList[idx];
      if (!it) return;
      const k = it.account + "|" + it.currency;
      if (!auditDrafts[k]) auditDrafts[k] = { actual: "", itemized: true, lines: [] };
      const draft = auditDrafts[k], newLn = { desc: "", amount: "", targetAccount: "مصاريف" };
      draft.lines.push(newLn);
      persistAuditDrafts();
      const actualNum = Number(draft.actual), diff = isNaN(actualNum) ? -1 : actualNum - it.bookBalance;
      const linesHost = $(`audit-lines-${idx}`);
      if (linesHost) linesHost.appendChild(createAuditLineElement(idx, newLn, diff < 0));
    },
    removeLineByObj(idx, rowObj, rowEl) {
      const it = auditRenderList[idx];
      if (!it) return;
      const k = it.account + "|" + it.currency, draft = auditDrafts[k];
      if (!draft || !draft.lines) return;
      const pos = draft.lines.indexOf(rowObj);
      if (pos > -1) draft.lines.splice(pos, 1);
      if (rowEl && rowEl.parentNode) rowEl.parentNode.removeChild(rowEl);
      if (draft.lines.length === 0) {
        const blank = { desc: "", amount: "", targetAccount: "مصاريف" };
        draft.lines.push(blank);
        const actualNum = Number(draft.actual), diff = isNaN(actualNum) ? -1 : actualNum - it.bookBalance;
        const linesHost = $(`audit-lines-${idx}`);
        if (linesHost) linesHost.appendChild(createAuditLineElement(idx, blank, diff < 0));
      }
      persistAuditDrafts();
      updateAuditCardIndicatorsOnly(idx);
    },
    applyLumpSum(idx) {
      const it = auditRenderList[idx];
      if (!it || !global.MaliEngine) return;
      const k = it.account + "|" + it.currency, draft = auditDrafts[k];
      if (!draft || draft.actual === "") return;
      const diff = round2Audit(Number(draft.actual) - it.bookBalance);
      const res = global.MaliEngine.applyReconciliationEntries([{ account: it.account, currency: it.currency, diff }]);
      if (res.ok) {
        delete auditDrafts[k];
        persistAuditDrafts();
        if (typeof showToast === "function") showToast(`تمت تسوية ${it.account} وتطابق الرصيد 100%`);
        renderAuditTab();
      }
    },
    applyItemized(idx) {
      const it = auditRenderList[idx];
      if (!it || !global.MaliEngine) return;
      const k = it.account + "|" + it.currency, draft = auditDrafts[k];
      if (!draft || draft.actual === "") return;
      const diff = round2Audit(Number(draft.actual) - it.bookBalance), absDiff = Math.abs(diff);

      const validLines = (draft.lines || [])
        .filter(l => Number(l.amount) > 0)
        .map(l => ({
          desc: String(l.desc || "").trim() || (diff < 0 ? "مصروف غير مفصل (جرد سريع)" : "دخل غير مفصل (جرد سريع)"),
          amount: round2Audit(Number(l.amount)),
          targetAccount: l.targetAccount || "مصاريف"
        }));

      if (validLines.length === 0) {
        if (typeof showToast === "function") showToast("أدخل مبلغاً لبند واحد على الأقل");
        return;
      }

      const linesSum = round2Audit(validLines.reduce((s, l) => s + l.amount, 0));
      if (linesSum > absDiff + 0.01) {
        if (typeof showToast === "function") showToast(`مجموع البنود (${fmt(linesSum)}) يتجاوز الفرق الفعلي (${fmt(absDiff)})`);
        return;
      }

      const rem = round2Audit(absDiff - linesSum);
      if (rem > 0.01) {
        if (!confirm(`تبقّى مبلغ ${fmt(rem)} ${it.currency} غير موزّع. هل تريد تسجيله تلقائياً كبند «${diff < 0 ? "مصاريف عامة (جرد سريع)" : "دخل عام (جرد سريع)"}» لمطابقة الرصيد الفعلي 100%؟`)) {
          return;
        }
        validLines.push({
          desc: diff < 0 ? "مصاريف عامة (جرد سريع)" : "دخل عام (جرد سريع)",
          amount: rem,
          targetAccount: "مصاريف"
        });
      }

      const res = global.MaliEngine.applyReconciliationEntries([{ account: it.account, currency: it.currency, diff, lines: validLines }]);
      if (res.ok) {
        delete auditDrafts[k];
        persistAuditDrafts();
        if (typeof showToast === "function") showToast(`تم حفظ ${res.count} بند وتطابق الرصيد 100%`);
        renderAuditTab();
      }
    },
    saveSettings(e) {
      e.preventDefault();
      if (!global.MaliEngine) return;
      global.MaliEngine.saveAuditConfig({
        enabled: $("audit-rem-enabled").checked,
        intervalDays: parseInt($("audit-rem-days").value, 10) || 14,
        nextAuditDate: $("audit-rem-next").value
      });
      if (typeof showToast === "function") showToast("تم حفظ إعدادات التذكير الدوري بالجرد");
      if (typeof renderAll === "function") renderAll();
    }
  };

  /* ---- صفحة الأداء والتوفير ---- */
  function renderPerformanceTab(engine) {
    const perf = (engine && engine.performanceReport) || {};
    const inc = perf.currentIncomeDA || 0, exp = perf.currentExpenseDA || 0, sav = perf.currentSavingsDA || 0, rate = perf.currentSavingsRatePct || 0;
    if ($("perf-inc")) $("perf-inc").textContent = `${fmt(inc)} دج`;
    if ($("perf-exp")) $("perf-exp").textContent = `${fmt(exp)} دج`;
    if ($("perf-sav")) {
      $("perf-sav").textContent = `${sav >= 0 ? "+" : ""}${fmt(sav)} دج`;
      $("perf-sav").className = `text-xl font-black mt-1 tabular-nums ${sav >= 0 ? "text-emerald-600" : "text-rose-600"}`;
    }
    if ($("perf-rate-badge")) {
      $("perf-rate-badge").textContent = `نسبة التوفير: ${rate}%`;
      $("perf-rate-badge").className = `px-3 py-1 rounded-full text-xs font-extrabold ${rate >= 20 ? "bg-emerald-100 text-emerald-800" : (rate >= 0 ? "bg-amber-100 text-amber-800" : "bg-rose-100 text-rose-800")}`;
    }
    if ($("perf-savings-bar")) $("perf-savings-bar").style.width = Math.max(0, Math.min(100, rate)) + "%";

    const alertBox = $("perf-overspend-alert");
    if (alertBox) {
      if (perf.isOverspending) {
        alertBox.className = "p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-bold";
        alertBox.textContent = `⚠️ تنبيه: مصاريف هذا الشهر (${fmt(exp)} دج) تجاوزت متوسط الأشهر السابقة (${fmt(perf.previousMonthsAvgExpenseDA)} دج) بنسبة +${perf.overspendPct}%!`;
      } else if (perf.previousMonthsAvgExpenseDA > 0) {
        alertBox.className = "p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-bold";
        alertBox.textContent = `✅ ممتاز: مصاريف هذا الشهر ضمن أو أقل من متوسط الأشهر السابقة (${fmt(perf.previousMonthsAvgExpenseDA)} دج).`;
      } else {
        alertBox.className = "p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600";
        alertBox.textContent = "سيظهر هنا تنبيه ذكي لمقارنة مصاريفك مع متوسط الأشهر السابقة فور تراكم بيانات شهرين فأكثر.";
      }
    }

    const topHost = $("perf-top-expenses");
    if (topHost) {
      const items = perf.topExpenses || [];
      topHost.innerHTML = items.length
        ? items.map(it => `<div class="space-y-1"><div class="flex items-center justify-between text-xs"><span class="font-bold text-slate-800">${esc(it.label)}</span><span class="font-extrabold tabular-nums text-slate-900">${fmt(it.amountDA)} دج <span class="text-slate-400">(${it.sharePct}%)</span></span></div><div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden"><div class="h-full bg-indigo-500 rounded-full" style="width:${Math.min(100, it.sharePct)}%"></div></div></div>`).join("")
        : '<p class="text-xs text-slate-400 text-center py-6">لا توجد مصاريف مؤكدة خلال هذا الشهر.</p>';
    }

    if ($("perf-trade-profit")) $("perf-trade-profit").textContent = `${fmt(engine.totalTradeProfitDA || 0)} دج`;
    if ($("perf-fx-profit")) $("perf-fx-profit").textContent = `${fmt(engine.totalFxGainDA || 0)} دج`;
    if ($("perf-trade-stock")) $("perf-trade-stock").textContent = `${fmt(engine.totalTradeCostDA || 0)} دج`;

    const chartHost = $("perf-monthly-chart");
    if (chartHost) {
      const series = (perf.monthlySeries || []).slice(-6);
      if (series.length === 0) chartHost.innerHTML = '<p class="col-span-full text-xs text-slate-400 text-center py-8">لا توجد بيانات شهرية كافية بعد.</p>';
      else {
        const maxVal = Math.max(1, ...series.map(m => Math.max(m.incomeDA, m.expensesDA, m.liquidDA)));
        chartHost.innerHTML = series.map(m => `
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-100 space-y-2">
            <div class="flex items-center justify-between text-xs font-extrabold text-slate-800"><span>شهر ${esc(m.month)}</span><span class="tabular-nums text-indigo-700">السيولة: ${fmt(m.liquidDA)} دج</span></div>
            <div class="space-y-1 text-[11px]">
              <div class="flex items-center gap-2"><span class="w-14 text-emerald-700 font-bold">الدخل</span><div class="flex-1 h-2 bg-white rounded-full overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width:${Math.round((m.incomeDA / maxVal) * 100)}%"></div></div><span class="w-24 text-left tabular-nums font-bold">${fmt(m.incomeDA)}</span></div>
              <div class="flex items-center gap-2"><span class="w-14 text-rose-700 font-bold">المصروف</span><div class="flex-1 h-2 bg-white rounded-full overflow-hidden"><div class="h-full bg-rose-500 rounded-full" style="width:${Math.round((m.expensesDA / maxVal) * 100)}%"></div></div><span class="w-24 text-left tabular-nums font-bold">${fmt(m.expensesDA)}</span></div>
              <div class="flex items-center gap-2"><span class="w-14 text-indigo-700 font-bold">السيولة</span><div class="flex-1 h-2 bg-white rounded-full overflow-hidden"><div class="h-full bg-indigo-500 rounded-full" style="width:${Math.round((Math.max(0, m.liquidDA) / maxVal) * 100)}%"></div></div><span class="w-24 text-left tabular-nums font-bold">${fmt(m.liquidDA)}</span></div>
            </div>
          </div>`).join("");
      }
    }
  }

  function valuationBadgeHtml(t) {
    if (t.origin === "ACCRUAL" && !t.accrualConfirmed) return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-amber-100 text-amber-900 border border-amber-200">التزام مجدول بانتظار الدفع</span>';
    if (t.origin === "ACCRUAL_INCOME" && !t.accrualConfirmed) return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200">دخل منتظر بانتظار الاستلام</span>';
    if (t.valuationStatus === "PENDING_DEBT" || t.pendingReval) return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-rose-50 text-rose-700 border border-rose-200">معلّق بالدين</span>';
    if (t.valuationStatus === "RETROACTIVE_PAID") return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">' + esc(t.valuationLabel || "تم السداد وتحديث التكلفة") + '</span>';
    return '<span class="px-2 py-0.5 text-[11px] font-bold rounded-full bg-indigo-50 text-indigo-700">' + esc(t.valuationLabel || "مكتمل") + '</span>';
  }

  const origRenderDashboard = global.renderDashboard;
  global.renderDashboard = function (engine) {
    if (typeof origRenderDashboard === "function") origRenderDashboard(engine);
    const oldGrid = $("dash-liq-da") ? $("dash-liq-da").closest(".grid") : null;
    if (oldGrid) {
      oldGrid.classList.add("hidden");
      let g = $("dyn-liq");
      if (!g) { g = document.createElement("div"); g.id = "dyn-liq"; g.className = "grid grid-cols-1 sm:grid-cols-3 gap-4"; oldGrid.parentNode.insertBefore(g, oldGrid); }
      const list = currencies().map(c => ({ c, t: getLiquidityByCurrency(c, engine.balances).total })).filter(x => x.c === defaultCur() || x.c === "DA" || Math.abs(x.t) > 0.0001);
      g.innerHTML = list.map(x => `
        <button type="button" onclick="openLiquidityBreakdown('${esc(x.c)}')" class="text-right bg-white hover:border-indigo-300 rounded-2xl p-5 border border-slate-200 shadow-sm active:scale-[.98] transition">
          <div class="flex items-center justify-between mb-1.5"><span class="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">السيولة المتاحة (${esc(x.c)})</span><span class="text-[11px] text-slate-400">عرض الحسابات ←</span></div>
          <div class="text-3xl font-black tabular-nums ${x.t < 0 ? "text-rose-600" : "text-slate-900"}">${fmt(x.t)} <span class="text-base font-bold text-slate-500">${esc(x.c)}</span></div>
          <div class="text-[11px] text-slate-400 mt-1">الأموال الجاهزة في المحافظ والصناديق</div>
        </button>`).join("");
    }

    const defAlert = $("dash-deficit-alert"), deficits = (engine && engine.liquidDeficits) || [];
    if (defAlert) {
      if (deficits.length === 0) defAlert.classList.add("hidden");
      else {
        defAlert.classList.remove("hidden");
        defAlert.innerHTML = deficits.map(d => `
          <div class="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="space-y-1"><div class="font-extrabold text-rose-900 text-sm">⚠️ يوجد عجز / دين غير مسدد في «${esc(d.account)}» بقيمة ${fmt(d.deficitAmount)} ${esc(d.currency)}</div><p class="text-xs text-rose-800">اضغط لتسجيل مصدر المبلغ كـ (دين علينا) أو (رصيد افتتاحي) لتصحيح السيولة.</p></div>
            <div class="flex flex-wrap gap-2 shrink-0">
              <button type="button" onclick="MaliUI.openFixDeficitAsDebt('${esc(d.account).replace(/'/g, "\\'")}', '${esc(d.currency)}', ${d.deficitAmount})" class="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl">تسجيل كـ (دين علينا)</button>
              <button type="button" onclick="MaliUI.openFixDeficitAsOpening('${esc(d.account).replace(/'/g, "\\'")}', '${esc(d.currency)}', ${d.deficitAmount})" class="px-3 py-2 bg-white hover:bg-slate-50 text-rose-800 border border-rose-300 text-xs font-bold rounded-xl">إضافة رصيد افتتاحي</button>
            </div>
          </div>`).join("");
      }
    }

    if ($("dash-audit-alert") && global.MaliEngine) $("dash-audit-alert").classList.toggle("hidden", !global.MaliEngine.isAuditDue());

    // بطاقة الممتلكات والأصول (asset) + صافي الثروة الحقيقية
    if ($("dash-assets-total")) $("dash-assets-total").innerHTML = `${fmt(engine.totalAssetValueDA || 0)} <span class="text-xs font-bold">دج</span>`;
    if ($("dash-net-worth")) {
      const nw = engine.netWorthDA || 0;
      $("dash-net-worth").innerHTML = `${fmt(nw)} <span class="text-xs font-bold">دج</span>`;
      $("dash-net-worth").className = `text-base sm:text-lg font-black mt-1 tabular-nums ${nw < 0 ? "text-rose-600" : "text-emerald-700"}`;
    }

    if ($("dash-month-exp") && engine.monthlyExpenses) $("dash-month-exp").innerHTML = `${fmt(engine.monthlyExpenses.currentConfirmedDA)} <span class="text-xs font-bold">دج</span>`;
    if ($("dash-month-accrual") && engine.monthlyExpenses) $("dash-month-accrual").innerHTML = `${fmt(engine.monthlyExpenses.currentAccruedUnconfirmedDA)} <span class="text-xs font-bold">دج</span>`;
    if ($("dash-rec-summary") && engine.debtSummary) {
      const rMap = engine.debtSummary.totalReceivableByCur || {}, parts = Object.keys(rMap).filter(c => Math.abs(rMap[c]) > 0.001).map(c => `${fmt(rMap[c])} ${c}`);
      $("dash-rec-summary").textContent = parts.length ? parts.join(" • ") : "0.00 DA";
    }
    if ($("dash-pay-summary") && engine.debtSummary) {
      const pMap = engine.debtSummary.totalPayableByCur || {}, parts = Object.keys(pMap).filter(c => Math.abs(pMap[c]) > 0.001).map(c => `${fmt(pMap[c])} ${c}`);
      $("dash-pay-summary").textContent = parts.length ? parts.join(" • ") : "0.00 DA";
    }

    const miniEl = $("dash-accounts-mini");
    if (miniEl) {
      const balEntries = Object.entries(engine.balances).filter(([k, v]) => {
        const cat = getCat(k.split("|")[0]);
        return Math.abs(v) > 0.001 && cat !== "payable" && cat !== "expense" && cat !== "income";
      });
      miniEl.innerHTML = balEntries.length
        ? balEntries.map(([k, v]) => {
            const [acc, cur] = k.split("|"), meta = getCatMeta(getCat(acc)), costDA = engine.remainingCostDA[k] || 0;
            return `<button type="button" onclick="openAccountTransactionsModal('${esc(acc).replace(/'/g, "\\'")}', '${esc(cur)}')" class="text-right p-3 rounded-xl bg-slate-50 hover:bg-indigo-50/60 border border-slate-100 transition">
              <div class="flex items-center justify-between gap-1"><div class="text-xs font-bold text-slate-800 truncate">${esc(acc)}</div><span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.badgeClass}">${esc(meta.shortLabel)}</span></div>
              <div class="text-sm font-black mt-1 tabular-nums ${v < 0 ? "text-rose-600" : "text-slate-900"}">${fmt(v)} <span class="text-[11px] text-slate-400">${esc(cur)}</span></div>
              ${cur !== "DA" && Math.abs(costDA) > 0.01 ? `<div class="text-[11px] text-indigo-600 font-bold tabular-nums">التكلفة بالدينار: ${fmt(costDA)}</div>` : ""}
            </button>`;
          }).join("")
        : '<p class="col-span-2 text-xs text-slate-400 text-center py-6">لا توجد أرصدة نشطة بعد</p>';
    }

    updateSubscriptionsBadgesAndBanner();
    renderPerformanceTab(engine);
    if ($("tab-audit") && !$("tab-audit").classList.contains("hidden")) renderAuditTab();
    renderCurrenciesManager();
    relocateCloudCardToSettings();
  };

  function updateSubscriptionsBadgesAndBanner() {
    if (!global.MaliSubscriptions) return;
    const sum = global.MaliSubscriptions.getSummary(), totalAttention = sum.dueManualCount + sum.unconfirmedAccrualCount;
    if ($("sidebar-subs-badge")) $("sidebar-subs-badge").textContent = totalAttention;
    const dashAlert = $("dash-subs-alert");
    if (dashAlert) {
      if (totalAttention === 0) dashAlert.classList.add("hidden");
      else {
        dashAlert.classList.remove("hidden");
        const msgs = [];
        if (sum.dueManualCount > 0) msgs.push(`${sum.dueManualCount} موعد مستحق بانتظار التأكيد`);
        if (sum.unconfirmedAccrualCount > 0) msgs.push(`${sum.unconfirmedAccrualCount} قيد مجدول بانتظار التأكيد`);
        if ($("dash-subs-alert-text")) $("dash-subs-alert-text").textContent = msgs.join(" و ");
      }
    }
    if ($("subscriptions-panel-host")) global.MaliSubscriptions.renderIntoContainer("subscriptions-panel-host");
  }

  function renderTxPersonFilterBanner() {
    const banner = $("tx-person-filter-banner");
    const q = ($("tx-search") ? $("tx-search").value : "").trim();
    if (!banner) return;
    if (!q || (activePersonTxFilter && q.toLowerCase() !== activePersonTxFilter.toLowerCase())) {
      if (!q) activePersonTxFilter = "";
    }
    const labelPerson = activePersonTxFilter || "";
    if (!labelPerson) {
      banner.classList.add("hidden");
      return;
    }
    banner.classList.remove("hidden");
    if ($("tx-person-banner-name")) $("tx-person-banner-name").textContent = `معاملات: ${labelPerson}`;
  }

  global.renderTransactions = function (enrichedTx) {
    renderTxPersonFilterBanner();
    const q = ($("tx-search") ? $("tx-search").value : "").trim().toLowerCase();
    const typeFilter = $("tx-filter-type") ? $("tx-filter-type").value : "";
    const list = (enrichedTx || []).filter(t => {
      if (typeFilter === "__ACCRUAL__") { if (!((t.origin === "ACCRUAL" || t.origin === "ACCRUAL_INCOME") && !t.accrualConfirmed)) return false; }
      else if (typeFilter && t.Type !== typeFilter) return false;
      if (q && !`${t.Desc || ""} ${t.Person || ""} ${t.SentAcc || ""} ${t.RecAcc || ""} ${t.valuationLabel || ""}`.toLowerCase().includes(q)) return false;
      return true;
    }).slice().reverse();

    const tbody = $("tx-table-rows"), mob = $("tx-mobile-cards");
    if ($("tx-empty")) $("tx-empty").classList.toggle("hidden", list.length > 0);
    if (tbody) {
      tbody.innerHTML = list.map(t => {
        const isUnconfirmed = (t.origin === "ACCRUAL" || t.origin === "ACCRUAL_INCOME") && !t.accrualConfirmed, isIncAccr = t.origin === "ACCRUAL_INCOME";
        return `
          <tr class="hover:bg-slate-50 ${isUnconfirmed ? "bg-amber-50/40" : ""}">
            <td class="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">${esc(t.Date || "—")}</td>
            <td class="py-3 px-4 space-y-1"><div class="text-xs font-extrabold text-slate-800">${esc(t.Type)}</div><div>${valuationBadgeHtml(t)}</div></td>
            <td class="py-3 px-4"><div class="font-bold text-slate-900">${esc(t.Desc)}</div>${t.Person ? `<div class="text-xs font-bold text-indigo-600">${esc(t.Person)}</div>` : ""}<div class="text-[11px] text-slate-500 mt-0.5">${esc(t.costSourceLabel || "")}</div></td>
            <td class="py-3 px-4 text-xs tabular-nums"><span class="font-bold">${fmt(t.SentAmt)} ${esc(t.SentCur)}</span> <span class="text-slate-400">(${esc(t.SentAcc || "—")})</span></td>
            <td class="py-3 px-4 text-xs tabular-nums"><span class="font-bold">${fmt(t.RecAmt)} ${esc(t.RecCur)}</span> <span class="text-slate-400">(${esc(t.RecAcc || "—")})</span></td>
            <td class="py-3 px-4 text-xs tabular-nums font-bold">${t.pendingReval ? '<span class="text-rose-700">تُحسب عند السداد</span>' : `${fmt(t.costDA)} دج`}${t.feeCostDA > 0 ? `<div class="text-[10px] text-slate-500">رسوم مفصولة: ${fmt(t.feeCostDA)} دج</div>` : ""}${t.fxGainDA !== null ? `<div class="text-[11px] ${t.fxGainDA >= 0 ? "text-emerald-600" : "text-rose-600"}">فرق الصرف: ${t.fxGainDA >= 0 ? "+" : ""}${fmt(t.fxGainDA)}</div>` : ""}</td>
            <td class="py-3 px-4 text-center whitespace-nowrap">${isUnconfirmed ? `<button onclick="MaliSubscriptions.confirmAccrualPayment('${esc(t.ID)}')" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg ml-1">${isIncAccr ? "تأكيد الاستلام" : "تأكيد الدفع"}</button>` : ""}<button onclick="openEditTransaction('${esc(t.ID)}')" class="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg" title="تعديل"><i data-lucide="pencil" class="w-4 h-4"></i></button><button onclick="deleteTransaction('${esc(t.ID)}')" class="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg" title="حذف"><i data-lucide="trash-2" class="w-4 h-4"></i></button></td>
          </tr>`;
      }).join("");
    }
    if (mob) {
      mob.innerHTML = list.map(t => {
        const isUnconfirmed = (t.origin === "ACCRUAL" || t.origin === "ACCRUAL_INCOME") && !t.accrualConfirmed, isIncAccr = t.origin === "ACCRUAL_INCOME";
        return `
          <div class="bg-white p-4 rounded-2xl border ${isUnconfirmed ? "border-amber-300 bg-amber-50/30" : "border-slate-200"} shadow-sm space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="space-y-1"><div class="flex flex-wrap items-center gap-1.5"><span class="text-xs font-extrabold text-slate-700">${esc(t.Type)}</span>${valuationBadgeHtml(t)}</div><div class="font-extrabold text-slate-900">${esc(t.Desc)}</div><div class="text-xs text-slate-500">${esc(t.Date || "—")} ${t.Person ? `• <strong class="text-indigo-600">${esc(t.Person)}</strong>` : ""}</div><div class="text-xs text-slate-500">${esc(t.costSourceLabel || "")}</div></div>
              <div class="text-left tabular-nums shrink-0"><div class="font-black text-slate-900">${fmt(t.SentAmt)} ${esc(t.SentCur)}</div><div class="text-xs text-slate-500">← ${fmt(t.RecAmt)} ${esc(t.RecCur)}</div></div>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
              <span class="text-slate-600">${esc(t.SentAcc || "—")} ← ${esc(t.RecAcc || "—")} • <strong>${t.pendingReval ? "معلّق" : fmt(t.costDA) + " دج"}</strong></span>
              <div class="flex items-center gap-2">${isUnconfirmed ? `<button onclick="MaliSubscriptions.confirmAccrualPayment('${esc(t.ID)}')" class="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold text-xs">${isIncAccr ? "تأكيد الاستلام الفعلي" : "تأكيد الدفع الفعلي"}</button>` : ""}<button onclick="openEditTransaction('${esc(t.ID)}')" class="text-indigo-600 font-bold text-xs px-2 py-1">تعديل</button><button onclick="deleteTransaction('${esc(t.ID)}')" class="text-rose-600 font-bold text-xs px-2 py-1">حذف</button></div>
            </div>
          </div>`;
      }).join("");
    }
  };

  function getPersonDebtSignalsFromTransactions() {
    const signals = {};
    (state.transactions || []).forEach(t => {
      const p = String((t && t.Person) || "").trim();
      if (!p) return;
      if (!signals[p]) signals[p] = { hasReceivableTx: false, hasPayableTx: false, extraLent: {}, extraBorrowed: {} };
      const sCat = t.SentAcc ? getCat(t.SentAcc) : "", rCat = t.RecAcc ? getCat(t.RecAcc) : "";
      const typ = String(t.Type || "").trim(), sAmt = Number(t.SentAmt) || 0, rAmt = Number(t.RecAmt) || 0;
      const cur = String(t.RecCur || t.SentCur || "DA").trim();

      if (sCat === "receivable" || rCat === "receivable" || typ === "إقراض") {
        signals[p].hasReceivableTx = true;
        if (typ === "إقراض" && sCat !== "receivable" && rCat !== "receivable") signals[p].extraLent[cur] = (signals[p].extraLent[cur] || 0) + (sAmt || rAmt);
      }
      if (sCat === "payable" || rCat === "payable" || typ === "اقتراض" || typ === "أمانة") {
        signals[p].hasPayableTx = true;
        if ((typ === "اقتراض" || typ === "أمانة") && sCat !== "payable" && rCat !== "payable") signals[p].extraBorrowed[cur] = (signals[p].extraBorrowed[cur] || 0) + (rAmt || sAmt);
      }
    });
    return signals;
  }

  global.renderPeople = function (peopleMap) {
    ["all", "receivable", "payable"].forEach(m => {
      const btn = $(`debt-filter-btn-${m}`);
      if (!btn) return;
      const active = debtFilterMode === m;
      btn.className = active
        ? "px-3.5 py-2 rounded-xl text-xs font-extrabold bg-indigo-600 text-white shadow-sm transition"
        : "px-3.5 py-2 rounded-xl text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 transition";
    });

    const engine = getCurrentEngine();
    const effectivePeopleMap = peopleMap && Object.keys(peopleMap).length ? peopleMap : (engine.peopleMap || {});
    const debtSum = engine.debtSummary || { receivables: [], payables: [] };

    const activeRecAccs = (debtSum.receivables || []).filter(it => Math.abs(it.amount) > 0.005);
    const activePayAccs = (debtSum.payables || []).filter(it => Math.abs(it.owedAmount) > 0.005);
    const activeAccKeySet = new Set([...activeRecAccs, ...activePayAccs].map(it => it.account));

    const zeroedAccItemsRec = (state.accounts || [])
      .filter(a => a && getCat(a.Name) === "receivable" && !activeAccKeySet.has(a.Name))
      .map(a => ({ account: a.Name, currency: a.DefaultCur || "DA", amount: 0 }));
    const zeroedAccItemsPay = (state.accounts || [])
      .filter(a => a && getCat(a.Name) === "payable" && !activeAccKeySet.has(a.Name))
      .map(a => ({ account: a.Name, currency: a.DefaultCur || "DA", owedAmount: 0 }));

    const allNames = Array.from(new Set([
      ...Object.keys(effectivePeopleMap),
      ...(state.peopleContacts || []).map(p => (p.Name || "").trim()).filter(Boolean)
    ])).sort((a, b) => a.localeCompare(b, "ar"));

    let zeroedPeopleCount = 0;
    const personEvaluated = allNames.map(name => {
      const buckets = effectivePeopleMap[name] || {};
      let hasOpenRec = false, hasOpenPay = false;
      Object.values(buckets).forEach(b => {
        const net = (b.lent || 0) - ((b.borrowed || 0) + (b.trust || 0));
        if (net > 0.005) hasOpenRec = true;
        if (net < -0.005) hasOpenPay = true;
      });
      const isZeroed = !hasOpenRec && !hasOpenPay;
      if (isZeroed) zeroedPeopleCount++;
      return { name, buckets, hasOpenRec, hasOpenPay, isZeroed };
    });

    const totalZeroedCount = zeroedPeopleCount + zeroedAccItemsRec.length + zeroedAccItemsPay.length;
    const zeroToggleBtn = $("debt-toggle-zero-btn");
    if (zeroToggleBtn) {
      zeroToggleBtn.textContent = hideZeroedDebts
        ? `إظهار الحسابات المصفّرة (${totalZeroedCount} مخفي)`
        : `إخفاء الحسابات المصفّرة (${totalZeroedCount} مصفّر)`;
      zeroToggleBtn.className = hideZeroedDebts
        ? "px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition"
        : "px-3.5 py-2 rounded-xl text-xs font-extrabold bg-amber-100 text-amber-900 border border-amber-300 transition";
    }
    if ($("debt-zero-counter")) {
      $("debt-zero-counter").textContent = hideZeroedDebts
        ? `تم إخفاء ${totalZeroedCount} حساب/شخص رصيدهم 0.00`
        : `يتم عرض جميع الحسابات والأشخاص (${totalZeroedCount} رصيدهم 0.00)`;
    }

    const debtHost = $("debts-accounts-breakdown");
    if (debtHost) {
      const recDisplay = hideZeroedDebts ? activeRecAccs : [...activeRecAccs, ...zeroedAccItemsRec];
      const payDisplay = hideZeroedDebts ? activePayAccs : [...activePayAccs, ...zeroedAccItemsPay];

      const renderSide = (cardId, title, items, isPayable) => `
        <div id="${cardId}" class="bg-white rounded-2xl p-4 border ${isPayable ? "border-rose-200" : "border-sky-200"} shadow-sm space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="font-extrabold text-sm ${isPayable ? "text-rose-800" : "text-sky-800"}">${title}</div>
            ${debtFilterMode === "all"
              ? `<button type="button" onclick="MaliUI.setDebtFilter('${isPayable ? "payable" : "receivable"}', false)" class="text-[11px] font-bold underline ${isPayable ? "text-rose-700" : "text-sky-700"}">عرض هذا القسم فقط</button>`
              : `<button type="button" onclick="MaliUI.setDebtFilter('all', false)" class="text-[11px] font-bold underline text-slate-600">عرض الكل</button>`}
          </div>
          ${items.length ? items.map(it => {
            const amt = isPayable ? it.owedAmount : it.amount;
            return `<div class="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
              <button type="button" onclick="openAccountTransactionsModal('${esc(it.account).replace(/'/g, "\\'")}', '${esc(it.currency)}')" class="text-right font-bold text-slate-800 hover:text-indigo-700 text-xs">${esc(it.account)}</button>
              <div class="flex items-center gap-2"><span class="font-black text-xs tabular-nums ${isPayable ? "text-rose-700" : "text-sky-700"}">${fmt(amt)} ${esc(it.currency)}</span><button type="button" onclick="shareStatementPdf('${esc(it.account).replace(/'/g, "\\'")}')" class="px-3 py-2 bg-indigo-600 text-white text-xs font-bold rounded-xl">📄 مشاركة PDF</button>
        <button type="button" onclick="MaliUI.shareStatementWhatsApp('${esc(it.account).replace(/'/g, "\\'")}')" class="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold">واتساب</button></div>
            </div>`;
          }).join("") : '<div class="text-xs text-slate-400 py-2">لا توجد أرصدة مفتوحة في هذا القسم</div>'}
        </div>`;

      const parts = [];
      if (debtFilterMode === "all" || debtFilterMode === "receivable") parts.push(renderSide("debts-receivable-card", "ديون لنا / مستحقات", recDisplay, false));
      if (debtFilterMode === "all" || debtFilterMode === "payable") parts.push(renderSide("debts-payable-card", "ديون علينا / التزامات", payDisplay, true));
      debtHost.className = debtFilterMode === "all" ? "grid grid-cols-1 md:grid-cols-2 gap-4" : "grid grid-cols-1 gap-4";
      debtHost.innerHTML = parts.join("");
    }

    const filteredPeople = personEvaluated.filter(p => {
      if (debtFilterMode === "receivable") return p.hasOpenRec;
      if (debtFilterMode === "payable") return p.hasOpenPay;
      if (hideZeroedDebts && p.isZeroed) return false;
      return true;
    });

    if ($("people-grid")) {
      $("people-grid").innerHTML = filteredPeople.length ? filteredPeople.map(({ name, buckets }) => {
        const contact = (state.peopleContacts || []).find(c => (c.Name || "").trim() === name) || {};
        const curRows = Object.keys(buckets).map(cur => {
          const b = buckets[cur], liCando = b.lent || 0, lahuIndi = (b.borrowed || 0) + (b.trust || 0), net = liCando - lahuIndi;
          if (hideZeroedDebts && Math.abs(net) <= 0.005) return "";
          return `<div class="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0 tabular-nums"><span class="font-bold text-slate-600">${esc(cur)}: <span class="text-emerald-700">لنا ${fmt(liCando)}</span> | <span class="text-rose-700">علينا ${fmt(lahuIndi)}</span></span><span class="font-extrabold ${net >= 0 ? "text-emerald-600" : "text-rose-600"}">صافي: ${net >= 0 ? "+" : ""}${fmt(net)}</span></div>`;
        }).filter(Boolean).join("") || '<div class="text-xs text-slate-400">رصيد مصفّر (0.00)</div>';

        const escapedName = esc(name).replace(/'/g, "\\'");
        return `
          <div onclick="MaliUI.openPersonTransactions('${escapedName}')" class="bg-white hover:border-indigo-300 cursor-pointer rounded-2xl p-4 border border-slate-200 shadow-sm flex flex-col justify-between gap-3 transition">
            <div>
              <div class="flex items-center justify-between mb-2 gap-2">
                <div class="font-extrabold text-slate-900 flex items-center gap-1.5"><span>${esc(name)}</span><span class="text-[10px] text-indigo-600 font-bold">← المعاملات</span></div>
                ${contact.Phone ? `<span class="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-mono">${esc(contact.Phone)}</span>` : (contact.Email ? `<span class="text-[11px] text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">${esc(contact.Email)}</span>` : '<span class="text-[11px] text-slate-400">بدون تواصل</span>')}
              </div>
              <div class="bg-slate-50 rounded-xl p-3 space-y-1">${curRows}</div>
            </div>
            <div class="flex gap-2" onclick="event.stopPropagation()">
              <button type="button" onclick="openSettleForPerson('${escapedName}')" class="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition">تسوية / دفعة</button>
              <button type="button" onclick="shareStatementPdf('${escapedName}')" class="py-2 px-3 bg-indigo-50 text-indigo-700 text-xs font-bold rounded-xl">PDF</button>
              <button type="button" onclick="MaliUI.shareStatementWhatsApp('${escapedName}')" class="py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition">واتساب</button>
            </div>
          </div>`;
      }).join("") : '<div class="md:col-span-2 xl:col-span-3 bg-white rounded-2xl p-6 border border-slate-200 text-center text-xs text-slate-400">لا يوجد أشخاص مطابقون لهذا التصنيف.</div>';
    }
  };

  global.renderAccounts = function (balances, remainingCostDA) {
    const tbody = $("accounts-table-rows");
    if (!tbody) return;
    const rows = [], seen = new Set();
    Object.keys(balances || {}).sort((a, b) => a.localeCompare(b, "ar")).forEach(k => {
      const [acc, cur] = k.split("|");
      if (Math.abs(balances[k]) <= 0.0001 && !((state.accounts || []).some(a => a.Name === acc && a.DefaultCur === cur))) return;
      seen.add(acc + "|" + cur);
      rows.push({ acc, cur, bal: balances[k] || 0, costDA: (remainingCostDA && remainingCostDA[k]) || 0 });
    });
    (state.accounts || []).forEach(a => {
      if (!a || !a.Name) return;
      const key = a.Name.trim() + "|" + (a.DefaultCur || "DA");
      if (![...seen].some(s => s.startsWith(a.Name.trim() + "|"))) rows.push({ acc: a.Name.trim(), cur: a.DefaultCur || "DA", bal: balances[key] || 0, costDA: (remainingCostDA && remainingCostDA[key]) || 0 });
    });
    tbody.innerHTML = rows.map(r => {
      const cat = getCat(r.acc), meta = getCatMeta(cat), isPayable = cat === "payable";
      const displayBal = isPayable && r.bal < 0 ? `علينا: ${fmt(Math.abs(r.bal))}` : fmt(r.bal);
      return `
        <tr onclick="openAccountTransactionsModal('${esc(r.acc).replace(/'/g, "\\'")}', '${esc(r.cur)}')" class="hover:bg-indigo-50/50 cursor-pointer transition">
          <td class="py-3 px-4"><div class="font-bold text-slate-900">${esc(r.acc)}</div><span class="inline-block mt-1 px-2 py-0.5 text-[10px] font-bold rounded-full border ${meta.badgeClass}">${esc(meta.label)}</span></td>
          <td class="py-3 px-4 text-xs font-bold">${esc(r.cur)}</td>
          <td class="py-3 px-4 font-extrabold tabular-nums ${isPayable ? "text-rose-700" : (r.bal < 0 ? "text-rose-600" : "text-slate-900")}">${displayBal}</td>
          <td class="py-3 px-4 font-bold tabular-nums text-indigo-700">${fmt(r.costDA)} دج</td>
          <td class="py-3 px-4 text-center whitespace-nowrap" onclick="event.stopPropagation()"><button type="button" onclick="MaliUI.openEditAccountModal('${esc(r.acc).replace(/'/g, "\\'")}')" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg">تعديل</button></td>
        </tr>`;
    }).join("");
  };

  const origOpenAccModal = global.openAccountTransactionsModal;
  global.openAccountTransactionsModal = function (accName, cur) {
    if (typeof origOpenAccModal === "function") origOpenAccModal(accName, cur);
    const meta = getCatMeta(getCat(accName)), cat = getCat(accName), engine = getCurrentEngine();
    const bal = (engine.balances && engine.balances[accName + "|" + cur]) || 0;
    const history = (engine.accountTxHistory && engine.accountTxHistory[accName + "|" + cur]) || [];

    if ($("liq-modal-title")) $("liq-modal-title").innerHTML = `${esc(accName)} <span class="mr-1 px-2 py-0.5 text-[11px] font-bold rounded-full border ${meta.badgeClass}">${esc(meta.label)}</span>`;
    if ($("liq-modal-list")) {
      $("liq-modal-list").innerHTML = history.length
        ? history.slice().reverse().map(h => {
            const deltaHtml = h.delta === null || h.delta === undefined
              ? '<div class="font-bold text-indigo-700 text-[11px]">تحديث تكلفة المخزون</div>'
              : `<div class="font-black ${h.delta >= 0 ? "text-emerald-700" : "text-rose-600"}">${h.delta >= 0 ? "+" : ""}${fmt(h.delta)} ${esc(cur)}</div>`;
            return `<div class="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2"><div class="min-w-0"><div class="font-bold text-slate-800 truncate">${esc(h.desc || h.type)} ${h.person ? `• <span class="text-indigo-600">${esc(h.person)}</span>` : ""}</div><div class="text-[11px] text-slate-400">${esc(h.date || "—")} • ${esc(h.role)}</div></div><div class="text-left shrink-0 tabular-nums">${deltaHtml}${Math.abs(h.costImpactDA) > 0.01 ? `<div class="text-[10px] text-slate-500">التكلفة بالدينار: ${fmt(h.costImpactDA)} دج</div>` : ""}</div></div>`;
          }).join("")
        : '<p class="text-center text-slate-400 py-5 text-xs">لا توجد حركات مسجلة على هذا الحساب بعد.</p>';
    }

    const bar = $("acc-modal-actions-bar");
    if (bar) {
      bar.classList.remove("hidden");
      bar.innerHTML = `
        <button type="button" onclick="document.getElementById('quick-fix-panel').classList.toggle('hidden')" class="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl">➕ إضافة رصيد</button>
        <button type="button" onclick="MaliUI.openEditAccountModal('${esc(accName).replace(/'/g, "\\'")}')" class="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl">✏️ تعديل الحساب</button>
        <button type="button" onclick="MaliUI.shareStatementWhatsApp('${esc(accName).replace(/'/g, "\\'")}')" class="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl">📤 مشاركة كشف واتساب</button>`;
    }

    const defBox = $("acc-modal-deficit-hint");
    if (defBox) {
      if (cat === "liquid" && bal < -0.001) {
        const amt = round2Audit(Math.abs(bal));
        defBox.classList.remove("hidden");
        defBox.innerHTML = `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-2"><div class="font-extrabold text-rose-900">يوجد عجز/دين غير مسدد بقيمة ${fmt(amt)} ${esc(cur)}</div><div class="flex flex-wrap gap-2"><button type="button" onclick="MaliUI.openFixDeficitAsDebt('${esc(accName).replace(/'/g, "\\'")}', '${esc(cur)}', ${amt})" class="px-2.5 py-1.5 bg-rose-600 text-white font-bold rounded-lg">تسجيل كـ (دين علينا)</button><button type="button" onclick="MaliUI.openFixDeficitAsOpening('${esc(accName).replace(/'/g, "\\'")}', '${esc(cur)}', ${amt})" class="px-2.5 py-1.5 bg-white text-rose-800 border border-rose-300 font-bold rounded-lg">إضافة رصيد افتتاحي</button></div></div>`;
      } else defBox.classList.add("hidden");
    }
    if ($("quick-fix-panel")) $("quick-fix-panel").classList.add("hidden");
  };

  const origOpenLiqModal = global.openLiquidityBreakdown;
  global.openLiquidityBreakdown = function () {
    if ($("acc-modal-actions-bar")) $("acc-modal-actions-bar").classList.add("hidden");
    if ($("acc-modal-deficit-hint")) $("acc-modal-deficit-hint").classList.add("hidden");
    if (typeof origOpenLiqModal === "function") origOpenLiqModal.apply(this, arguments);
  };

  function populateSubscriptionAccountSelects() {
    const accs = (state.accounts || []).slice(), payEl = $("sub-pay-acc"), expEl = $("sub-exp-acc");
    if (payEl) {
      const liq = accs.filter(a => ["liquid", "payable", "asset"].includes(getCat(a.Name)));
      const opts = (liq.length ? liq : accs).map(a => `<option value="${esc(a.Name)}">${esc(a.Name)} (${esc(a.DefaultCur || "DA")})</option>`).join("");
      const prev = payEl.value; payEl.innerHTML = opts;
      if ([...payEl.options].some(o => o.value === prev)) payEl.value = prev;
    }
    if (expEl) {
      const exps = accs.filter(a => getCat(a.Name) === "expense");
      const opts = (exps.length ? exps : accs).map(a => `<option value="${esc(a.Name)}">${esc(a.Name)}</option>`).join("");
      const prev = expEl.value; expEl.innerHTML = opts;
      if ([...expEl.options].some(o => o.value === prev)) expEl.value = prev;
    }
  }

  function toggleSubKindFields() {
    const kind = $("sub-kind") ? $("sub-kind").value : "expense", isInc = kind === "income";
    const modeEl = $("sub-mode"), expEl = $("sub-exp-acc"), nameEl = $("sub-name");
    if (expEl) expEl.classList.toggle("hidden", isInc);
    if (nameEl) nameEl.placeholder = isInc ? "اسم الدخل / الراتب (مثلاً: راتبي الشهري، إيجار محل)" : "اسم الاشتراك (مثلاً: إيجار المحل، إنترنت)";
    if (modeEl) {
      const prev = modeEl.value;
      modeEl.innerHTML = isInc
        ? `<option value="manual_confirm">1) تنبيه عند الموعد (لا يُضاف للسيولة حتى تضغط «تأكيد الاستلام»)</option>
           <option value="auto_accrual">2) إضافة تلقائية كدخل منتظر (ACCRUAL_INCOME) بانتظار الاستلام</option>`
        : `<option value="manual_confirm">1) تنبيه عند الموعد (لا يُخصم مصروف حتى تضغط «تأكيد الدفع»)</option>
           <option value="auto_accrual">2) قيد تلقائي كاشتراك مجدول بانتظار الدفع الفعلي</option>`;
      modeEl.value = prev === "auto_accrual" ? "auto_accrual" : "manual_confirm";
    }
  }

  function toggleSubCustomDays() {
    const c = $("sub-cycle"), box = $("sub-custom-days-wrap");
    if (c && box) box.classList.toggle("hidden", c.value !== "custom");
  }

  function handleSubscriptionSubmit(e) {
    e.preventDefault();
    if (!global.MaliSubscriptions) return;
    const kind = $("sub-kind") ? $("sub-kind").value : "expense";
    const payload = {
      entryKind: kind, name: $("sub-name").value.trim(), amount: parseFloat($("sub-amount").value) || 0,
      currency: $("sub-cur").value, cycle: $("sub-cycle").value, customDays: parseInt($("sub-custom-days").value, 10) || 30,
      nextDueDate: $("sub-due").value, processingMode: $("sub-mode").value, paymentAccount: $("sub-pay-acc").value,
      expenseAccount: kind === "income" ? "دخل" : $("sub-exp-acc").value, provider: $("sub-provider").value.trim()
    };
    const editId = $("sub-edit-id").value;
    const res = editId ? global.MaliSubscriptions.updateSubscription(editId, payload) : global.MaliSubscriptions.createSubscription(payload);
    if (!res.ok) { if (typeof showToast === "function") showToast(res.error || "تعذر الحفظ"); return; }
    $("sub-form").reset(); $("sub-edit-id").value = "";const sb = $("sub-form").querySelector('button[type="submit"]'); if (sb) sb.textContent = "حفظ";
 $("sub-due").value = new Date().toISOString().slice(0, 10);
    if ($("sub-cur")) $("sub-cur").value = defaultCur();
    toggleSubKindFields(); toggleSubCustomDays(); updateSubscriptionsBadgesAndBanner();
  }

  global.MaliUI = {
    triggerPwaInstall, openPwaGuideModal, closePwaGuideModal,
    chooseDefaultCurrency, addCurrencyFromSettings, removeCurrencyAction, renderCurrenciesManager,
    openCategoriesHelpModal, closeCategoriesHelpModal,
    openEditAccountModal, closeEditAccountModal, saveEditAccount,
    setDebtFilter, toggleZeroedDebts, focusDebtsSection,
    openPersonTransactions, clearPersonTxFilter, addTxForFilteredPerson,
    shareStatementWhatsApp, openFixDeficitAsDebt, openFixDeficitAsOpening,
    toggleSubKindFields, toggleSubCustomDays, handleSubscriptionSubmit,
    fillAllCurrencySelects, populateSubscriptionAccountSelects, updateSubscriptionsBadgesAndBanner,
    renderAuditTab, renderPerformanceTab
  };
  global.triggerPwaInstall = triggerPwaInstall;
  global.closePwaGuideModal = closePwaGuideModal;
  global.openCategoriesHelpModal = openCategoriesHelpModal;
  global.closeCategoriesHelpModal = closeCategoriesHelpModal;
  global.closeEditAccountModal = closeEditAccountModal;
  global.saveEditAccount = saveEditAccount;
  global.toggleSubKindFields = toggleSubKindFields;
  global.toggleSubCustomDays = toggleSubCustomDays;
  global.handleSubscriptionSubmit = handleSubscriptionSubmit;

  const origRenderAll = global.renderAll;
  global.renderAll = function () {
    fillAllCurrencySelects(false);
    populateSubscriptionAccountSelects();
    const res = typeof origRenderAll === "function" ? origRenderAll.apply(this, arguments) : undefined;
    updateSubscriptionsBadgesAndBanner();
    relocateCloudCardToSettings();
    return res;
  };

  window.addEventListener("DOMContentLoaded", () => setTimeout(() => {
    initTxSmartForm();
    fillAllCurrencySelects(true);
    populateSubscriptionAccountSelects();
    toggleSubKindFields();
    if ($("sub-due") && !$("sub-due").value) $("sub-due").value = new Date().toISOString().slice(0, 10);
    refreshInstallButtons();
    relocateCloudCardToSettings();
    renderCurrenciesManager();
    updateSubscriptionsBadgesAndBanner();
    const eng = getCurrentEngine();
    if (eng && eng.performanceReport) renderPerformanceTab(eng);
    renderAuditTab();
    if (eng && eng.peopleMap) global.renderPeople(eng.peopleMap);
  }, 25));
})(window);