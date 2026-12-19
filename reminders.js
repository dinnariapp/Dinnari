/* Dinari — التذكيرات: تُشتق من المعاملات مباشرة (إقراض / اقتراض / أمانة) */
(function () {
  const $ = id => document.getElementById(id);
  const KIND = { "إقراض": "lent", "اقتراض": "borrowed", "إقتراض": "borrowed", "أمانات": "trust" };
  const DAY = 864e5;
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = v => Number(String(v).replace(/,/g, "")) || 0;
  const pd = v => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d; };
  const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  let items = [];

  function compute() {
    const B = {};
    const add = (p, cur, kind, amt, t) => {
      const k = p + "|" + cur + "|" + kind;
      const b = B[k] || (B[k] = { person: p, cur: cur || "DA", kind, bal: 0, due: null, tx: null });
      b.bal += amt;
      if (amt > 0) { b.tx = t; if (pd(t.DueDate)) b.due = t.DueDate; }
    };
    for (const t of state.transactions) {
      const p = String(t.Person || "").trim(); if (!p) continue;
      if (KIND[t.RecAcc]) add(p, t.RecCur, KIND[t.RecAcc], num(t.RecAmt), t);
      if (KIND[t.SentAcc]) add(p, t.SentCur, KIND[t.SentAcc], -num(t.SentAmt), t);
    }
    return Object.values(B).filter(b => b.bal > 0.005).map(b => {
      const d = pd(b.due); b.days = d ? Math.round((d - today()) / DAY) : null; return b;
    }).sort((a, b) => (a.days ?? 1e9) - (b.days ?? 1e9));
  }
  const phoneOf = name => {
    const c = (state.peopleContacts || []).find(x => String(x.Name || "").trim() === name);
    let p = String((c && c.Phone) || "").replace(/[^\d+]/g, "");
    if (p.startsWith("+")) p = p.slice(1); else if (p.startsWith("00")) p = p.slice(2); else if (p.startsWith("0")) p = "213" + p.slice(1);
    return p;
  };
  const dueTxt = b => b.days == null ? "بدون موعد" : b.days < 0 ? `متأخر ${-b.days} يوم` : b.days === 0 ? "اليوم" : `بعد ${b.days} يوم`;
  const chip = b => b.days == null ? "bg-slate-100 text-slate-600" : b.days < 0 ? "bg-rose-100 text-rose-700" : b.days <= 3 ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700";
  const msgRemind = b => `السلام عليكم ${b.person}، تذكير ودّي بمبلغ ${fmt(b.bal)} ${b.cur}${b.due ? " المتفق على سداده يوم " + formatDateClean(b.due) : ""}. إن احتجت تأجيلاً فأخبرني بالموعد الجديد. شكراً لك.`;
  const msgPost = (b, d) => `السلام عليكم ${b.person}، تم اعتماد تأجيل سداد مبلغ ${fmt(b.bal)} ${b.cur} إلى يوم ${d}. شكراً لتفهمك.`;
  const wa = (b, m) => { const p = phoneOf(b.person); return `https://wa.me/${p}?text=${encodeURIComponent(m)}`; };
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
    const btn = (cls, txt, attr) => `<button ${attr} class="flex-1 min-w-[45%] py-3 rounded-xl font-bold text-sm ${cls}">${txt}</button>`;
    const link = (cls, txt, href) => `<a href="${href}" target="_blank" rel="noopener" class="flex-1 min-w-[45%] py-3 rounded-xl font-bold text-sm text-center ${cls}">${txt}</a>`;
    return `<div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
      <div class="flex items-start justify-between gap-2">
        <div><div class="font-extrabold text-lg">${esc(b.person)}</div><span class="inline-block mt-1 px-2.5 py-0.5 text-xs font-bold rounded-full ${col}">${label}</span></div>
        <div class="text-left"><div class="font-black text-xl tabular-nums">${fmt(b.bal)} <span class="text-sm text-slate-500">${esc(b.cur)}</span></div>
        <span class="inline-block mt-1 px-2.5 py-0.5 text-xs font-bold rounded-full ${chip(b)}">${dueTxt(b)}${b.due ? " • " + formatDateClean(b.due) : ""}</span></div>
      </div>
      <div class="flex flex-wrap gap-2">
        ${lent ? (hasPhone ? link("bg-emerald-600 text-white", "تذكيره عبر واتساب", wa(b, msgRemind(b))) : btn("bg-slate-100 text-slate-500", "أضف هاتفه في «الأشخاص»", 'disabled')) : link("bg-indigo-600 text-white", "أضفه إلى تقويمي", cal(b))}
        ${btn("bg-amber-50 text-amber-800 border border-amber-200", "تأجيل / تحديد موعد", `data-rem-post="${i}"`)}
        ${btn("bg-slate-900 text-white", lent ? "استلمت المبلغ" : "سدّدت", `data-rem-settle="${i}"`)}
      </div></div>`;
  }

  function banner() {
    const el = $("dash-reminders-alert"); if (!el) return;
    const due = items.filter(b => b.days != null && b.days <= 0), soon = items.filter(b => b.days != null && b.days > 0 && b.days <= 3);
    if (!due.length && !soon.length) { el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    el.innerHTML = `<div class="font-bold">⏰ ${due.length ? `لديك ${due.length} مستحقات اليوم أو متأخرة` : ""}${due.length && soon.length ? " و" : ""}${soon.length ? `${soon.length} قريبة خلال 3 أيام` : ""}</div>
      <button onclick="switchTab('reminders')" class="px-4 py-2 bg-amber-600 text-white font-bold rounded-xl">عرض التذكيرات</button>`;
    try {
      const k = "dinari_notif_day", t = iso(new Date());
      if (due.length && "Notification" in window && Notification.permission === "granted" && localStorage.getItem(k) !== t) {
        localStorage.setItem(k, t); new Notification("Dinari", { body: `لديك ${due.length} مستحقات اليوم أو متأخرة`, icon: "icons/icon-192.png" });
      }
    } catch (e) {}
  }

  function postponeModal(b) {
    let m = $("rem-modal"); if (m) m.remove();
    m = document.createElement("div"); m.id = "rem-modal";
    m.style.cssText = "position:fixed;inset:0;z-index:9000;background:rgba(15,23,42,.5);display:flex;align-items:flex-end;justify-content:center";
    const lent = b.kind === "lent";
    m.innerHTML = `<div class="bg-white w-full max-w-md rounded-t-3xl p-5 space-y-4" style="padding-bottom:calc(20px + env(safe-area-inset-bottom))">
      <div class="font-extrabold text-lg">موعد السداد — ${esc(b.person)}</div>
      <div class="flex gap-2">${[["+3 أيام", 3], ["+أسبوع", 7], ["+شهر", 30]].map(([t, n]) => `<button data-add="${n}" class="flex-1 py-3 bg-slate-100 rounded-xl font-bold text-sm">${t}</button>`).join("")}</div>
      <input type="date" id="rem-date" class="w-full px-3 py-3 bg-slate-50 border border-slate-200 rounded-xl" value="${b.due ? iso(pd(b.due)) : iso(new Date(Date.now() + 7 * DAY))}">
      <div class="flex gap-2"><button id="rem-save" class="flex-1 py-3 bg-indigo-600 text-white font-bold rounded-xl">حفظ الموعد</button><button id="rem-cancel" class="px-5 py-3 bg-slate-100 font-bold rounded-xl">إلغاء</button></div></div>`;
    document.body.appendChild(m);
    m.querySelectorAll("[data-add]").forEach(x => x.onclick = () => { const base = pd(b.due) && pd(b.due) > today() ? pd(b.due) : today(); $("rem-date").value = iso(new Date(base.getTime() + (+x.dataset.add) * DAY)); });
    $("rem-cancel").onclick = () => m.remove();
    $("rem-save").onclick = () => {
      const v = $("rem-date").value; if (!v || !b.tx) return;
      b.tx.DueDate = v; persistLocal(); try { postToSheet({ action: "UPDATE_TX", id: b.tx.ID, data: {} }); } catch (e) {}
      m.remove(); renderAll();
      if (lent && phoneOf(b.person) && confirm("هل تريد إرسال رسالة تأكيد التأجيل للشخص عبر واتساب؟")) window.open(wa(b, msgPost(b, formatDateClean(v))), "_blank");
    };
  }

  window.renderReminders = function () {
    items = compute();
    const list = $("reminders-list"); if (!list) return;
    list.className = "grid grid-cols-1 md:grid-cols-2 gap-4";
    list.innerHTML = items.length ? items.map(card).join("") : '<div class="text-center text-slate-400 py-10 md:col-span-2">لا توجد ديون أو أمانات حالياً 👌</div>';
    const c = $("rem-active-count"); if (c) c.textContent = `${items.length} نشط`;
    list.querySelectorAll("[data-rem-post]").forEach(x => x.onclick = () => postponeModal(items[+x.dataset.remPost]));
    list.querySelectorAll("[data-rem-settle]").forEach(x => x.onclick = () => openSettleForPerson(items[+x.dataset.remSettle].person));
    banner();
  };
  window.addEventListener("DOMContentLoaded", () => setTimeout(() => {
    document.querySelectorAll("#tab-reminders p, #tab-reminders div").forEach(e => {
      if (!e.children.length && /البريد الإلكتروني|Apps Script/.test(e.textContent)) e.textContent = "ديونك وأماناتك. يذكّرك التطبيق بما عليك، ويجهّز لك رسالة جاهزة لمن عنده لك مال.";
    });
    if ("Notification" in window && Notification.permission === "default") {
      const once = () => { Notification.requestPermission(); document.removeEventListener("click", once); }; document.addEventListener("click", once);
    }
    renderReminders();
  }, 100));
})();
