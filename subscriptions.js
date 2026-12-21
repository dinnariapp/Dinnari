/* ============================================================================
 * Dinari — نظام الاشتراكات والدخل الدوري الذكي (subscriptions.js)
 * - تحديث فوري للواجهة (renderIntoContainer + updateSubscriptionsBadgesAndBanner + renderAll)
 * - مزامنة سحابية تلقائية مع cloud.js لورقة Subscriptions
 * ============================================================================ */
(function (global) {
  "use strict";

  const SUBS_STORAGE_KEY = "mali_v8_subscriptions";
  const ACCRUAL_META_KEY = "mali_v8_accrual_meta";
  const MAX_CATCHUP_CYCLES = 24;

  const CYCLE_LABELS = {
    weekly: "أسبوعي (كل 7 أيام)",
    monthly: "شهري",
    quarterly: "ربع سنوي (كل 3 أشهر)",
    yearly: "سنوي",
    custom: "مخصص (عدد أيام)"
  };

  let subscriptionsCache = null;
  let accrualMetaCache = null;

  const todayIso = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  const cleanDate = val => {
    if (typeof global.formatDateClean === "function") return global.formatDateClean(val);
    if (!val) return "";
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
  };

  const fmtNum = n => (typeof global.fmt === "function" ? global.fmt(n) : Number(n || 0).toFixed(2));
  const toast = msg => { if (typeof global.showToast === "function") global.showToast(msg); };
  const escHtml = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));

  function refreshSubscriptionsUI() {
    renderIntoContainer("subscriptions-panel-host");
    if (global.MaliUI && typeof global.MaliUI.updateSubscriptionsBadgesAndBanner === "function") {
      global.MaliUI.updateSubscriptionsBadgesAndBanner();
    }
    if (typeof global.renderAll === "function") {
      global.renderAll();
    }
  }

  function loadAccrualMeta() {
    if (accrualMetaCache && typeof accrualMetaCache === "object") return accrualMetaCache;
    try { accrualMetaCache = JSON.parse(localStorage.getItem(ACCRUAL_META_KEY) || "{}") || {}; }
    catch (e) { accrualMetaCache = {}; }
    return accrualMetaCache;
  }

  function saveAccrualMeta(txId, meta) {
    if (!txId) return;
    const map = loadAccrualMeta();
    map[String(txId)] = {
      origin: meta.origin || "ACCRUAL",
      accrualConfirmed: Boolean(meta.accrualConfirmed),
      accrualStatus: meta.accrualConfirmed ? "CONFIRMED" : "UNCONFIRMED",
      subscriptionId: meta.subscriptionId || "",
      subscriptionDueDate: meta.subscriptionDueDate || "",
      confirmedAt: meta.confirmedAt || ""
    };
    accrualMetaCache = map;
    localStorage.setItem(ACCRUAL_META_KEY, JSON.stringify(map));
  }

  function rehydrateAccrualTags(transactions) {
    if (!Array.isArray(transactions)) return;
    const map = loadAccrualMeta();
    transactions.forEach(tx => {
      if (!tx) return;
      const id = String(tx.ID || tx.id || "");
      if (!id) return;
      const m = map[id];
      if (m) {
        if (!tx.origin) tx.origin = m.origin;
        if (tx.accrualConfirmed === undefined) tx.accrualConfirmed = m.accrualConfirmed;
        if (!tx.accrualStatus) tx.accrualStatus = m.accrualStatus;
        if (!tx.subscriptionId && m.subscriptionId) tx.subscriptionId = m.subscriptionId;
        if (!tx.subscriptionDueDate && m.subscriptionDueDate) tx.subscriptionDueDate = m.subscriptionDueDate;
        if (!tx.confirmedAt && m.confirmedAt) tx.confirmedAt = m.confirmedAt;
      } else if (id.startsWith("TX-SUB-INC-") && !tx.origin) {
        tx.origin = "ACCRUAL_INCOME";
        if (tx.accrualConfirmed === undefined) tx.accrualConfirmed = false;
        tx.accrualStatus = tx.accrualConfirmed ? "CONFIRMED" : "UNCONFIRMED";
      } else if (id.startsWith("TX-SUB-") && !tx.origin) {
        tx.origin = "ACCRUAL";
        if (tx.accrualConfirmed === undefined) tx.accrualConfirmed = false;
        tx.accrualStatus = tx.accrualConfirmed ? "CONFIRMED" : "UNCONFIRMED";
      }
    });
  }

  function defaultCur() {
    if (global.MaliEngine && typeof global.MaliEngine.getDefaultCurrency === "function") {
      return global.MaliEngine.getDefaultCurrency();
    }
    return "DA";
  }

  function normalizeSubscription(sub) {
    const entryKind = sub && sub.entryKind === "income" ? "income" : "expense";
    const activeRaw = sub ? sub.active : true;
    const isActive = !(activeRaw === false || activeRaw === "false" || activeRaw === "FALSE");
    const pendRaw = sub ? sub.pendingNotification : false;
    const isPending = pendRaw === true || pendRaw === "true" || pendRaw === "TRUE";
    return {
      id: String((sub && sub.id) || ("SUB-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6))),
      entryKind,
      name: String((sub && sub.name) || "").trim(),
      amount: Math.max(0, Number(sub && sub.amount) || 0),
      currency: String((sub && sub.currency) || defaultCur()).trim() || "DA",
      cycle: (sub && CYCLE_LABELS[sub.cycle]) ? sub.cycle : "monthly",
      customDays: Math.max(1, parseInt(sub && sub.customDays, 10) || 30),
      nextDueDate: cleanDate(sub && sub.nextDueDate) || todayIso(),
      processingMode: (sub && sub.processingMode === "auto_accrual") ? "auto_accrual" : "manual_confirm",
      paymentAccount: String((sub && sub.paymentAccount) || "المحفظة الرئيسية").trim(),
      expenseAccount: String((sub && sub.expenseAccount) || (entryKind === "income" ? "دخل" : "مصاريف")).trim(),
      provider: String((sub && sub.provider) || "").trim(),
      active: isActive,
      pendingNotification: isPending,
      lastProcessedDueDate: cleanDate(sub && sub.lastProcessedDueDate),
      lastPaidDate: cleanDate(sub && sub.lastPaidDate),
      notes: String((sub && sub.notes) || "").trim(),
      createdAt: cleanDate(sub && sub.createdAt) || todayIso()
    };
  }

  function loadSubscriptions() {
    if (Array.isArray(subscriptionsCache)) return subscriptionsCache;
    let parsed = [];
    try {
      const raw = JSON.parse(localStorage.getItem(SUBS_STORAGE_KEY) || "[]");
      if (Array.isArray(raw)) parsed = raw;
    } catch (e) { parsed = []; }
    subscriptionsCache = parsed.map(normalizeSubscription);
    if (global.state) global.state.subscriptions = subscriptionsCache;
    return subscriptionsCache;
  }

  function saveSubscriptions(list) {
    subscriptionsCache = (list || []).map(normalizeSubscription);
    localStorage.setItem(SUBS_STORAGE_KEY, JSON.stringify(subscriptionsCache));
    if (global.state) global.state.subscriptions = subscriptionsCache;
    return subscriptionsCache;
  }

  function addMonthsClampedUTC(dateStr, months) {
    const p = (cleanDate(dateStr) || todayIso()).split("-");
    const y = parseInt(p[0], 10), m = parseInt(p[1], 10) - 1, d = parseInt(p[2], 10);
    const tot = y * 12 + m + months, ty = Math.floor(tot / 12), tm = ((tot % 12) + 12) % 12;
    const maxDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
    return new Date(Date.UTC(ty, tm, Math.min(d, maxDay))).toISOString().slice(0, 10);
  }

  function addDaysUTC(dateStr, days) {
    const p = (cleanDate(dateStr) || todayIso()).split("-");
    return new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10) + days)).toISOString().slice(0, 10);
  }

  function advanceCycleDate(dateStr, cycle, customDays) {
    if (cycle === "weekly") return addDaysUTC(dateStr, 7);
    if (cycle === "monthly") return addMonthsClampedUTC(dateStr, 1);
    if (cycle === "quarterly") return addMonthsClampedUTC(dateStr, 3);
    if (cycle === "yearly") return addMonthsClampedUTC(dateStr, 12);
    return addDaysUTC(dateStr, Math.max(1, parseInt(customDays, 10) || 30));
  }

  function syncTx(actionName, tx) {
    if (typeof global.postToSheet !== "function" || !tx) return;
    global.postToSheet({
      action: actionName, id: tx.ID,
      data: {
        id: tx.ID, date: tx.Date, type: tx.Type, desc: tx.Desc, person: tx.Person || "",
        sentAmt: tx.SentAmt, sentCur: tx.SentCur, sentAcc: tx.SentAcc,
        recAmt: tx.RecAmt, recCur: tx.RecCur, recAcc: tx.RecAcc,
        fee: tx.Fee || 0, dueDate: tx.DueDate || "", repeatDays: tx.repeatDays || 3,
        origin: tx.origin || "", accrualConfirmed: Boolean(tx.accrualConfirmed)
      }
    });
  }

  function notifySubsSync() {
    if (typeof global.postToSheet === "function") {
      try { global.postToSheet({ action: "SYNC_SUBSCRIPTIONS" }); } catch (e) {}
    }
  }

  function hasExistingCycleTx(subId, cycleDate, isIncome) {
    if (!global.state || !Array.isArray(global.state.transactions)) return false;
    const prefix = isIncome ? "TX-SUB-INC-" : "TX-SUB-";
    const expectedId = prefix + subId + "-" + cycleDate;
    return global.state.transactions.some(t => t && (
      String(t.ID || t.id) === expectedId ||
      (String(t.subscriptionId || "") === String(subId) && cleanDate(t.subscriptionDueDate || t.Date) === cycleDate)
    ));
  }

  function buildRecurringTx(sub, dateStr, isAccrual, cycleDate) {
    const isIncome = sub.entryKind === "income";
    const txId = isAccrual
      ? ((isIncome ? "TX-SUB-INC-" : "TX-SUB-") + sub.id + "-" + cycleDate)
      : ("TX-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5));

    const originTag = isAccrual
      ? (isIncome ? "ACCRUAL_INCOME" : "ACCRUAL")
      : (isIncome ? "INCOME_MANUAL" : "SUBSCRIPTION_MANUAL");

    const tx = isIncome
      ? {
          ID: txId, Date: dateStr, Type: "دخل",
          Desc: (isAccrual ? "دخل منتظر: " : "استلام راتب/دخل: ") + sub.name + " (" + cycleDate + ")",
          Person: sub.provider || "",
          SentAmt: 0, SentCur: sub.currency, SentAcc: "",
          RecAmt: sub.amount, RecCur: sub.currency, RecAcc: sub.paymentAccount,
          Fee: 0, DueDate: cycleDate, repeatDays: 3,
          origin: originTag, accrualConfirmed: !isAccrual,
          accrualStatus: isAccrual ? "UNCONFIRMED" : "CONFIRMED",
          subscriptionId: sub.id, subscriptionDueDate: cycleDate,
          confirmedAt: isAccrual ? "" : todayIso()
        }
      : {
          ID: txId, Date: dateStr, Type: "مصروف",
          Desc: (isAccrual ? "اشتراك مجدول: " : "سداد اشتراك: ") + sub.name + " (" + cycleDate + ")",
          Person: sub.provider || "",
          SentAmt: sub.amount, SentCur: sub.currency, SentAcc: sub.paymentAccount,
          RecAmt: sub.amount, RecCur: sub.currency, RecAcc: sub.expenseAccount || "مصاريف",
          Fee: 0, DueDate: cycleDate, repeatDays: 3,
          origin: originTag, accrualConfirmed: !isAccrual,
          accrualStatus: isAccrual ? "UNCONFIRMED" : "CONFIRMED",
          subscriptionId: sub.id, subscriptionDueDate: cycleDate,
          confirmedAt: isAccrual ? "" : todayIso()
        };

    if (isAccrual) saveAccrualMeta(txId, tx);
    return tx;
  }

  function processDueSubscriptions(referenceDate) {
    if (!global.state || !Array.isArray(global.state.transactions)) return { newlyAccruedCount: 0, dueManualAlerts: [] };
    const today = cleanDate(referenceDate) || todayIso();
    const list = loadSubscriptions();
    let changedSubs = false, changedTxs = false, newlyAccruedCount = 0;

    list.forEach(sub => {
      if (!sub.active) return;
      if (sub.processingMode === "manual_confirm") {
        const isDue = Boolean(sub.nextDueDate && sub.nextDueDate <= today);
        if (sub.pendingNotification !== isDue) { sub.pendingNotification = isDue; changedSubs = true; }
        return;
      }
      if (sub.processingMode === "auto_accrual") {
        let guard = 0;
        const isInc = sub.entryKind === "income";
        while (sub.nextDueDate && sub.nextDueDate <= today && guard < MAX_CATCHUP_CYCLES) {
          const cycleDate = sub.nextDueDate;
          if (!hasExistingCycleTx(sub.id, cycleDate, isInc)) {
            const tx = buildRecurringTx(sub, cycleDate, true, cycleDate);
            global.state.transactions.push(tx);
            syncTx("ADD_TX", tx);
            newlyAccruedCount++; changedTxs = true;
          }
          sub.lastProcessedDueDate = cycleDate;
          sub.nextDueDate = advanceCycleDate(cycleDate, sub.cycle, sub.customDays);
          sub.pendingNotification = false;
          changedSubs = true; guard++;
        }
      }
    });

    if (changedSubs) saveSubscriptions(list);
    if (changedTxs && typeof global.persistLocal === "function") global.persistLocal();
    if (changedSubs || changedTxs) refreshSubscriptionsUI();
    return { newlyAccruedCount, dueManualAlerts: getDueManualAlerts(today) };
  }

  function confirmManualSubscriptionPayment(subId, overrideAccount, paidDate) {
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!sub || !global.state || !Array.isArray(global.state.transactions)) return { ok: false, error: "تعذر التأكيد" };
    const actualDate = cleanDate(paidDate) || todayIso();
    const cycleDate = sub.nextDueDate || actualDate;
    const accName = String(overrideAccount || sub.paymentAccount || "المحفظة الرئيسية").trim();
    const tx = buildRecurringTx({ ...sub, paymentAccount: accName }, actualDate, false, cycleDate);
    global.state.transactions.push(tx);
    sub.lastPaidDate = actualDate;
    sub.lastProcessedDueDate = cycleDate;
    sub.nextDueDate = advanceCycleDate(cycleDate, sub.cycle, sub.customDays);
    sub.pendingNotification = sub.nextDueDate <= todayIso();
    saveSubscriptions(list);
    if (typeof global.persistLocal === "function") global.persistLocal();
    refreshSubscriptionsUI();
    syncTx("ADD_TX", tx);
    toast(sub.entryKind === "income"
      ? ("تم تأكيد استلام «" + sub.name + "» وإضافته للرصيد")
      : ("تم تأكيد دفع اشتراك «" + sub.name + "»"));
    return { ok: true, transaction: tx, subscription: sub };
  }

  function skipManualCycle(subId) {
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!sub) return { ok: false, error: "العنصر غير موجود" };
    const cDate = sub.nextDueDate || todayIso();
    sub.lastProcessedDueDate = cDate;
    sub.nextDueDate = advanceCycleDate(cDate, sub.cycle, sub.customDays);
    sub.pendingNotification = sub.nextDueDate <= todayIso();
    saveSubscriptions(list);
    refreshSubscriptionsUI();
    notifySubsSync();
    toast("تم تخطي دورة " + cDate + " لـ «" + sub.name + "»");
    return { ok: true, subscription: sub };
  }

  function postponeManualCycle(subId, newDate) {
    const cleanNew = cleanDate(newDate);
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!cleanNew || !sub) return { ok: false, error: "بيانات غير صالحة" };
    sub.nextDueDate = cleanNew;
    sub.pendingNotification = sub.nextDueDate <= todayIso();
    saveSubscriptions(list);
    refreshSubscriptionsUI();
    notifySubsSync();
    toast("تم تأجيل موعد «" + sub.name + "» إلى " + cleanNew);
    return { ok: true, subscription: sub };
  }

  function confirmAccrualPayment(txId, overrideAccount, actualDate) {
    if (!global.state || !Array.isArray(global.state.transactions)) return { ok: false, error: "سجل المعاملات غير جاهز" };
    const tx = global.state.transactions.find(t => t && String(t.ID || t.id) === String(txId));
    if (!tx) return { ok: false, error: "القيد غير موجود" };
    const paidDate = cleanDate(actualDate) || todayIso();
    const isIncAccrual = tx.origin === "ACCRUAL_INCOME";

    if (overrideAccount) {
      if (isIncAccrual) tx.RecAcc = String(overrideAccount).trim();
      else tx.SentAcc = String(overrideAccount).trim();
    }
    tx.accrualConfirmed = true;
    tx.accrualStatus = "CONFIRMED";
    tx.confirmedAt = paidDate;
    saveAccrualMeta(String(tx.ID || tx.id), tx);

    if (tx.subscriptionId) {
      const list = loadSubscriptions(), sub = list.find(s => s.id === tx.subscriptionId);
      if (sub) { sub.lastPaidDate = paidDate; saveSubscriptions(list); }
    }
    if (typeof global.persistLocal === "function") global.persistLocal();
    refreshSubscriptionsUI();
    syncTx("UPDATE_TX", tx);
    toast(isIncAccrual ? "تم تأكيد الاستلام الفعلي وإضافة المبلغ إلى السيولة" : "تم تأكيد الدفع الفعلي وخصمه من الحساب");
    return { ok: true, transaction: tx };
  }

  function createSubscription(data) {
    const list = loadSubscriptions(), sub = normalizeSubscription(data);
    if (!sub.name || !(sub.amount > 0)) return { ok: false, error: "الاسم والمبلغ مطلوبان" };
    list.push(sub); saveSubscriptions(list);
    processDueSubscriptions();
    refreshSubscriptionsUI();
    notifySubsSync();
    toast(sub.entryKind === "income" ? ("تمت إضافة دخل دوري «" + sub.name + "»") : ("تمت إضافة اشتراك «" + sub.name + "»"));
    return { ok: true, subscription: sub };
  }

  function updateSubscription(subId, patch) {
    const list = loadSubscriptions(), idx = list.findIndex(s => s.id === subId);
    if (idx === -1) return { ok: false, error: "العنصر غير موجود" };
    list[idx] = normalizeSubscription({ ...list[idx], ...patch, id: subId });
    saveSubscriptions(list);
    processDueSubscriptions();
    refreshSubscriptionsUI();
    notifySubsSync();
    toast(patch && patch.processingMode
      ? ("تم تحويل «" + list[idx].name + "» إلى: " + (list[idx].processingMode === "auto_accrual" ? "تسجيل تلقائي" : "تنبيه يدوي"))
      : ("تم تحديث «" + list[idx].name + "»"));
    return { ok: true, subscription: list[idx] };
  }

  function deleteSubscription(subId) {
    saveSubscriptions(loadSubscriptions().filter(s => s.id !== subId));
    refreshSubscriptionsUI();
    notifySubsSync();
    toast("تم الحذف");
    return { ok: true };
  }

  function toggleSubscriptionActive(subId) {
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!sub) return { ok: false, error: "غير موجود" };
    sub.active = !sub.active; saveSubscriptions(list);
    if (sub.active) processDueSubscriptions();
    refreshSubscriptionsUI();
    notifySubsSync();
    toast(sub.active ? "تم التفعيل" : "تم الإيقاف مؤقتاً");
    return { ok: true, subscription: sub };
  }

  function renameAccountReferences(oldName, newName) {
    const list = loadSubscriptions();
    let changed = false;
    list.forEach(s => {
      if (s.paymentAccount === oldName) { s.paymentAccount = newName; changed = true; }
      if (s.expenseAccount === oldName) { s.expenseAccount = newName; changed = true; }
    });
    if (changed) saveSubscriptions(list);
  }

  function getDueManualAlerts(refDate) {
    const today = cleanDate(refDate) || todayIso();
    return loadSubscriptions().filter(s => s.active && s.processingMode === "manual_confirm" && s.nextDueDate <= today);
  }

  function getUnconfirmedAccrualTransactions() {
    if (!global.state || !Array.isArray(global.state.transactions)) return [];
    rehydrateAccrualTags(global.state.transactions);
    return global.state.transactions.filter(t => t && (t.origin === "ACCRUAL" || t.origin === "ACCRUAL_INCOME") && !t.accrualConfirmed);
  }

  function getSummary() {
    const list = loadSubscriptions(), active = list.filter(s => s.active);
    const dueManual = getDueManualAlerts(), unconfirmed = getUnconfirmedAccrualTransactions();
    return {
      totalCount: list.length, activeCount: active.length,
      incomeCount: active.filter(s => s.entryKind === "income").length,
      expenseCount: active.filter(s => s.entryKind === "expense").length,
      dueManualCount: dueManual.length, unconfirmedAccrualCount: unconfirmed.length,
      dueManualAlerts: dueManual, unconfirmedAccrualTransactions: unconfirmed
    };
  }

  function renderIntoContainer(containerId) {
    const host = document.getElementById(containerId);
    if (!host) return;
    const subs = loadSubscriptions(), sum = getSummary();
    let html = "";

    if (sum.dueManualAlerts.length > 0) {
      html += `<div class="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2.5 mb-4">
        <div class="text-sm font-extrabold text-amber-900">⏰ مواعيد مستحقة بانتظار التأكيد (${sum.dueManualAlerts.length})</div>`;
      sum.dueManualAlerts.forEach(s => {
        const isInc = s.entryKind === "income";
        html += `<div class="bg-white rounded-xl p-3 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div class="font-extrabold text-slate-900 text-sm">${isInc ? "💰 دخل دوري:" : "🧾 اشتراك دوري:"} ${escHtml(s.name)} • <span class="${isInc ? "text-emerald-700" : "text-indigo-700"} tabular-nums">${fmtNum(s.amount)} ${escHtml(s.currency)}</span></div>
            <div class="text-xs text-slate-500">الموعد: ${escHtml(s.nextDueDate)} • ${isInc ? "إلى حساب:" : "من حساب:"} ${escHtml(s.paymentAccount)}</div>
          </div>
          <div class="flex gap-2">
            <button type="button" onclick="MaliSubscriptions.confirmManualSubscriptionPayment('${s.id}')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg">${isInc ? "تأكيد الاستلام" : "تأكيد الدفع"}</button>
            <button type="button" onclick="MaliSubscriptions.skipManualCycle('${s.id}')" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg">تخطي الدورة</button>
          </div></div>`;
      });
      html += `</div>`;
    }

    if (sum.unconfirmedAccrualTransactions.length > 0) {
      html += `<div class="bg-sky-50 border border-sky-200 rounded-2xl p-4 space-y-2.5 mb-4">
        <div class="text-sm font-extrabold text-sky-900">📌 قيود مجدولة بانتظار التأكيد الفعلي (${sum.unconfirmedAccrualTransactions.length})</div>`;
      sum.unconfirmedAccrualTransactions.forEach(tx => {
        const txId = String(tx.ID || tx.id);
        const isInc = tx.origin === "ACCRUAL_INCOME";
        html += `<div class="bg-white rounded-xl p-3 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div class="font-extrabold text-slate-900 text-sm">${escHtml(tx.Desc || (isInc ? "دخل منتظر" : "اشتراك مجدول"))}
              <span class="px-2 py-0.5 text-[10px] rounded-full ${isInc ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}">${isInc ? "دخل منتظر بانتظار الاستلام" : "اشتراك مجدول بانتظار الدفع"}</span></div>
            <div class="text-xs text-slate-500">${escHtml(cleanDate(tx.Date))} • ${fmtNum(tx.RecAmt || tx.SentAmt)} ${escHtml(tx.RecCur || tx.SentCur)} • الحساب: ${escHtml(isInc ? (tx.RecAcc || "—") : (tx.SentAcc || "—"))}</div>
          </div>
          <button type="button" onclick="MaliSubscriptions.confirmAccrualPayment('${txId}')" class="px-3 py-1.5 ${isInc ? "bg-emerald-600 hover:bg-emerald-700" : "bg-indigo-600 hover:bg-indigo-700"} text-white text-xs font-bold rounded-lg shrink-0">${isInc ? "تأكيد الاستلام الفعلي" : "تأكيد الدفع الفعلي"}</button></div>`;
      });
      html += `</div>`;
    }

    if (subs.length === 0) {
      html += `<div class="bg-white rounded-2xl p-6 border border-slate-200 text-center text-xs text-slate-400">لا توجد اشتراكات أو رواتب دورية مضافة بعد.</div>`;
    } else {
      html += `<div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">`;
      subs.forEach(sub => {
        const isInc = sub.entryKind === "income";
        const kindBadge = isInc
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">دخل / راتب دوري</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">مصروف / اشتراك دوري</span>`;
        const modeBadge = sub.processingMode === "auto_accrual"
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200">${isInc ? "قيد دخل منتظر تلقائي" : "قيد اشتراك مجدول تلقائي"}</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">تنبيه يدوي عند الموعد</span>`;
        const stBadge = sub.active
          ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700">نشط</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">متوقف</span>`;

        const nextMode = sub.processingMode === "manual_confirm" ? "auto_accrual" : "manual_confirm";
        const switchBtnLabel = sub.processingMode === "manual_confirm"
          ? "تحويل إلى تسجيل تلقائي"
          : "تحويل إلى تنبيه يدوي";

        html += `<div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="font-extrabold text-slate-900">${escHtml(sub.name)} • <span class="${isInc ? "text-emerald-700" : "text-indigo-700"} tabular-nums">${fmtNum(sub.amount)} ${escHtml(sub.currency)}</span></div>
              <div class="text-[11px] text-slate-500 mt-0.5">${escHtml(CYCLE_LABELS[sub.cycle] || sub.cycle)} • القادم: <strong class="tabular-nums">${escHtml(sub.nextDueDate)}</strong></div>
            </div>
            ${stBadge}
          </div>
          <div class="flex flex-wrap gap-1.5">${kindBadge} ${modeBadge}</div>
          <div class="text-[11px] text-slate-500 bg-slate-50 rounded-xl p-2">${isInc ? `الإيداع في: <strong>${escHtml(sub.paymentAccount)}</strong>` : `الدفع من: <strong>${escHtml(sub.paymentAccount)}</strong> ← حساب: <strong>${escHtml(sub.expenseAccount)}</strong>`}</div>
          <div class="flex flex-wrap gap-2 pt-1">
            <button type="button" onclick="MaliSubscriptions.editSubscriptionForm('${sub.id}')" class="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold rounded-lg">✏️ تعديل</button>
            <button type="button" onclick="MaliSubscriptions.updateSubscription('${sub.id}', { processingMode: '${nextMode}' })" class="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold rounded-lg">${switchBtnLabel}</button>
            <button type="button" onclick="MaliSubscriptions.toggleSubscriptionActive('${sub.id}')" class="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-lg">${sub.active ? "إيقاف" : "تفعيل"}</button>
            <button type="button" onclick="MaliSubscriptions.deleteSubscription('${sub.id}')" class="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold rounded-lg mr-auto">حذف</button>
          </div>
        </div>`;
      });
      html += `</div>`;
    }
    host.innerHTML = html;
  }

  function boot() { setTimeout(() => { loadSubscriptions(); processDueSubscriptions(); }, 0); }
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }

  function editSubscriptionForm(subId) {
    const sub = loadSubscriptions().find(s => s.id === subId);
    if (!sub) return;
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    setVal("sub-edit-id", sub.id);
    setVal("sub-kind", sub.entryKind || "expense");
    if (typeof global.toggleSubKindFields === "function") global.toggleSubKindFields();
    setVal("sub-name", sub.name);
    setVal("sub-amount", sub.amount);
    setVal("sub-cur", sub.currency);
    setVal("sub-cycle", sub.cycle);
    if (typeof global.toggleSubCustomDays === "function") global.toggleSubCustomDays();
    setVal("sub-custom-days", sub.customDays || 30);
    setVal("sub-due", sub.nextDueDate);
    setVal("sub-mode", sub.processingMode);
    setVal("sub-pay-acc", sub.paymentAccount);
    if (sub.entryKind !== "income") setVal("sub-exp-acc", sub.expenseAccount);
    setVal("sub-provider", sub.provider || "");
    const form = document.getElementById("sub-form");
    if (form) {
      const submitBtn = form.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.textContent = "حفظ التعديلات";
      form.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    toast("وضع التعديل: عدّل البيانات بالأعلى ثم اضغط «حفظ التعديلات»");
  }

  global.MaliSubscriptions = {
    CYCLE_LABELS, loadSubscriptions, saveSubscriptions, advanceCycleDate,
    processDueSubscriptions, createSubscription, updateSubscription, deleteSubscription,
    editSubscriptionForm,

  global.MaliSubscriptions = {
    CYCLE_LABELS, loadSubscriptions, saveSubscriptions, advanceCycleDate,
    processDueSubscriptions, createSubscription, updateSubscription, deleteSubscription,
    toggleSubscriptionActive, confirmManualSubscriptionPayment, skipManualCycle,
    postponeManualCycle, confirmAccrualPayment, renameAccountReferences,
    rehydrateAccrualTags, getDueManualAlerts, getUnconfirmedAccrualTransactions,
    getSummary, renderIntoContainer
  };
})(typeof window !== "undefined" ? window : globalThis);
