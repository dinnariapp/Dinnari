/* ============================================================================
 * Dinari — نظام الاشتراكات الذكي (subscriptions.js)
 * ضبط طريقة المعالجة على مستوى كل اشتراك بشكل مستقل:
 *  1) manual_confirm (التنبيه عند الاستحقاق)
 *  2) auto_accrual   (التسجيل التلقائي كاستحقاق بوسم origin: "ACCRUAL")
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

  const MODE_LABELS = {
    manual_confirm: "تنبيه فقط عند الاستحقاق (يتطلب تأكيد الدفع)",
    auto_accrual: "تسجيل تلقائي كاستحقاق (غير مؤكد حتى السداد الفعلي)"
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

  function loadAccrualMeta() {
    if (accrualMetaCache && typeof accrualMetaCache === "object") return accrualMetaCache;
    try {
      accrualMetaCache = JSON.parse(localStorage.getItem(ACCRUAL_META_KEY) || "{}") || {};
    } catch (e) { accrualMetaCache = {}; }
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
      } else if (id.startsWith("TX-SUB-") && !tx.origin) {
        tx.origin = "ACCRUAL";
        if (tx.accrualConfirmed === undefined) tx.accrualConfirmed = false;
        tx.accrualStatus = tx.accrualConfirmed ? "CONFIRMED" : "UNCONFIRMED";
      }
    });
  }

  function normalizeSubscription(sub) {
    return {
      id: String((sub && sub.id) || ("SUB-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6))),
      name: String((sub && sub.name) || "").trim(),
      amount: Math.max(0, Number(sub && sub.amount) || 0),
      currency: String((sub && sub.currency) || "DA").trim() || "DA",
      cycle: (sub && CYCLE_LABELS[sub.cycle]) ? sub.cycle : "monthly",
      customDays: Math.max(1, parseInt(sub && sub.customDays, 10) || 30),
      nextDueDate: cleanDate(sub && sub.nextDueDate) || todayIso(),
      processingMode: (sub && sub.processingMode === "auto_accrual") ? "auto_accrual" : "manual_confirm",
      paymentAccount: String((sub && sub.paymentAccount) || "المحفظة الرئيسية").trim(),
      expenseAccount: String((sub && sub.expenseAccount) || "مصاريف").trim(),
      provider: String((sub && sub.provider) || "").trim(),
      active: (sub && sub.active !== undefined) ? Boolean(sub.active) : true,
      pendingNotification: Boolean(sub && sub.pendingNotification),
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
      action: actionName,
      id: tx.ID,
      data: {
        id: tx.ID, date: tx.Date, type: tx.Type, desc: tx.Desc, person: tx.Person || "",
        sentAmt: tx.SentAmt, sentCur: tx.SentCur, sentAcc: tx.SentAcc,
        recAmt: tx.RecAmt, recCur: tx.RecCur, recAcc: tx.RecAcc,
        fee: tx.Fee || 0, dueDate: tx.DueDate || "", repeatDays: tx.repeatDays || 3,
        origin: tx.origin || "", accrualConfirmed: Boolean(tx.accrualConfirmed)
      }
    });
  }

  function hasExistingCycleTx(subId, cycleDate) {
    if (!global.state || !Array.isArray(global.state.transactions)) return false;
    const expectedId = "TX-SUB-" + subId + "-" + cycleDate;
    return global.state.transactions.some(t => t && (String(t.ID || t.id) === expectedId || (String(t.subscriptionId || "") === String(subId) && cleanDate(t.subscriptionDueDate || t.Date) === cycleDate)));
  }

  function buildExpenseTx(sub, dateStr, isAccrual, cycleDate) {
    const txId = isAccrual ? ("TX-SUB-" + sub.id + "-" + cycleDate) : ("TX-" + Date.now() + "-" + Math.random().toString(36).slice(2, 5));
    const tx = {
      ID: txId, Date: dateStr, Type: "مصروف",
      Desc: (isAccrual ? "استحقاق اشتراك: " : "سداد اشتراك: ") + sub.name + " (" + cycleDate + ")",
      Person: sub.provider || "",
      SentAmt: sub.amount, SentCur: sub.currency, SentAcc: sub.paymentAccount,
      RecAmt: sub.amount, RecCur: sub.currency, RecAcc: sub.expenseAccount || "مصاريف",
      Fee: 0, DueDate: cycleDate, repeatDays: 3,
      origin: isAccrual ? "ACCRUAL" : "SUBSCRIPTION_MANUAL",
      accrualConfirmed: !isAccrual,
      accrualStatus: isAccrual ? "UNCONFIRMED" : "CONFIRMED",
      subscriptionId: sub.id,
      subscriptionDueDate: cycleDate,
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
        while (sub.nextDueDate && sub.nextDueDate <= today && guard < MAX_CATCHUP_CYCLES) {
          const cycleDate = sub.nextDueDate;
          if (!hasExistingCycleTx(sub.id, cycleDate)) {
            const tx = buildExpenseTx(sub, cycleDate, true, cycleDate);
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
    if ((changedSubs || changedTxs) && typeof global.renderAll === "function") global.renderAll();
    return { newlyAccruedCount, dueManualAlerts: getDueManualAlerts(today) };
  }

  function confirmManualSubscriptionPayment(subId, overridePayAcc, paidDate) {
    const list = loadSubscriptions();
    const sub = list.find(s => s.id === subId);
    if (!sub || !global.state || !Array.isArray(global.state.transactions)) return { ok: false, error: "تعذر تأكيد الدفع" };
    const actualDate = cleanDate(paidDate) || todayIso();
    const cycleDate = sub.nextDueDate || actualDate;
    const payAcc = String(overridePayAcc || sub.paymentAccount || "المحفظة الرئيسية").trim();
    const tx = buildExpenseTx({ ...sub, paymentAccount: payAcc }, actualDate, false, cycleDate);
    global.state.transactions.push(tx);
    sub.lastPaidDate = actualDate;
    sub.lastProcessedDueDate = cycleDate;
    sub.nextDueDate = advanceCycleDate(cycleDate, sub.cycle, sub.customDays);
    sub.pendingNotification = sub.nextDueDate <= todayIso();
    saveSubscriptions(list);
    if (typeof global.persistLocal === "function") global.persistLocal();
    if (typeof global.renderAll === "function") global.renderAll();
    syncTx("ADD_TX", tx);
    toast("تم تأكيد دفع اشتراك «" + sub.name + "» وتحديث الدورة القادمة");
    return { ok: true, transaction: tx, subscription: sub };
  }

  function skipManualCycle(subId) {
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!sub) return { ok: false, error: "الاشتراك غير موجود" };
    const cDate = sub.nextDueDate || todayIso();
    sub.lastProcessedDueDate = cDate;
    sub.nextDueDate = advanceCycleDate(cDate, sub.cycle, sub.customDays);
    sub.pendingNotification = sub.nextDueDate <= todayIso();
    saveSubscriptions(list);
    if (typeof global.renderAll === "function") global.renderAll();
    toast("تم تخطي دورة " + cDate + " لاشتراك «" + sub.name + "»");
    return { ok: true, subscription: sub };
  }

  function postponeManualCycle(subId, newDate) {
    const cleanNew = cleanDate(newDate);
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!cleanNew || !sub) return { ok: false, error: "بيانات غير صالحة" };
    sub.nextDueDate = cleanNew;
    sub.pendingNotification = sub.nextDueDate <= todayIso();
    saveSubscriptions(list);
    if (typeof global.renderAll === "function") global.renderAll();
    toast("تم تأجيل اشتراك «" + sub.name + "» إلى " + cleanNew);
    return { ok: true, subscription: sub };
  }

  function confirmAccrualPayment(txId, overridePayAcc, paidDate) {
    if (!global.state || !Array.isArray(global.state.transactions)) return { ok: false, error: "سجل المعاملات غير جاهز" };
    const tx = global.state.transactions.find(t => t && String(t.ID || t.id) === String(txId));
    if (!tx) return { ok: false, error: "القيد غير موجود" };
    const actualDate = cleanDate(paidDate) || todayIso();
    if (overridePayAcc) tx.SentAcc = String(overridePayAcc).trim();
    tx.accrualConfirmed = true;
    tx.accrualStatus = "CONFIRMED";
    tx.confirmedAt = actualDate;
    saveAccrualMeta(String(tx.ID || tx.id), tx);
    if (tx.subscriptionId) {
      const list = loadSubscriptions(), sub = list.find(s => s.id === tx.subscriptionId);
      if (sub) { sub.lastPaidDate = actualDate; saveSubscriptions(list); }
    }
    if (typeof global.persistLocal === "function") global.persistLocal();
    if (typeof global.renderAll === "function") global.renderAll();
    syncTx("UPDATE_TX", tx);
    toast("تم تأكيد الدفع الفعلي وخصمه من الحساب");
    return { ok: true, transaction: tx };
  }

  function createSubscription(data) {
    const list = loadSubscriptions(), sub = normalizeSubscription(data);
    if (!sub.name || !(sub.amount > 0)) return { ok: false, error: "اسم الاشتراك والمبلغ مطلوبان" };
    list.push(sub); saveSubscriptions(list);
    processDueSubscriptions();
    toast("تمت إضافة اشتراك «" + sub.name + "»");
    return { ok: true, subscription: sub };
  }

  function updateSubscription(subId, patch) {
    const list = loadSubscriptions(), idx = list.findIndex(s => s.id === subId);
    if (idx === -1) return { ok: false, error: "الاشتراك غير موجود" };
    list[idx] = normalizeSubscription({ ...list[idx], ...patch, id: subId });
    saveSubscriptions(list);
    processDueSubscriptions();
    toast("تم تحديث اشتراك «" + list[idx].name + "»");
    return { ok: true, subscription: list[idx] };
  }

  function deleteSubscription(subId) {
    saveSubscriptions(loadSubscriptions().filter(s => s.id !== subId));
    if (typeof global.renderAll === "function") global.renderAll();
    toast("تم حذف الاشتراك");
    return { ok: true };
  }

  function toggleSubscriptionActive(subId) {
    const list = loadSubscriptions(), sub = list.find(s => s.id === subId);
    if (!sub) return { ok: false, error: "الاشتراك غير موجود" };
    sub.active = !sub.active; saveSubscriptions(list);
    if (sub.active) processDueSubscriptions(); else if (typeof global.renderAll === "function") global.renderAll();
    toast(sub.active ? "تم تفعيل الاشتراك" : "تم إيقاف الاشتراك مؤقتاً");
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
    return global.state.transactions.filter(t => t && t.origin === "ACCRUAL" && !t.accrualConfirmed);
  }

  function getSummary() {
    const list = loadSubscriptions(), active = list.filter(s => s.active);
    const dueManual = getDueManualAlerts(), unconfirmed = getUnconfirmedAccrualTransactions();
    return {
      totalCount: list.length, activeCount: active.length,
      manualModeCount: active.filter(s => s.processingMode === "manual_confirm").length,
      autoAccrualModeCount: active.filter(s => s.processingMode === "auto_accrual").length,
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
        <div class="text-sm font-extrabold text-amber-900">⏰ اشتراكات مستحقة بانتظار تأكيد الدفع (${sum.dueManualAlerts.length})</div>`;
      sum.dueManualAlerts.forEach(s => {
        html += `<div class="bg-white rounded-xl p-3 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div><div class="font-extrabold text-slate-900 text-sm">${escHtml(s.name)} • <span class="text-indigo-700 tabular-nums">${fmtNum(s.amount)} ${escHtml(s.currency)}</span></div>
          <div class="text-xs text-slate-500">الموعد: ${escHtml(s.nextDueDate)} • من حساب: ${escHtml(s.paymentAccount)}</div></div>
          <div class="flex gap-2">
            <button type="button" onclick="MaliSubscriptions.confirmManualSubscriptionPayment('${s.id}')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg">تأكيد الدفع</button>
            <button type="button" onclick="MaliSubscriptions.skipManualCycle('${s.id}')" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg">تخطي الدورة</button>
          </div></div>`;
      });
      html += `</div>`;
    }

    if (sum.unconfirmedAccrualTransactions.length > 0) {
      html += `<div class="bg-sky-50 border border-sky-200 rounded-2xl p-4 space-y-2.5 mb-4">
        <div class="text-sm font-extrabold text-sky-900">📌 استحقاقات تلقائية غير مؤكدة الدفع (${sum.unconfirmedAccrualTransactions.length})</div>`;
      sum.unconfirmedAccrualTransactions.forEach(tx => {
        const txId = String(tx.ID || tx.id);
        html += `<div class="bg-white rounded-xl p-3 border border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div><div class="font-extrabold text-slate-900 text-sm">${escHtml(tx.Desc || "استحقاق اشتراك")}
            <span class="px-2 py-0.5 text-[10px] rounded-full bg-amber-100 text-amber-800">استحقاق تلقائي (غير مؤكد)</span></div>
          <div class="text-xs text-slate-500">${escHtml(cleanDate(tx.Date))} • ${fmtNum(tx.RecAmt || tx.SentAmt)} ${escHtml(tx.RecCur || tx.SentCur)} • الحساب: ${escHtml(tx.SentAcc || "—")}</div></div>
          <button type="button" onclick="MaliSubscriptions.confirmAccrualPayment('${txId}')" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg shrink-0">تأكيد الدفع الفعلي</button></div>`;
      });
      html += `</div>`;
    }

    if (subs.length === 0) {
      html += `<div class="bg-white rounded-2xl p-6 border border-slate-200 text-center text-xs text-slate-400">لا توجد اشتراكات دورية مضافة بعد.</div>`;
    } else {
      html += `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">`;
      subs.forEach(sub => {
        const modeBadge = sub.processingMode === "auto_accrual"
          ? `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200">تسجيل تلقائي كاستحقاق</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">تنبيه يدوي عند الاستحقاق</span>`;
        const stBadge = sub.active
          ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700">نشط</span>`
          : `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">متوقف</span>`;
        html += `<div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div><div class="font-extrabold text-slate-900">${escHtml(sub.name)} • <span class="text-indigo-700 tabular-nums">${fmtNum(sub.amount)} ${escHtml(sub.currency)}</span></div>
            <div class="text-[11px] text-slate-500 mt-0.5">${escHtml(CYCLE_LABELS[sub.cycle] || sub.cycle)} • القادم: <strong class="tabular-nums">${escHtml(sub.nextDueDate)}</strong></div></div>
            ${stBadge}
          </div>
          <div class="flex flex-wrap gap-1.5">${modeBadge}</div>
          <div class="text-[11px] text-slate-500 bg-slate-50 rounded-xl p-2">الدفع من: <strong>${escHtml(sub.paymentAccount)}</strong> ← حساب المصروف: <strong>${escHtml(sub.expenseAccount)}</strong></div>
          <div class="flex flex-wrap gap-2 pt-1">
            <button type="button" onclick="MaliSubscriptions.updateSubscription('${sub.id}', { processingMode: '${sub.processingMode === "manual_confirm" ? "auto_accrual" : "manual_confirm"}' })" class="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-bold rounded-lg">تبديل المعالجة</button>
            <button type="button" onclick="MaliSubscriptions.toggleSubscriptionActive('${sub.id}')" class="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold rounded-lg">${sub.active ? "إيقاف" : "تفعيل"}</button>
            <button type="button" onclick="MaliSubscriptions.deleteSubscription('${sub.id}')" class="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold rounded-lg mr-auto">حذف</button>
          </div></div>`;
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

  global.MaliSubscriptions = {
    CYCLE_LABELS, MODE_LABELS, loadSubscriptions, saveSubscriptions, advanceCycleDate,
    processDueSubscriptions, createSubscription, updateSubscription, deleteSubscription,
    toggleSubscriptionActive, confirmManualSubscriptionPayment, skipManualCycle,
    postponeManualCycle, confirmAccrualPayment, renameAccountReferences,
    rehydrateAccrualTags, getDueManualAlerts, getUnconfirmedAccrualTransactions,
    getSummary, renderIntoContainer
  };
})(typeof window !== "undefined" ? window : globalThis);