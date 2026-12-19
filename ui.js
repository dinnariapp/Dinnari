/* ============================================================================
 * Dinari — الواجهة العصرية الذكية، الاستنتاج التلقائي، وكاشف التناقضات (ui.js)
 * ============================================================================ */
(function (global) {
  "use strict";

  const $ = id => document.getElementById(id);
  const NEEDS_PERSON = ["إقراض", "اقتراض", "أمانة", "تسوية"];
  const LK = "dinari_type_learn";
  const CK = "dinari_custom_curs";

  let learn = {};
  try { learn = JSON.parse(localStorage.getItem(LK) || "{}"); } catch (e) { learn = {}; }
  let manualTypeMode = false;
  let deferredInstallPrompt = null;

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

  function customCurs() {
    try {
      const a = JSON.parse(localStorage.getItem(CK) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) { return []; }
  }

  function currencies() {
    const s = new Set(["DA", "USDT", "EUR", "USD", ...customCurs()]);
    (state.accounts || []).forEach(a => a && a.DefaultCur && s.add(String(a.DefaultCur).trim()));
    (state.transactions || []).forEach(t => {
      if (!t) return;
      [t.SentCur, t.RecCur].forEach(c => c && s.add(String(c).trim()));
    });
    return [...s];
  }

  function populateCurrencySelect(selectEl, allowNew) {
    if (!selectEl) return;
    const prev = selectEl.value;
    const list = currencies();
    selectEl.innerHTML = list.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("") +
      (allowNew ? '<option value="__new">＋ عملة جديدة…</option>' : "");
    selectEl.value = [...selectEl.options].some(o => o.value === prev) ? prev : "DA";

    if (allowNew && !selectEl.dataset.curHook) {
      selectEl.dataset.curHook = "1";
      selectEl.addEventListener("change", () => {
        if (selectEl.value !== "__new") return;
        const c = (prompt("اكتب رمز العملة الجديدة (مثل USDT أو GBP):") || "").trim().toUpperCase().replace(/\s+/g, "");
        if (c) {
          const l = customCurs();
          if (!l.includes(c)) { l.push(c); localStorage.setItem(CK, JSON.stringify(l)); }
        }
        fillAllCurrencySelects();
        if (c) selectEl.value = c;
        if (typeof syncRecvIfSameCur === "function") syncRecvIfSameCur();
      });
    }
  }

  function fillAllCurrencySelects() {
    populateCurrencySelect($("tx-sent-cur"), true);
    populateCurrencySelect($("tx-rec-cur"), true);
    populateCurrencySelect($("acc-cur"), true);
    populateCurrencySelect($("edit-acc-cur"), true);
    populateCurrencySelect($("sub-cur"), true);
  }

  /* ---- تثبيت التطبيق على الهاتف (PWA Installability) ---- */
  function isStandaloneMode() {
    return window.matchMedia("(display-mode: standalone)").matches || Boolean(window.navigator.standalone);
  }

  function refreshInstallButtons() {
    const installed = isStandaloneMode();
    ["header-install-btn", "settings-install-card", "mob-install-btn"].forEach(id => {
      const el = $(id);
      if (el) el.classList.toggle("hidden", installed);
    });
    const txt = $("settings-install-desc");
    if (txt) {
      txt.textContent = deferredInstallPrompt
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
    const modal = $("pwa-install-modal");
    if (!modal) return;
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const body = $("pwa-install-guide-body");
    if (body) {
      body.innerHTML = isIos
        ? `<div class="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs leading-relaxed space-y-2">
             <div class="font-extrabold text-indigo-900 text-sm">التثبيت على آيفون / آيباد (iOS):</div>
             <div>1. افتح التطبيق في متصفح <strong>Safari</strong>.</div>
             <div>2. اضغط على زر <strong>المشاركة</strong> (المربع مع السهم للأعلى) أسفل الشاشة.</div>
             <div>3. اختر <strong>«إضافة إلى الشاشة الرئيسية» (Add to Home Screen)</strong> ثم «إضافة».</div>
           </div>`
        : `<div class="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs leading-relaxed space-y-2">
             <div class="font-extrabold text-emerald-900 text-sm">التثبيت على أندرويد (Android):</div>
             <div>1. افتح التطبيق في متصفح <strong>Chrome</strong> (وليس داخل متصفح تيليغرام أو فيسبوك).</div>
             <div>2. اضغط على قائمة النقاط الثلاث <strong>(⋮)</strong> أعلى المتصفح.</div>
             <div>3. اختر <strong>«تثبيت التطبيق»</strong> أو <strong>«الإضافة إلى الشاشة الرئيسية»</strong>.</div>
           </div>`;
    }
    modal.classList.remove("hidden");
    if (global.lucide) lucide.createIcons();
  }

  function closePwaGuideModal() {
    if ($("pwa-install-modal")) $("pwa-install-modal").classList.add("hidden");
  }

  window.addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    deferredInstallPrompt = e;
    refreshInstallButtons();
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    refreshInstallButtons();
    if (typeof showToast === "function") showToast("تم تثبيت Dinari على جهازك بنجاح");
  });

  /* ---- نقل بطاقة الربط السحابي (cloud.js) تلقائياً إلى تبويب الإعدادات ---- */
  function relocateCloudCardToSettings() {
    const card = $("cloud-card");
    const settingsHost = $("cloud-host-settings");
    if (card && settingsHost && card.parentElement !== settingsHost) {
      settingsHost.prepend(card);
    }
  }

  const origUpdateDevUI = global.updateDeviceAndEmailUI;
  global.updateDeviceAndEmailUI = function () {
    const r = typeof origUpdateDevUI === "function" ? origUpdateDevUI.apply(this, arguments) : undefined;
    setTimeout(relocateCloudCardToSettings, 0);
    return r;
  };

  /* ---- الاستنتاج التلقائي الذكي لنوع المعاملة + كاشف التناقضات ---- */
  function inferTxType() {
    const s = $("tx-sent-acc") ? $("tx-sent-acc").value : "";
    const r = $("tx-rec-acc") ? $("tx-rec-acc").value : "";
    const sCat = s ? getCat(s) : "";
    const rCat = r ? getCat(r) : "";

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
    const btn = $("tx-toggle-type-btn");
    if (btn) btn.textContent = manualTypeMode ? "إخفاء" : "تغيير";
  }

  function checkTxConflict() {
    const box = $("tx-conflict-box");
    if (!box || !global.MaliEngine || typeof global.MaliEngine.detectTransactionConflict !== "function") return;
    const t = $("tx-type") ? $("tx-type").value : "";
    const s = $("tx-sent-acc") ? $("tx-sent-acc").value : "";
    const r = $("tx-rec-acc") ? $("tx-rec-acc").value : "";
    const conflict = global.MaliEngine.detectTransactionConflict(t, s, r);
    if (!conflict) {
      box.classList.add("hidden");
      return;
    }
    $("tx-conflict-msg").textContent = conflict.message;
    const b1 = $("tx-conflict-fix-type");
    const b2 = $("tx-conflict-fix-acc");
    b1.textContent = "(1) " + conflict.fixTypeLabel;
    b1.onclick = () => {
      $("tx-type").value = conflict.suggestedType;
      manualTypeMode = false;
      updateAutoTypeBadge();
      layoutTxForm();
      checkTxConflict();
    };
    b2.textContent = "(2) " + conflict.fixAccountLabel;
    b2.onclick = () => {
      const res = global.MaliEngine.renameOrReclassifyAccount(conflict.targetAccount, { Category: conflict.suggestedAccCategory });
      if (res.ok) {
        if (typeof showToast === "function") showToast(`تم تحديث تصنيف «${conflict.targetAccount}»`);
        checkTxConflict();
      }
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
    if (!isEdit) t.value = inferTxType();
    fillAllCurrencySelects();
    updateAutoTypeBadge();
    layoutTxForm();
    checkTxConflict();
  }

  function initTxSmartForm() {
    const t = $("tx-type");
    if (!t) return;
    [...t.options].forEach(o => { if (o.value.includes("أليكسبراس")) o.remove(); });
    if ($("tx-desc")) $("tx-desc").removeAttribute("required");
    if ($("tx-toggle-type-btn")) {
      $("tx-toggle-type-btn").addEventListener("click", () => {
        manualTypeMode = !manualTypeMode;
        updateAutoTypeBadge();
      });
    }
    t.addEventListener("change", () => {
      manualTypeMode = true;
      if ($("tx-sent-acc") && $("tx-rec-acc")) {
        learn[$("tx-sent-acc").value + ">" + $("tx-rec-acc").value] = t.value;
        localStorage.setItem(LK, JSON.stringify(learn));
      }
      updateAutoTypeBadge();
      layoutTxForm();
      checkTxConflict();
    });
    ["tx-sent-acc", "tx-rec-acc"].forEach(i => {
      if ($(i)) {
        $(i).addEventListener("change", () => {
          if (!manualTypeMode) t.value = inferTxType();
          updateAutoTypeBadge();
          layoutTxForm();
          checkTxConflict();
        });
      }
    });
    ["tx-sent-amt", "tx-rec-amt"].forEach(i => {
      if ($(i)) {
        $(i).addEventListener("input", () => {
          if (!manualTypeMode) t.value = inferTxType();
          updateAutoTypeBadge();
          layoutTxForm();
        });
      }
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
      global.openModal = function () {
        const res = origOpen.apply(this, arguments);
        setTimeout(refreshTxModal, 20);
        return res;
      };
    }
    const origEdit = global.openEditTransaction;
    if (typeof origEdit === "function") {
      global.openEditTransaction = function () {
        fillAllCurrencySelects();
        const res = origEdit.apply(this, arguments);
        setTimeout(() => {
          manualTypeMode = true;
          updateAutoTypeBadge();
          layoutTxForm();
          checkTxConflict();
        }, 20);
        return res;
      };
    }
  }

  /* ---- تصحيح عجز السيولة بضغطة زر ---- */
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
      updateAutoTypeBadge();
      layoutTxForm();
      checkTxConflict();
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

  /* ---- مشاركة ونسخ كشف الحساب عبر واتساب ---- */
  function phoneOf(name) {
    const c = (state.peopleContacts || []).find(x => String(x.Name || "").trim() === String(name || "").trim());
    let p = String((c && c.Phone) || "").replace(/[^\d+]/g, "");
    if (p.startsWith("+")) p = p.slice(1);
    else if (p.startsWith("00")) p = p.slice(2);
    else if (p.startsWith("0")) p = "213" + p.slice(1);
    return p;
  }

  function copyTextFallback(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;left:-9999px";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    ta.remove();
  }

  function shareStatementWhatsApp(targetName) {
    const target = String(targetName || "").trim();
    if (!target) return;
    const text = global.MaliEngine && typeof global.MaliEngine.buildCustomerStatementText === "function"
      ? global.MaliEngine.buildCustomerStatementText(target, global.lastEngineResult)
      : ("كشف حساب: " + target);
    copyTextFallback(text);
    const phone = phoneOf(target);
    const waUrl = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(waUrl, "_blank", "noopener");
    if (typeof showToast === "function") showToast("تم نسخ كشف الحساب وفتح واتساب");
  }

  /* ---- دليل التصنيفات (؟) وتعديل الحسابات ---- */
  function openCategoriesHelpModal() {
    const modal = $("categories-help-modal");
    const body = $("categories-help-body");
    if (!modal || !body) return;
    const cats = (global.MaliEngine && global.MaliEngine.ACCOUNT_CATEGORIES) || [];
    body.innerHTML = cats.map(c => `
      <div class="p-3.5 rounded-xl border ${c.badgeClass} space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <div class="font-extrabold text-sm">${esc(c.label)}</div>
          <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white/80">${esc(c.shortLabel)}</span>
        </div>
        <p class="text-xs leading-relaxed">${esc(c.summary)}</p>
        <div class="text-[11px] font-bold">كيف يؤثر على حساباتك؟ <span class="font-normal">${esc(c.impact)}</span></div>
        <div class="text-[11px]"><strong>أمثلة:</strong> ${esc(c.examples)}</div>
      </div>
    `).join("");
    modal.classList.remove("hidden");
    if (global.lucide) lucide.createIcons();
  }

  function closeCategoriesHelpModal() {
    if ($("categories-help-modal")) $("categories-help-modal").classList.add("hidden");
  }

  function openEditAccountModal(accName) {
    const clean = String(accName || "").trim();
    const acc = (state.accounts || []).find(a => a && String(a.Name).trim() === clean) || {
      Name: clean, Category: getCat(clean), DefaultCur: "DA"
    };
    fillAllCurrencySelects();
    $("edit-acc-old-name").value = clean;
    $("edit-acc-name").value = acc.Name || clean;
    const catVal = getCat(acc.Name || clean);
    $("edit-acc-cat").value = ["liquid", "trade", "receivable", "payable", "expense"].includes(catVal) ? catVal : "liquid";
    if ($("edit-acc-cur")) $("edit-acc-cur").value = acc.DefaultCur || "DA";
    $("edit-account-modal").classList.remove("hidden");
    if (global.lucide) lucide.createIcons();
  }

  function closeEditAccountModal() {
    if ($("edit-account-modal")) $("edit-account-modal").classList.add("hidden");
  }

  function saveEditAccount(e) {
    e.preventDefault();
    const oldName = $("edit-acc-old-name").value;
    const newName = $("edit-acc-name").value.trim();
    const newCat = $("edit-acc-cat").value;
    const newCur = $("edit-acc-cur").value;
    if (!global.MaliEngine) return;
    const res = global.MaliEngine.renameOrReclassifyAccount(oldName, { Name: newName, Category: newCat, DefaultCur: newCur });
    if (!res.ok) {
      if (typeof showToast === "function") showToast(res.error || "تعذر التحديث");
      return;
    }
    closeEditAccountModal();
    if (typeof showToast === "function") showToast("تم تحديث الحساب وإعادة الحساب");
  }

  /* ---- شارات التقييم المبسطة ---- */
  function valuationBadgeHtml(t) {
    if (t.origin === "ACCRUAL" && !t.accrualConfirmed) {
      return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-amber-100 text-amber-900 border border-amber-200">التزام مجدول بانتظار الدفع</span>';
    }
    if (t.valuationStatus === "PENDING_DEBT" || t.pendingReval) {
      return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-rose-50 text-rose-700 border border-rose-200">معلّق بالدين</span>';
    }
    if (t.valuationStatus === "RETROACTIVE_PAID") {
      return '<span class="px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">' + esc(t.valuationLabel || "تم السداد وتحديث التكلفة") + '</span>';
    }
    return '<span class="px-2 py-0.5 text-[11px] font-bold rounded-full bg-indigo-50 text-indigo-700">' + esc(t.valuationLabel || "مكتمل") + '</span>';
  }

  /* ---- ترقية الرئيسية + تنبيه عجز السيولة ---- */
  const origRenderDashboard = global.renderDashboard;
  global.renderDashboard = function (engine) {
    if (typeof origRenderDashboard === "function") origRenderDashboard(engine);

    const oldGrid = $("dash-liq-da") ? $("dash-liq-da").closest(".grid") : null;
    if (oldGrid) {
      oldGrid.classList.add("hidden");
      let g = $("dyn-liq");
      if (!g) {
        g = document.createElement("div");
        g.id = "dyn-liq";
        g.className = "grid grid-cols-1 sm:grid-cols-3 gap-4";
        oldGrid.parentNode.insertBefore(g, oldGrid);
      }
      const list = currencies()
        .map(c => ({ c, t: getLiquidityByCurrency(c, engine.balances).total }))
        .filter(x => x.c === "DA" || Math.abs(x.t) > 0.0001);
      g.innerHTML = list.map(x => `
        <button type="button" onclick="openLiquidityBreakdown('${esc(x.c)}')" class="text-right bg-white hover:border-indigo-300 rounded-2xl p-5 border border-slate-200 shadow-sm active:scale-[.98] transition">
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">السيولة المتاحة (${esc(x.c)})</span>
            <span class="text-[11px] text-slate-400">عرض الحسابات ←</span>
          </div>
          <div class="text-3xl font-black tabular-nums ${x.t < 0 ? "text-rose-600" : "text-slate-900"}">${fmt(x.t)} <span class="text-base font-bold text-slate-500">${esc(x.c)}</span></div>
          <div class="text-[11px] text-slate-400 mt-1">الأموال الجاهزة في المحافظ والصناديق</div>
        </button>
      `).join("");
    }

    // تنبيه ذكي عند وجود أي رصيد سيولة سالب
    const defAlert = $("dash-deficit-alert");
    const deficits = (engine && engine.liquidDeficits) || [];
    if (defAlert) {
      if (deficits.length === 0) {
        defAlert.classList.add("hidden");
      } else {
        defAlert.classList.remove("hidden");
        defAlert.innerHTML = deficits.map(d => `
          <div class="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="space-y-1">
              <div class="font-extrabold text-rose-900 text-sm">⚠️ يوجد عجز / دين غير مسدد في «${esc(d.account)}» بقيمة ${fmt(d.deficitAmount)} ${esc(d.currency)}</div>
              <p class="text-xs text-rose-800">اضغط لتسجيل مصدر المبلغ كـ (دين علينا) أو (رصيد افتتاحي) لتصحيح السيولة.</p>
            </div>
            <div class="flex flex-wrap gap-2 shrink-0">
              <button type="button" onclick="MaliUI.openFixDeficitAsDebt('${esc(d.account).replace(/'/g, "\\'")}', '${esc(d.currency)}', ${d.deficitAmount})" class="px-3 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-xl">تسجيل كـ (دين علينا)</button>
              <button type="button" onclick="MaliUI.openFixDeficitAsOpening('${esc(d.account).replace(/'/g, "\\'")}', '${esc(d.currency)}', ${d.deficitAmount})" class="px-3 py-2 bg-white hover:bg-slate-50 text-rose-800 border border-rose-300 text-xs font-bold rounded-xl">إضافة رصيد افتتاحي</button>
            </div>
          </div>
        `).join("");
      }
    }

    if ($("dash-month-exp") && engine.monthlyExpenses) {
      $("dash-month-exp").innerHTML = `${fmt(engine.monthlyExpenses.currentConfirmedDA)} <span class="text-xs font-bold">دج</span>`;
    }
    if ($("dash-month-accrual") && engine.monthlyExpenses) {
      $("dash-month-accrual").innerHTML = `${fmt(engine.monthlyExpenses.currentAccruedUnconfirmedDA)} <span class="text-xs font-bold">دج</span>`;
    }
    if ($("dash-rec-summary") && engine.debtSummary) {
      const rMap = engine.debtSummary.totalReceivableByCur || {};
      const parts = Object.keys(rMap).filter(c => Math.abs(rMap[c]) > 0.001).map(c => `${fmt(rMap[c])} ${c}`);
      $("dash-rec-summary").textContent = parts.length ? parts.join(" • ") : "0.00 DA";
    }
    if ($("dash-pay-summary") && engine.debtSummary) {
      const pMap = engine.debtSummary.totalPayableByCur || {};
      const parts = Object.keys(pMap).filter(c => Math.abs(pMap[c]) > 0.001).map(c => `${fmt(pMap[c])} ${c}`);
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
            const [acc, cur] = k.split("|");
            const meta = getCatMeta(getCat(acc));
            const costDA = engine.remainingCostDA[k] || 0;
            return `
              <button type="button" onclick="openAccountTransactionsModal('${esc(acc).replace(/'/g, "\\'")}', '${esc(cur)}')" class="text-right p-3 rounded-xl bg-slate-50 hover:bg-indigo-50/60 border border-slate-100 transition">
                <div class="flex items-center justify-between gap-1">
                  <div class="text-xs font-bold text-slate-800 truncate">${esc(acc)}</div>
                  <span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${meta.badgeClass}">${esc(meta.shortLabel)}</span>
                </div>
                <div class="text-sm font-black mt-1 tabular-nums ${v < 0 ? "text-rose-600" : "text-slate-900"}">${fmt(v)} <span class="text-[11px] text-slate-400">${esc(cur)}</span></div>
                ${cur !== "DA" && Math.abs(costDA) > 0.01 ? `<div class="text-[11px] text-indigo-600 font-bold tabular-nums">التكلفة بالدينار: ${fmt(costDA)}</div>` : ""}
              </button>
            `;
          }).join("")
        : `<p class="col-span-2 text-xs text-slate-400 text-center py-6">لا توجد أرصدة نشطة بعد</p>`;
    }

    updateSubscriptionsBadgesAndBanner();
    relocateCloudCardToSettings();
  };

  function updateSubscriptionsBadgesAndBanner() {
    if (!global.MaliSubscriptions) return;
    const sum = global.MaliSubscriptions.getSummary();
    const totalAttention = sum.dueManualCount + sum.unconfirmedAccrualCount;
    if ($("sidebar-subs-badge")) $("sidebar-subs-badge").textContent = totalAttention;
    const dashAlert = $("dash-subs-alert");
    if (dashAlert) {
      if (totalAttention === 0) {
        dashAlert.classList.add("hidden");
      } else {
        dashAlert.classList.remove("hidden");
        const msgs = [];
        if (sum.dueManualCount > 0) msgs.push(`${sum.dueManualCount} اشتراك مستحق بانتظار التأكيد`);
        if (sum.unconfirmedAccrualCount > 0) msgs.push(`${sum.unconfirmedAccrualCount} التزام مجدول بانتظار الدفع`);
        if ($("dash-subs-alert-text")) $("dash-subs-alert-text").textContent = msgs.join(" و ");
      }
    }
    if ($("subscriptions-panel-host")) global.MaliSubscriptions.renderIntoContainer("subscriptions-panel-host");
  }

  /* ---- عرض المعاملات بلغة واضحة للمستخدم ---- */
  global.renderTransactions = function (enrichedTx) {
    const q = ($("tx-search") ? $("tx-search").value : "").trim().toLowerCase();
    const typeFilter = $("tx-filter-type") ? $("tx-filter-type").value : "";
    const list = (enrichedTx || []).filter(t => {
      if (typeFilter === "__ACCRUAL__") {
        if (!(t.origin === "ACCRUAL" && !t.accrualConfirmed)) return false;
      } else if (typeFilter && t.Type !== typeFilter) {
        return false;
      }
      if (q && !`${t.Desc || ""} ${t.Person || ""} ${t.SentAcc || ""} ${t.RecAcc || ""} ${t.valuationLabel || ""}`.toLowerCase().includes(q)) return false;
      return true;
    }).slice().reverse();

    const tbody = $("tx-table-rows"), mob = $("tx-mobile-cards");
    if ($("tx-empty")) $("tx-empty").classList.toggle("hidden", list.length > 0);

    if (tbody) {
      tbody.innerHTML = list.map(t => {
        const isUnconfirmed = t.origin === "ACCRUAL" && !t.accrualConfirmed;
        return `
          <tr class="hover:bg-slate-50 ${isUnconfirmed ? "bg-amber-50/40" : ""}">
            <td class="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">${esc(t.Date || "—")}</td>
            <td class="py-3 px-4 space-y-1">
              <div class="text-xs font-extrabold text-slate-800">${esc(t.Type)}</div>
              <div>${valuationBadgeHtml(t)}</div>
            </td>
            <td class="py-3 px-4">
              <div class="font-bold text-slate-900">${esc(t.Desc)}</div>
              ${t.Person ? `<div class="text-xs font-bold text-indigo-600">${esc(t.Person)}</div>` : ""}
              <div class="text-[11px] text-slate-500 mt-0.5">${esc(t.costSourceLabel || "")}</div>
            </td>
            <td class="py-3 px-4 text-xs tabular-nums"><span class="font-bold">${fmt(t.SentAmt)} ${esc(t.SentCur)}</span> <span class="text-slate-400">(${esc(t.SentAcc || "—")})</span></td>
            <td class="py-3 px-4 text-xs tabular-nums"><span class="font-bold">${fmt(t.RecAmt)} ${esc(t.RecCur)}</span> <span class="text-slate-400">(${esc(t.RecAcc || "—")})</span></td>
            <td class="py-3 px-4 text-xs tabular-nums font-bold">
              ${t.pendingReval ? '<span class="text-rose-700">تُحسب عند السداد</span>' : `${fmt(t.costDA)} دج`}
              ${t.feeCostDA > 0 ? `<div class="text-[10px] text-slate-500">رسوم مفصولة: ${fmt(t.feeCostDA)} دج</div>` : ""}
              ${t.fxGainDA !== null ? `<div class="text-[11px] ${t.fxGainDA >= 0 ? "text-emerald-600" : "text-rose-600"}">فرق الصرف: ${t.fxGainDA >= 0 ? "+" : ""}${fmt(t.fxGainDA)}</div>` : ""}
            </td>
            <td class="py-3 px-4 text-center whitespace-nowrap">
              ${isUnconfirmed ? `<button onclick="MaliSubscriptions.confirmAccrualPayment('${esc(t.ID)}')" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg ml-1">تأكيد الدفع</button>` : ""}
              <button onclick="openEditTransaction('${esc(t.ID)}')" class="p-1.5 text-slate-400 hover:text-indigo-600 rounded-lg" title="تعديل"><i data-lucide="pencil" class="w-4 h-4"></i></button>
              <button onclick="deleteTransaction('${esc(t.ID)}')" class="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg" title="حذف"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
            </td>
          </tr>
        `;
      }).join("");
    }

    if (mob) {
      mob.innerHTML = list.map(t => {
        const isUnconfirmed = t.origin === "ACCRUAL" && !t.accrualConfirmed;
        return `
          <div class="bg-white p-4 rounded-2xl border ${isUnconfirmed ? "border-amber-300 bg-amber-50/30" : "border-slate-200"} shadow-sm space-y-2.5">
            <div class="flex items-start justify-between gap-2">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-xs font-extrabold text-slate-700">${esc(t.Type)}</span>
                  ${valuationBadgeHtml(t)}
                </div>
                <div class="font-extrabold text-slate-900">${esc(t.Desc)}</div>
                <div class="text-xs text-slate-500">${esc(t.Date || "—")} ${t.Person ? `• <strong class="text-indigo-600">${esc(t.Person)}</strong>` : ""}</div>
                <div class="text-xs text-slate-500">${esc(t.costSourceLabel || "")}</div>
              </div>
              <div class="text-left tabular-nums shrink-0">
                <div class="font-black text-slate-900">${fmt(t.SentAmt)} ${esc(t.SentCur)}</div>
                <div class="text-xs text-slate-500">← ${fmt(t.RecAmt)} ${esc(t.RecCur)}</div>
              </div>
            </div>
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
              <span class="text-slate-600">${esc(t.SentAcc || "—")} ← ${esc(t.RecAcc || "—")} • <strong>${t.pendingReval ? "معلّق" : fmt(t.costDA) + " دج"}</strong></span>
              <div class="flex items-center gap-2">
                ${isUnconfirmed ? `<button onclick="MaliSubscriptions.confirmAccrualPayment('${esc(t.ID)}')" class="px-3 py-1.5 bg-emerald-600 text-white rounded-lg font-bold text-xs">تأكيد الدفع الفعلي</button>` : ""}
                <button onclick="openEditTransaction('${esc(t.ID)}')" class="text-indigo-600 font-bold text-xs px-2 py-1">تعديل</button>
                <button onclick="deleteTransaction('${esc(t.ID)}')" class="text-rose-600 font-bold text-xs px-2 py-1">حذف</button>
              </div>
            </div>
          </div>
        `;
      }).join("");
    }
  };

  /* ---- الأشخاص والديون + واتساب ---- */
  global.renderPeople = function (peopleMap) {
    const engine = global.lastEngineResult || {};
    const debtSum = engine.debtSummary || { receivables: [], payables: [] };
    const debtHost = $("debts-accounts-breakdown");
    if (debtHost) {
      const renderSide = (title, items, isPayable) => `
        <div class="bg-white rounded-2xl p-4 border ${isPayable ? "border-rose-200" : "border-sky-200"} shadow-sm space-y-2.5">
          <div class="font-extrabold text-sm ${isPayable ? "text-rose-800" : "text-sky-800"}">${title}</div>
          ${items.length ? items.map(it => {
            const amt = isPayable ? it.owedAmount : it.amount;
            return `<div class="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-2">
              <button type="button" onclick="openAccountTransactionsModal('${esc(it.account).replace(/'/g, "\\'")}', '${esc(it.currency)}')" class="text-right font-bold text-slate-800 hover:text-indigo-700 text-xs">${esc(it.account)}</button>
              <div class="flex items-center gap-2">
                <span class="font-black text-xs tabular-nums ${isPayable ? "text-rose-700" : "text-sky-700"}">${fmt(amt)} ${esc(it.currency)}</span>
                <button type="button" onclick="MaliUI.shareStatementWhatsApp('${esc(it.account).replace(/'/g, "\\'")}')" class="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold">واتساب</button>
              </div>
            </div>`;
          }).join("") : '<div class="text-xs text-slate-400 py-2">لا توجد أرصدة مسجلة</div>'}
        </div>`;
      debtHost.innerHTML = renderSide("ديون لنا / مستحقات", debtSum.receivables, false) +
        renderSide("ديون علينا / التزامات", debtSum.payables, true);
    }

    const names = Array.from(new Set([
      ...Object.keys(peopleMap || {}),
      ...(state.peopleContacts || []).map(p => (p.Name || "").trim()).filter(Boolean)
    ])).sort((a, b) => a.localeCompare(b, "ar"));

    if ($("people-grid")) {
      $("people-grid").innerHTML = names.map(name => {
        const contact = (state.peopleContacts || []).find(c => (c.Name || "").trim() === name) || {};
        const buckets = (peopleMap && peopleMap[name]) || {};
        const curRows = Object.keys(buckets).map(cur => {
          const b = buckets[cur], liCando = b.lent || 0, lahuIndi = (b.borrowed || 0) + (b.trust || 0), net = liCando - lahuIndi;
          return `
            <div class="flex items-center justify-between text-xs py-1 border-b border-slate-100 last:border-0 tabular-nums">
              <span class="font-bold text-slate-600">${esc(cur)}: <span class="text-emerald-700">لنا ${fmt(liCando)}</span> | <span class="text-rose-700">علينا ${fmt(lahuIndi)}</span></span>
              <span class="font-extrabold ${net >= 0 ? "text-emerald-600" : "text-rose-600"}">صافي: ${fmt(net)}</span>
            </div>`;
        }).join("") || '<div class="text-xs text-slate-400">لا توجد أرصدة ديون مسجلة</div>';

        return `
          <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm flex flex-col justify-between gap-3">
            <div>
              <div class="flex items-center justify-between mb-2 gap-2">
                <div class="font-extrabold text-slate-900">${esc(name)}</div>
                ${contact.Phone ? `<span class="text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full font-mono">${esc(contact.Phone)}</span>` : (contact.Email ? `<span class="text-[11px] text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-full">${esc(contact.Email)}</span>` : '<span class="text-[11px] text-slate-400">بدون تواصل</span>')}
              </div>
              <div class="bg-slate-50 rounded-xl p-3 space-y-1">${curRows}</div>
            </div>
            <div class="flex gap-2">
              <button onclick="openSettleForPerson('${esc(name).replace(/'/g, "\\'")}')" class="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition">تسوية / دفعة</button>
              <button onclick="MaliUI.shareStatementWhatsApp('${esc(name).replace(/'/g, "\\'")}')" class="py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition">واتساب</button>
            </div>
          </div>`;
      }).join("");
    }
  };

  /* ---- جدول الحسابات والتصنيفات ---- */
  global.renderAccounts = function (balances, remainingCostDA) {
    const tbody = $("accounts-table-rows");
    if (!tbody) return;
    const rows = [], seen = new Set();
    Object.keys(balances || {}).sort((a, b) => a.localeCompare(b, "ar")).forEach(k => {
      const [acc, cur] = k.split("|");
      seen.add(acc + "|" + cur);
      rows.push({ acc, cur, bal: balances[k] || 0, costDA: (remainingCostDA && remainingCostDA[k]) || 0 });
    });
    (state.accounts || []).forEach(a => {
      if (!a || !a.Name) return;
      const key = a.Name.trim() + "|" + (a.DefaultCur || "DA");
      if (![...seen].some(s => s.startsWith(a.Name.trim() + "|"))) {
        rows.push({ acc: a.Name.trim(), cur: a.DefaultCur || "DA", bal: balances[key] || 0, costDA: (remainingCostDA && remainingCostDA[key]) || 0 });
      }
    });

    tbody.innerHTML = rows.map(r => {
      const cat = getCat(r.acc), meta = getCatMeta(cat);
      const isPayable = cat === "payable";
      const displayBal = isPayable && r.bal < 0 ? `علينا: ${fmt(Math.abs(r.bal))}` : fmt(r.bal);
      return `
        <tr onclick="openAccountTransactionsModal('${esc(r.acc).replace(/'/g, "\\'")}', '${esc(r.cur)}')" class="hover:bg-indigo-50/50 cursor-pointer transition">
          <td class="py-3 px-4">
            <div class="font-bold text-slate-900">${esc(r.acc)}</div>
            <span class="inline-block mt-1 px-2 py-0.5 text-[10px] font-bold rounded-full border ${meta.badgeClass}">${esc(meta.label)}</span>
          </td>
          <td class="py-3 px-4 text-xs font-bold">${esc(r.cur)}</td>
          <td class="py-3 px-4 font-extrabold tabular-nums ${isPayable ? "text-rose-700" : (r.bal < 0 ? "text-rose-600" : "text-slate-900")}">${displayBal}</td>
          <td class="py-3 px-4 font-bold tabular-nums text-indigo-700">${fmt(r.costDA)} دج</td>
          <td class="py-3 px-4 text-center whitespace-nowrap" onclick="event.stopPropagation()">
            <button type="button" onclick="MaliUI.openEditAccountModal('${esc(r.acc).replace(/'/g, "\\'")}')" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg">تعديل</button>
          </td>
        </tr>`;
    }).join("");
  };

  /* ---- عرض تفاصيل الحساب المنظم (الرصيد + أزرار سريعة + سجل الحركات المرتب) ---- */
  const origOpenAccModal = global.openAccountTransactionsModal;
  global.openAccountTransactionsModal = function (accName, cur) {
    if (typeof origOpenAccModal === "function") origOpenAccModal(accName, cur);
    const meta = getCatMeta(getCat(accName));
    const cat = getCat(accName);
    const engine = global.lastEngineResult || {};
    const bal = (engine.balances && engine.balances[accName + "|" + cur]) || 0;

    if ($("liq-modal-title")) {
      $("liq-modal-title").innerHTML = `${esc(accName)} <span class="mr-1 px-2 py-0.5 text-[11px] font-bold rounded-full border ${meta.badgeClass}">${esc(meta.label)}</span>`;
    }

    const bar = $("acc-modal-actions-bar");
    if (bar) {
      bar.classList.remove("hidden");
      bar.innerHTML = `
        <button type="button" onclick="document.getElementById('quick-fix-panel').classList.toggle('hidden')" class="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl">➕ إضافة رصيد</button>
        <button type="button" onclick="MaliUI.openEditAccountModal('${esc(accName).replace(/'/g, "\\'")}')" class="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl">✏️ تعديل الحساب</button>
        <button type="button" onclick="MaliUI.shareStatementWhatsApp('${esc(accName).replace(/'/g, "\\'")}')" class="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl">📤 مشاركة كشف واتساب</button>
      `;
    }

    const defBox = $("acc-modal-deficit-hint");
    if (defBox) {
      if (cat === "liquid" && bal < -0.001) {
        const amt = Math.round(Math.abs(bal) * 100) / 100;
        defBox.classList.remove("hidden");
        defBox.innerHTML = `
          <div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs space-y-2">
            <div class="font-extrabold text-rose-900">يوجد عجز/دين غير مسدد بقيمة ${fmt(amt)} ${esc(cur)}</div>
            <div class="flex flex-wrap gap-2">
              <button type="button" onclick="MaliUI.openFixDeficitAsDebt('${esc(accName).replace(/'/g, "\\'")}', '${esc(cur)}', ${amt})" class="px-2.5 py-1.5 bg-rose-600 text-white font-bold rounded-lg">تسجيل كـ (دين علينا)</button>
              <button type="button" onclick="MaliUI.openFixDeficitAsOpening('${esc(accName).replace(/'/g, "\\'")}', '${esc(cur)}', ${amt})" class="px-2.5 py-1.5 bg-white text-rose-800 border border-rose-300 font-bold rounded-lg">إضافة رصيد افتتاحي</button>
            </div>
          </div>`;
      } else {
        defBox.classList.add("hidden");
      }
    }

    // إبقاء نموذج الرصيد الافتتاحي مطوياً حتى يضغط المستخدم على "➕ إضافة رصيد" أو يكون هناك عجز
    if ($("quick-fix-panel")) $("quick-fix-panel").classList.add("hidden");
  };

  const origOpenLiqModal = global.openLiquidityBreakdown;
  global.openLiquidityBreakdown = function () {
    if ($("acc-modal-actions-bar")) $("acc-modal-actions-bar").classList.add("hidden");
    if ($("acc-modal-deficit-hint")) $("acc-modal-deficit-hint").classList.add("hidden");
    if (typeof origOpenLiqModal === "function") origOpenLiqModal.apply(this, arguments);
  };

  /* ---- الاشتراكات ---- */
  function populateSubscriptionAccountSelects() {
    const accs = (state.accounts || []).slice();
    const payEl = $("sub-pay-acc"), expEl = $("sub-exp-acc");
    if (payEl) {
      const liq = accs.filter(a => ["liquid", "payable"].includes(getCat(a.Name)));
      const opts = (liq.length ? liq : accs).map(a => `<option value="${esc(a.Name)}">${esc(a.Name)} (${esc(a.DefaultCur || "DA")})</option>`).join("");
      const prev = payEl.value;
      payEl.innerHTML = opts;
      if ([...payEl.options].some(o => o.value === prev)) payEl.value = prev;
    }
    if (expEl) {
      const exps = accs.filter(a => getCat(a.Name) === "expense");
      const opts = (exps.length ? exps : accs).map(a => `<option value="${esc(a.Name)}">${esc(a.Name)}</option>`).join("");
      const prev = expEl.value;
      expEl.innerHTML = opts;
      if ([...expEl.options].some(o => o.value === prev)) expEl.value = prev;
    }
  }

  function toggleSubCustomDays() {
    const c = $("sub-cycle"), box = $("sub-custom-days-wrap");
    if (c && box) box.classList.toggle("hidden", c.value !== "custom");
  }

  function handleSubscriptionSubmit(e) {
    e.preventDefault();
    if (!global.MaliSubscriptions) return;
    const payload = {
      name: $("sub-name").value.trim(),
      amount: parseFloat($("sub-amount").value) || 0,
      currency: $("sub-cur").value,
      cycle: $("sub-cycle").value,
      customDays: parseInt($("sub-custom-days").value, 10) || 30,
      nextDueDate: $("sub-due").value,
      processingMode: $("sub-mode").value,
      paymentAccount: $("sub-pay-acc").value,
      expenseAccount: $("sub-exp-acc").value,
      provider: $("sub-provider").value.trim()
    };
    const editId = $("sub-edit-id").value;
    const res = editId
      ? global.MaliSubscriptions.updateSubscription(editId, payload)
      : global.MaliSubscriptions.createSubscription(payload);
    if (!res.ok) {
      if (typeof showToast === "function") showToast(res.error || "تعذر حفظ الاشتراك");
      return;
    }
    $("sub-form").reset();
    $("sub-edit-id").value = "";
    $("sub-due").value = new Date().toISOString().slice(0, 10);
    toggleSubCustomDays();
    updateSubscriptionsBadgesAndBanner();
  }

  global.MaliUI = {
    triggerPwaInstall, openPwaGuideModal, closePwaGuideModal,
    openCategoriesHelpModal, closeCategoriesHelpModal,
    openEditAccountModal, closeEditAccountModal, saveEditAccount,
    shareStatementWhatsApp, openFixDeficitAsDebt, openFixDeficitAsOpening,
    toggleSubCustomDays, handleSubscriptionSubmit,
    fillAllCurrencySelects, populateSubscriptionAccountSelects, updateSubscriptionsBadgesAndBanner
  };
  global.triggerPwaInstall = triggerPwaInstall;
  global.closePwaGuideModal = closePwaGuideModal;
  global.openCategoriesHelpModal = openCategoriesHelpModal;
  global.closeCategoriesHelpModal = closeCategoriesHelpModal;
  global.closeEditAccountModal = closeEditAccountModal;
  global.saveEditAccount = saveEditAccount;
  global.toggleSubCustomDays = toggleSubCustomDays;
  global.handleSubscriptionSubmit = handleSubscriptionSubmit;

  const origRenderAll = global.renderAll;
  global.renderAll = function () {
    fillAllCurrencySelects();
    populateSubscriptionAccountSelects();
    const res = typeof origRenderAll === "function" ? origRenderAll.apply(this, arguments) : undefined;
    updateSubscriptionsBadgesAndBanner();
    relocateCloudCardToSettings();
    return res;
  };

  window.addEventListener("DOMContentLoaded", () => setTimeout(() => {
    initTxSmartForm();
    fillAllCurrencySelects();
    populateSubscriptionAccountSelects();
    if ($("sub-due") && !$("sub-due").value) $("sub-due").value = new Date().toISOString().slice(0, 10);
    refreshInstallButtons();
    relocateCloudCardToSettings();
    updateSubscriptionsBadgesAndBanner();
  }, 20));
})(window);