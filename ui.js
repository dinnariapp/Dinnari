/* Dinari — نموذج المعاملة الذكي: يستنتج النوع ويُظهر الحقول المناسبة فقط */
(function () {
  const $ = id => document.getElementById(id);
  const NEEDS_PERSON = ["إقراض", "اقتراض", "أمانة", "تسوية"];
  const LK = "dinari_type_learn";
  let learn = {}; try { learn = JSON.parse(localStorage.getItem(LK) || "{}"); } catch (e) {}
  let picked = false;
  const cat = n => { const a = (state.accounts || []).find(x => x.Name === n); return a ? String(a.Category || "").toLowerCase() : ""; };

  function infer() {
    const s = $("tx-sent-acc").value, r = $("tx-rec-acc").value;
    if (learn[s + ">" + r]) return learn[s + ">" + r];
    const names = [s, r];
    if (names.includes("إقراض")) return "إقراض";
    if (names.includes("اقتراض") || names.includes("إقتراض")) return "اقتراض";
    if (names.includes("أمانات")) return "أمانة";
    if (!s && r) return "دخل";
    if (s && !r) return "مصروف";
    if (cat(s) === "income") return "دخل";
    if (cat(r) === "expense") return "مصروف";
    if (cat(r) === "trade" || cat(s) === "trade") return "شراء عملة-تجارة";
    return "تحويل";
  }
  function show(el, on) { if (el) el.classList.toggle("hidden", !on); }
  function refresh() {
    const t = $("tx-type"); if (!t) return;
    picked = !!($("tx-edit-id") && $("tx-edit-id").value);
    if (!picked) t.value = infer();
    layout();
  }
  function layout() {
    const need = NEEDS_PERSON.includes($("tx-type").value);
    show($("tx-person").closest("div.p-3"), need);
    show($("tx-due-date").closest("div.p-3\\.5"), need);
  }
  function init() {
    const t = $("tx-type"); if (!t) return;
    [...t.options].forEach(o => { if (o.value.includes("أليكسبراس")) o.remove(); });
    $("tx-desc").removeAttribute("required");
    $("tx-desc").placeholder = "ملاحظة (اختياري)";
    const lab = $("tx-desc").previousElementSibling; if (lab) lab.textContent = "ملاحظة (اختياري)";
    const box = $("tx-due-date").closest("div.p-3\\.5");
    const ttl = box && box.firstElementChild; if (ttl) ttl.textContent = "موعد السداد (اختياري)";
    const rep = $("tx-repeat-days"); if (rep) rep.parentElement.classList.add("hidden");
    const dl = $("tx-due-date").previousElementSibling; if (dl) dl.textContent = "تاريخ الاستحقاق";
    t.addEventListener("change", () => { picked = true; learn[$("tx-sent-acc").value + ">" + $("tx-rec-acc").value] = t.value; localStorage.setItem(LK, JSON.stringify(learn)); layout(); });
    ["tx-sent-acc", "tx-rec-acc"].forEach(i => $(i).addEventListener("change", () => { if (!picked) { t.value = infer(); } layout(); }));
    ["tx-sent-amt", "tx-rec-amt"].forEach(i => $(i).addEventListener("input", () => { if (!picked) { t.value = infer(); layout(); } }));
    $("tx-form").addEventListener("submit", () => {
      if (!$("tx-desc").value.trim()) $("tx-desc").value = $("tx-type").value + ($("tx-person").value.trim() ? " - " + $("tx-person").value.trim() : "");
    }, true);
    const o = window.openModal; window.openModal = function () { const r = o.apply(this, arguments); setTimeout(refresh, 50); return r; };
  }
  window.addEventListener("DOMContentLoaded", () => setTimeout(init, 0));
})();

/* ===== عملات مخصصة (USDT وغيرها) + بطاقات السيولة الديناميكية ===== */
(function () {
  const $ = id => document.getElementById(id);
  const CK = "dinari_custom_curs";
  const custom = () => { try { return JSON.parse(localStorage.getItem(CK) || "[]"); } catch (e) { return []; } };
  function currencies() {
    const s = new Set(["DA", "USDT", "EUR", "USD", ...custom()]);
    (state.transactions || []).forEach(t => { [t.SentCur, t.RecCur].forEach(c => c && s.add(String(c).trim())); });
    return [...s];
  }
  function fillCur() {
    ["tx-sent-cur", "tx-rec-cur"].forEach(id => {
      const el = $(id); if (!el) return; const v = el.value;
      el.innerHTML = currencies().map(c => `<option value="${c}">${c}</option>`).join("") + '<option value="__new">＋ عملة جديدة…</option>';
      el.value = [...el.options].some(o => o.value === v) ? v : "DA";
      if (!el.dataset.curHook) {
        el.dataset.curHook = "1";
        el.addEventListener("change", () => {
          if (el.value !== "__new") return;
          const c = (prompt("اكتب رمز العملة الجديدة (مثل USDT أو GBP):") || "").trim().toUpperCase().replace(/\s+/g, "");
          if (c) { const l = custom(); if (!l.includes(c)) { l.push(c); localStorage.setItem(CK, JSON.stringify(l)); } }
          fillCur(); if (c) el.value = c;
          if (typeof syncRecvIfSameCur === "function") syncRecvIfSameCur();
        });
      }
    });
  }
  const o1 = window.openModal;
  window.openModal = function () { const r = o1.apply(this, arguments); setTimeout(fillCur, 20); return r; };

  const rd = window.renderDashboard;
  window.renderDashboard = function (engine) {
    rd(engine);
    const old = $("dash-liq-da").closest(".grid"); if (!old) return;
    old.classList.add("hidden");
    let g = $("dyn-liq"); if (!g) { g = document.createElement("div"); g.id = "dyn-liq"; g.className = "grid grid-cols-1 sm:grid-cols-3 gap-4"; old.parentNode.insertBefore(g, old); }
    const list = currencies().map(c => ({ c, t: getLiquidityByCurrency(c, engine.balances).total })).filter(x => x.c === "DA" || Math.abs(x.t) > 0.0001);
    g.innerHTML = list.map(x => `<button type="button" onclick="openLiquidityBreakdown('${x.c}')" class="text-right bg-white rounded-2xl p-5 border border-slate-200 shadow-sm active:scale-[.98] transition">
      <div class="text-sm font-bold text-slate-500 mb-1">رصيد ${x.c}</div>
      <div class="text-3xl font-black tabular-nums ${x.t < 0 ? "text-rose-600" : "text-slate-900"}">${fmt(x.t)} <span class="text-base font-bold text-slate-500">${x.c}</span></div>
      <div class="text-xs text-slate-400 mt-1">اضغط لعرض الحسابات</div></button>`).join("");
  };
})();
