/* ============================================================================
 * Dinari — التذكيرات الذكية والإرسال التلقائي الدوري بالبريد + واتساب (reminders.js)
 * - يدعم حسابات الديون القياسية والمخصصة (receivable / payable)
 * - يربط كل دين بسجل state.reminders (DueDate, RepeatDays, Status, LastSent, AutoEmail)
 * - يوقف الإرسال التلقائي فوراً عند «تم السداد» (PAID) أو «تأجيل الموعد»
 * - يرسل دفعات البريد المستحقة إلى Google Apps Script (TRIGGER_EMAIL_REMINDERS)
 * ============================================================================ */
(function (global) {
  "use strict";

  const $ = id => document.getElementById(id);
  const DAY = 864e5;
  const AUTO_EMAIL_PREFS_KEY = "dinari_rem_autoemail_prefs";
  const LEGACY_KIND = { "إقراض": "lent", "اقتراض": "borrowed", "إقتراض": "borrowed", "أمانات": "trust" };

  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  }[c]));
  const num = v => Number(String(v == null ? "" : v).replace(/,/g, "")) || 0;
  const pd = v => {
    if (!v) return null;
    const s = String(v).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const p = s.split("-");
      return new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10));
    }
    const d = new Date(v);
    if (isNaN(d.getTime())) return null;
    d.setHours(0, 0, 0, 0);
    return d;
  };
  const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const todayStr = () => iso(today());

  let items = [];
  let autoEmailInFlight = false;

  function loadAutoEmailPrefs() {
    try {
      const o = JSON.parse(localStorage.getItem(AUTO_EMAIL_PREFS_KEY) || "{}");
      return (o && typeof o === "object") ? o : {};
    } catch (e) { return {}; }
  }

  function saveAutoEmailPref(key, enabled) {
    const prefs = loadAutoEmailPrefs();
    prefs[key] = Boolean(enabled);
    localStorage.setItem(AUTO_EMAIL_PREFS_KEY, JSON.stringify(prefs));
  }

  function getAccCategory(accName) {
    const clean = String(accName || "").trim();
    if (!clean) return "";
    if (global.MaliEngine && typeof global.MaliEngine.getAccountCategory === "function") {
      return global.MaliEngine.getAccountCategory(clean);
    }
    const acc = (state.accounts || []).find(a => a && String(a.Name).trim() === clean);
    return acc ? String(acc.Category || "").toLowerCase() : "";
  }

  function detectDebtKind(accName) {
    if (!accName) return "";
    if (LEGACY_KIND[accName]) return LEGACY_KIND[accName];
    const cat = getAccCategory(accName);
    if (cat === "receivable") return "lent";
    if (cat === "payable") return accName.includes("أمان") ? "trust" : "borrowed";
    return "";
  }

  function contactOf(name) {
    return (state.peopleContacts || []).find(x => String(x.Name || "").trim() === String(name || "").trim()) || {};
  }

  function emailOf(name, rem) {
    const c = contactOf(name);
    return String((c && c.Email) || (rem && rem.Email) || "").trim();
  }

  function phoneOf(name) {
    const c = contactOf(name);
    let p = String((c && c.Phone) || "").replace(/[^\d+]/g, "");
    if (p.startsWith("+")) p = p.slice(1);
    else if (p.startsWith("00")) p = p.slice(2);
    else if (p.startsWith("0")) p = "213" + p.slice(1);
    return p;
  }

  function buildReminderEmailContent(b) {
    const duePart = b.due ? ` بتاريخ استحقاق ${formatDateClean(b.due)}` : "";
    const subject = `تذكير ودّي بموعد السداد — ${fmt(b.bal)} ${b.cur}`;
    const body = [
      `السلام عليكم ${b.person}،`,
      ``,
      `هذا تذكير ودّي بخصوص المبلغ المستحق: ${fmt(b.bal)} ${b.cur}${duePart}.`,
      b.tx && b.tx.Desc ? `البيان: ${b.tx.Desc}` : ``,
      ``,
      `في حال تم السداد أو كنت بحاجة لتأجيل الموعد، يُرجى إعلامنا بذلك مشكوراً.`,
      `مع أطيب التحيات.`
    ].filter(Boolean).join("\n");
    return { subject, body };
  }

  function syncReminderRecord(b) {
    if (!Array.isArray(state.reminders)) state.reminders = [];
    const typeLabel = b.kind === "lent" ? "لي عنده" : (b.kind === "trust" ? "أمانة له" : "له عندي");
    const cEmail = emailOf(b.person);
    let rem = state.reminders.find(r =>
      r && String(r.Person || "").trim() === b.person &&
      String(r.Currency || "DA").trim() === b.cur &&
      (r.Type === typeLabel || (b.kind === "lent" && r.Type === "لي عنده") || (b.kind !== "lent" && r.Type !== "لي عنده"))
    );

    const prefs = loadAutoEmailPrefs();
    const prefKey = `${b.person}|${b.cur}|${b.kind}`;

    if (!rem) {
      const dueStr = b.due ? formatDateClean(b.due) : "";
      const repDays = (b.tx && (parseInt(b.tx.repeatDays || b.tx.RepeatDays, 10) || 3)) || 3;
      rem = {
        ID: "REM-" + b.person + "-" + b.cur + "-" + b.kind,
        Person: b.person,
        Email: cEmail,
        Amount: Math.round(b.bal * 100) / 100,
        Currency: b.cur,
        Type: typeLabel,
        DueDate: dueStr,
        RepeatDays: repDays,
        Status: "ACTIVE",
        LastSent: "",
        Note: (b.tx && b.tx.Desc) || ""
      };
      state.reminders.push(rem);
    } else {
      if (cEmail && rem.Email !== cEmail) rem.Email = cEmail;
      rem.Amount = Math.round(b.bal * 100) / 100;
      if (b.due && !rem.DueDate) rem.DueDate = formatDateClean(b.due);
      if (!rem.RepeatDays) rem.RepeatDays = 3;
      if (b.tx && b.tx.DueDate && formatDateClean(b.tx.DueDate) !== formatDateClean(rem.DueDate)) {
        rem.DueDate = formatDateClean(b.tx.DueDate);
      }
    }

    const defaultAuto = b.kind === "lent" && Boolean(rem.Email);
    const autoEnabled = prefs[prefKey] !== undefined ? Boolean(prefs[prefKey]) : defaultAuto;
    rem.AutoEmail = autoEnabled;
    b.rem = rem;
    b.due = rem.DueDate || b.due;
    b.repeatDays = Math.max(1, parseInt(rem.RepeatDays, 10) || 3);
    b.lastSent = formatDateClean(rem.LastSent || "");
    b.status = rem.Status === "PAID" ? "PAID" : "ACTIVE";
    b.email = rem.Email || cEmail;
    b.autoEmail = b.status === "ACTIVE" && autoEnabled;
    b.prefKey = prefKey;
  }

  function compute() {
    const B = {};
    const add = (p, cur, kind, amt, t) => {
      const k = p + "|" + cur + "|" + kind;
      const b = B[k] || (B[k] = { person: p, cur: cur || "DA", kind, bal: 0, due: null, tx: null });
      b.bal += amt;
      if (amt > 0) {
        b.tx = t;
        if (pd(t.DueDate)) b.due = formatDateClean(t.DueDate);
      }
    };

    const sortedTx = (state.transactions || []).slice().sort((a, b) =>
      String(a.Date || "").slice(0, 10).localeCompare(String(b.Date || "").slice(0, 10))
    );

    for (const t of sortedTx) {
      const p = String(t.Person || "").trim();
      if (!p) continue;
      const rKind = detectDebtKind(t.RecAcc);
      const sKind = detectDebtKind(t.SentAcc);

      if (rKind === "lent") add(p, t.RecCur, "lent", num(t.RecAmt), t);
      if (sKind === "lent") add(p, t.SentCur, "lent", -num(t.SentAmt), t);

      if (sKind === "borrowed" || sKind === "trust") {
        if (t.Type !== "تسوية" && rKind !== "borrowed" && rKind !== "trust") {
          add(p, t.SentCur, sKind, num(t.SentAmt), t);
        } else {
          add(p, t.SentCur, sKind, -num(t.SentAmt), t);
        }
      }
      if (rKind === "borrowed" || rKind === "trust") {
        const isRepay = (num(t.SentAmt) > 0 && Boolean(t.SentAcc)) || t.Type === "تسوية";
        add(p, t.RecCur, rKind, isRepay ? -num(t.RecAmt) : num(t.RecAmt), t);
      }
    }

    // مزامنة الديون التي تم سدادها بالكامل عبر المعاملات لإيقاف الإرسال التلقائي
    if (Array.isArray(state.reminders)) {
      state.reminders.forEach(r => {
        if (!r || r.Status === "PAID") return;
        const kindGuess = r.Type === "لي عنده" ? "lent" : (String(r.Type || "").includes("أمان") ? "trust" : "borrowed");
        const k = `${String(r.Person || "").trim()}|${String(r.Currency || "DA").trim()}|${kindGuess}`;
        if (B[k] && B[k].bal <= 0.005) {
          r.Status = "PAID";
        }
      });
    }

    return Object.values(B)
      .filter(b => b.bal > 0.005)
      .map(b => {
        syncReminderRecord(b);
        const d = pd(b.due);
        b.days = d ? Math.round((d - today()) / DAY) : null;
        return b;
      })
      .filter(b => b.status !== "PAID")
      .sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9));
  }

  function isDueForAutoEmail(b) {
    if (!b || b.status !== "ACTIVE" || !b.autoEmail) return false;
    if (!b.email || !/@/.test(b.email)) return false;
    if (!b.due || b.days === null || b.days > 0) return false;
    if (!b.lastSent) return true;
    const lastD = pd(b.lastSent);
    if (!lastD) return true;
    const diffDays = Math.round((today() - lastD) / DAY);
    return diffDays >= Math.max(1, b.repeatDays || 3);
  }

  async function checkAndTriggerDueEmails(manual = false) {
    if (autoEmailInFlight) return { sentCount: 0 };
    if (!navigator.onLine) {
      if (manual && typeof showToast === "function") showToast("يلزم اتصال بالإنترنت لإرسال التذكيرات");
      return { sentCount: 0 };
    }

    const dueItems = items.filter(isDueForAutoEmail);
    if (dueItems.length === 0) {
      if (manual && typeof showToast === "function") showToast("لا توجد رسائل بريد مستحقة للإرسال اليوم");
      return { sentCount: 0 };
    }

    const url = (state.webAppUrl || "").trim();
    if (!url) {
      if (manual && typeof showToast === "function") showToast("أضف رابط Apps Script في الإعدادات لتفعيل الإرسال التلقائي المباشر");
      return { sentCount: 0, missingUrl: true };
    }

    autoEmailInFlight = true;
    try {
      const tStr = todayStr();
      const payloadItems = dueItems.map(b => {
        const msg = buildReminderEmailContent(b);
        return {
          id: b.rem.ID,
          person: b.person,
          email: b.email,
          amount: b.bal,
          currency: b.cur,
          dueDate: formatDateClean(b.due),
          repeatDays: b.repeatDays,
          subject: msg.subject,
          body: msg.body
        };
      });

      await fetch(url, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({
          action: "TRIGGER_EMAIL_REMINDERS",
          reminders: payloadItems,
          userEmail: state.licenseEmail || "",
          deviceId: state.deviceId || ""
        })
      });

      dueItems.forEach(b => {
        b.rem.LastSent = tStr;
        b.lastSent = tStr;
      });
      if (typeof persistLocal === "function") persistLocal();
      if (typeof postToSheet === "function") postToSheet({ action: "SYNC_REMINDERS" });
      renderReminders();
      if (typeof showToast === "function") showToast(`تم إرسال ${dueItems.length} تذكير بالبريد الإلكتروني بنجاح`);
      return { sentCount: dueItems.length };
    } catch (e) {
      if (manual && typeof showToast === "function") showToast("تعذر إرسال تذكيرات البريد: " + e.message);
      return { sentCount: 0, error: e.message };
    } finally {
      autoEmailInFlight = false;
    }
  }

  function toggleAutoEmailForItem(idx) {
    const b = items[idx];
    if (!b || !b.rem) return;
    if (!b.email && !b.autoEmail) {
      if (typeof showToast === "function") showToast("أضف البريد الإلكتروني للشخص أولاً في تبويب «الأشخاص والديون»");
      return;
    }
    const nextVal = !b.autoEmail;
    saveAutoEmailPref(b.prefKey, nextVal);
    b.rem.AutoEmail = nextVal;
    b.autoEmail = nextVal;
    if (typeof persistLocal === "function") persistLocal();
    renderReminders();
    if (typeof showToast === "function") showToast(nextVal ? `تم تفعيل الإرسال التلقائي لـ ${b.person}` : `تم إيقاف الإرسال التلقائي لـ ${b.person}`);
  }

  function markPaidByIndex(idx) {
    const b = items[idx];
    if (!b || !b.rem) return;
    b.rem.Status = "PAID";
    b.rem.AutoEmail = false;
    saveAutoEmailPref(b.prefKey, false);
    if (typeof persistLocal === "function") persistLocal();
    try { postToSheet({ action: "MARK_PAID", id: b.rem.ID }); } catch (e) {}
    renderAll();
    if (typeof showToast === "function") showToast(`تم تسجيل سداد دين ${b.person} وإيقاف التذكيرات`);
  }

  const dueTxt = b => b.days == null ? "بدون موعد" : b.days < 0 ? `متأخر ${-b.days} يوم` : b.days === 0 ? "اليوم" : `بعد ${b.days} يوم`;
  const chip = b => b.days == null ? "bg-slate-100 text-slate-600" : b.days < 0 ? "bg-rose-100 text-rose-700" : b.days <= 3 ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700";
  const msgRemind = b => `السلام عليكم ${b.person}، تذكير ودّي بمبلغ ${fmt(b.bal)} ${b.cur}${b.due ? " المتفق على سداده يوم " + formatDateClean(b.due) : ""}. إن احتجت تأجيلاً فأخبرني بالموعد الجديد. شكراً لك.`;
  const msgPost = (b, d) => `السلام عليكم ${b.person}، تم اعتماد تأجيل سداد مبلغ ${fmt(b.bal)} ${b.cur} إلى يوم ${d}. شكراً لتفهمك.`;
  const wa = (b, m) => `https://wa.me/${phoneOf(b.person)}?text=${encodeURIComponent(m)}`;
  const mailtoLink = b => {
    const c = buildReminderEmailContent(b);
    return `mailto:${encodeURIComponent(b.email)}?subject=${encodeURIComponent(c.subject)}&body=${encodeURIComponent(c.body)}`;
  };
  const cal = b => {
    const d = pd(b.due) || today(), e = new Date(d.getTime() + DAY), f = x => iso(x).replace(/-/g, "");
    const t = `${b.kind === "trust" ? "سداد أمانة" : "سداد قرض"}: ${b.person} - ${fmt(b.bal)} ${b.cur}`;
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(t)}&dates=${f(d)}/${f(e)}&details=${encodeURIComponent("تذكير من تطبيق Dinari")}`;
  };

  function card(b, i) {
    const lent = b.kind === "lent";
    const label = lent ? "لك عنده" : b.kind === "trust" ? "عليك (أمانة)" : "عليك (قرض)";
    const col = lent ? "text-emerald-700 bg-emerald-50" : "text-rose-700 bg-rose-50";
    const hasPhone = !!phoneOf(b.person);
    const hasEmail = !!(b.email && /@/.test(b.email));
    const btn = (cls, txt, attr) => `<button ${attr} class="flex-1 min-w-[45%] py-2.5 px-3 rounded-xl font-bold text-xs ${cls}">${txt}</button>`;
    const link = (cls, txt, href) => `<a href="${href}" target="_blank" rel="noopener" class="flex-1 min-w-[45%] py-2.5 px-3 rounded-xl font-bold text-xs text-center ${cls}">${txt}</a>`;

    const autoBadge = !hasEmail
      ? `<span class="text-[11px] font-bold text-slate-500">📧 أضف بريده الإلكتروني لتفعيل التذكير التلقائي</span>`
      : (b.autoEmail
        ? `<span class="text-[11px] font-bold text-emerald-700">📧 الإرسال التلقائي مفعّل (كل ${b.repeatDays} أيام)</span>`
        : `<span class="text-[11px] font-bold text-amber-700">⏸️ الإرسال التلقائي متوقف مؤقتاً</span>`);

    const lastSentText = b.lastSent ? `آخر رسالة أُرسلت: ${esc(b.lastSent)}` : "لم تُرسل رسالة بالبريد بعد";

    return `
      <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="font-extrabold text-lg text-slate-900">${esc(b.person)}</div>
            <span class="inline-block mt-1 px-2.5 py-0.5 text-xs font-bold rounded-full ${col}">${label}</span>
          </div>
          <div class="text-left">
            <div class="font-black text-xl tabular-nums text-slate-900">${fmt(b.bal)} <span class="text-sm text-slate-500">${esc(b.cur)}</span></div>
            <span class="inline-block mt-1 px-2.5 py-0.5 text-xs font-bold rounded-full ${chip(b)}">${dueTxt(b)}${b.due ? " • " + formatDateClean(b.due) : ""}</span>
          </div>
        </div>

        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
          <div class="flex flex-wrap items-center justify-between gap-1.5">
            ${autoBadge}
            ${hasEmail ? `<button type="button" data-rem-toggle-auto="${i}" class="px-2 py-1 rounded-lg text-[10px] font-bold ${b.autoEmail ? "bg-amber-100 text-amber-800 hover:bg-amber-200" : "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"}">${b.autoEmail ? "إيقاف البريد التلقائي" : "تفعيل البريد التلقائي"}</button>` : ""}
          </div>
          <div class="text-[11px] text-slate-500">${lastSentText}${hasEmail ? ` • <span dir="ltr">${esc(b.email)}</span>` : ""}</div>
        </div>

        <div class="flex flex-wrap gap-2">
          ${lent ? (hasPhone ? link("bg-emerald-600 text-white", "تذكير عبر واتساب", wa(b, msgRemind(b))) : btn("bg-slate-100 text-slate-500", "أضف هاتفه في «الأشخاص»", "disabled")) : link("bg-indigo-600 text-white", "أضفه إلى تقويمي", cal(b))}
          ${lent && hasEmail ? link("bg-sky-50 text-sky-800 border border-sky-200", "إرسال بريد الآن", mailtoLink(b)) : ""}
          ${btn("bg-amber-50 text-amber-800 border border-amber-200", "تأجيل / تكرار الموعد", `data-rem-post="${i}"`)}
          ${btn("bg-indigo-50 text-indigo-800 border border-indigo-200", "تسجيل دفعة مالية", `data-rem-settle="${i}"`)}
          ${btn("bg-slate-900 text-white", "تم السداد (إيقاف التذكير)", `data-rem-paid="${i}"`)}
        </div>
      </div>`;
  }

  function banner() {
    const el = $("dash-reminders-alert");
    if (!el) return;
    const due = items.filter(b => b.days != null && b.days <= 0);
    const soon = items.filter(b => b.days != null && b.days > 0 && b.days <= 3);
    if (!due.length && !soon.length) { el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    el.innerHTML = `<div class="font-bold text-sm text-amber-900">⏰ ${due.length ? `لديك ${due.length} مستحقات اليوم أو متأخرة` : ""}${due.length && soon.length ? " و" : ""}${soon.length ? `${soon.length} قريبة خلال 3 أيام` : ""}</div>
      <button onclick="switchTab('reminders')" class="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl shrink-0">عرض التذكيرات ←</button>`;
    try {
      const k = "dinari_notif_day", t = iso(new Date());
      if (due.length && "Notification" in window && Notification.permission === "granted" && localStorage.getItem(k) !== t) {
        localStorage.setItem(k, t);
        new Notification("Dinari", { body: `لديك ${due.length} مستحقات اليوم أو متأخرة`, icon: "icons/icon-192.png" });
      }
    } catch (e) {}
  }

  function postponeModal(b) {
    let m = $("rem-modal");
    if (m) m.remove();
    m = document.createElement("div");
    m.id = "rem-modal";
    m.style.cssText = "position:fixed;inset:0;z-index:9000;background:rgba(15,23,42,.5);display:flex;align-items:flex-end;justify-content:center";
    const lent = b.kind === "lent";
    m.innerHTML = `<div class="bg-white w-full max-w-md rounded-t-3xl p-5 space-y-4" style="padding-bottom:calc(20px + env(safe-area-inset-bottom))">
      <div class="font-extrabold text-lg">تأجيل وضبط التكرار — ${esc(b.person)}</div>
      <div class="flex gap-2">${[["+3 أيام", 3], ["+أسبوع", 7], ["+شهر", 30]].map(([t, n]) => `<button type="button" data-add="${n}" class="flex-1 py-2.5 bg-slate-100 rounded-xl font-bold text-sm">${t}</button>`).join("")}</div>
      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1">التاريخ الجديد للاستحقاق (يتوقف البريد حتى هذا التاريخ):</label>
        <input type="date" id="rem-date" class="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl" value="${b.due ? iso(pd(b.due)) : iso(new Date(Date.now() + 7 * DAY))}">
      </div>
      <div>
        <label class="block text-xs font-bold text-slate-600 mb-1">تكرار تذكير البريد كل (أيام):</label>
        <input type="number" min="1" id="rem-repeat" class="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl tabular-nums" value="${b.repeatDays || 3}">
      </div>
      <div class="flex gap-2">
        <button type="button" id="rem-save" class="flex-1 py-3 bg-indigo-600 text-white font-bold rounded-xl">حفظ التأجيل</button>
        <button type="button" id="rem-cancel" class="px-5 py-3 bg-slate-100 font-bold rounded-xl">إلغاء</button>
      </div>
    </div>`;
    document.body.appendChild(m);
    m.querySelectorAll("[data-add]").forEach(x => x.onclick = () => {
      const base = pd(b.due) && pd(b.due) > today() ? pd(b.due) : today();
      $("rem-date").value = iso(new Date(base.getTime() + (+x.dataset.add) * DAY));
    });
    $("rem-cancel").onclick = () => m.remove();
    $("rem-save").onclick = () => {
      const v = $("rem-date").value;
      const rep = Math.max(1, parseInt($("rem-repeat").value, 10) || 3);
      if (!v) return;
      if (b.tx) { b.tx.DueDate = v; b.tx.repeatDays = rep; }
      if (b.rem) { b.rem.DueDate = v; b.rem.RepeatDays = rep; b.rem.Status = "ACTIVE"; }
      persistLocal();
      try { postToSheet({ action: "POSTPONE_REMINDER", id: b.rem ? b.rem.ID : (b.tx && b.tx.ID), newDueDate: v, repeatDays: rep }); } catch (e) {}
      m.remove();
      renderAll();
      if (typeof showToast === "function") showToast(`تم تأجيل الموعد إلى ${v} (سيُعلّق البريد حتى ذلك التاريخ)`);
      if (lent && phoneOf(b.person) && confirm("هل تريد إرسال رسالة تأكيد التأجيل للشخص عبر واتساب؟")) {
        window.open(wa(b, msgPost(b, formatDateClean(v))), "_blank");
      }
    };
  }

  global.renderReminders = function () {
    items = compute();
    const list = $("reminders-list");
    if (!list) return;
    list.className = "grid grid-cols-1 md:grid-cols-2 gap-4";
    list.innerHTML = items.length ? items.map(card).join("") : '<div class="text-center text-slate-400 py-10 md:col-span-2">لا توجد ديون أو أمانات نشطة حالياً 👌</div>';
    const c = $("rem-active-count");
    if (c) c.textContent = `${items.length} نشط`;
    const sb = $("sidebar-rem-badge");
    if (sb) sb.textContent = items.length;

    list.querySelectorAll("[data-rem-post]").forEach(x => x.onclick = () => postponeModal(items[+x.dataset.remPost]));
    list.querySelectorAll("[data-rem-settle]").forEach(x => x.onclick = () => openSettleForPerson(items[+x.dataset.remSettle].person));
    list.querySelectorAll("[data-rem-paid]").forEach(x => x.onclick = () => markPaidByIndex(+x.dataset.remPaid));
    list.querySelectorAll("[data-rem-toggle-auto]").forEach(x => x.onclick = () => toggleAutoEmailForItem(+x.dataset.remToggleAuto));
    banner();
  };

  global.MaliReminders = {
    compute,
    checkAndTriggerDueEmails,
    toggleAutoEmailForItem,
    markPaidByIndex
  };

  window.addEventListener("DOMContentLoaded", () => setTimeout(() => {
    if ("Notification" in window && Notification.permission === "default") {
      const once = () => { Notification.requestPermission(); document.removeEventListener("click", once); };
      document.addEventListener("click", once);
    }
    renderReminders();
    if (navigator.onLine) checkAndTriggerDueEmails(false);
  }, 150));
})(typeof window !== "undefined" ? window : globalThis);