(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const el = html => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
  const BTN = "px-4 py-2 text-xs font-bold rounded-xl ";
  const BOX = "w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl";
  const appLink = () => new URL("home.html", location.href).href;

  // مشاركة أو تنزيل ملف
  async function shareFile(file, text) {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], text }); return "shared"; }
      catch (e) { if (e.name === "AbortError") return "cancel"; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    return "downloaded";
  }

  // ===== PDF: نرسم على canvas حتى تظهر العربية سليمة، ثم نضع الصور في PDF =====
  const W = 1240, H = 1754;
  function drawPages(lines) {
    const pages = [], link = appLink();
    let c, x, y;
    const newPage = () => {
      c = document.createElement("canvas"); c.width = W; c.height = H; x = c.getContext("2d");
      x.direction = "rtl"; x.textAlign = "right";
      x.fillStyle = "#fff"; x.fillRect(0, 0, W, H);
      x.fillStyle = "#4f46e5"; x.fillRect(0, 0, W, 150); x.fillRect(80, H - 130, W - 160, 3);
      x.fillStyle = "#fff"; x.font = "800 52px Cairo, Tahoma"; x.fillText("كشف حساب", W - 80, 96);
      x.textAlign = "left"; x.fillText("Dinari", 80, 96);
      x.textAlign = "center"; x.fillStyle = "#4f46e5"; x.font = "700 30px Cairo, Tahoma";
      x.fillText("صُنع بواسطة Dinari", W / 2, H - 80);
      x.direction = "ltr"; x.font = "24px Tahoma"; x.fillText(link, W / 2, H - 40);
      x.direction = "rtl"; x.textAlign = "right"; x.fillStyle = "#0f172a"; x.font = "30px Cairo, Tahoma";
      y = 230; pages.push(c);
    };
    newPage();
    lines.forEach(line => {
      let row = "";
      const flush = () => { if (y > H - 180) newPage(); x.fillText(row, W - 80, y); y += 54; };
      line.split(" ").forEach(word => {
        if (row && x.measureText(row + " " + word).width > W - 160) { flush(); row = word; }
        else row = row ? row + " " + word : word;
      });
      flush();
    });
    return pages;
  }

  function makePdf(pages) {
    const parts = [], offs = []; let len = 0;
    const put = d => { const b = typeof d === "string" ? new TextEncoder().encode(d) : d; parts.push(b); len += b.length; };
    const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj\n`); body(); put("\nendobj\n"); };
    const link = appLink().replace(/[()\\]/g, "\\$&");
    put("%PDF-1.4\n");
    obj(1, () => put("<</Type/Catalog/Pages 2 0 R>>"));
    obj(2, () => put(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((p, i) => `${3 + i * 4} 0 R`).join(" ")}]>>`));
    pages.forEach((c, i) => {
      const n = 3 + i * 4, jpg = Uint8Array.from(atob(c.toDataURL("image/jpeg", 0.92).split(",")[1]), s => s.charCodeAt(0));
      const draw = "q 595 0 0 842 0 0 cm /I Do Q";
      obj(n, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R/Annots[${n + 3} 0 R]>>`));
      obj(n + 1, () => { put(`<</Type/XObject/Subtype/Image/Width ${W}/Height ${H}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>\nstream\n`); put(jpg); put("\nendstream"); });
      obj(n + 2, () => put(`<</Length ${draw.length}>>\nstream\n${draw}\nendstream`));
      obj(n + 3, () => put(`<</Type/Annot/Subtype/Link/Rect[60 5 535 60]/Border[0 0 0]/A<</S/URI/URI(${link})>>>>`));
    });
    const xref = len, size = offs.length;
    put(`xref\n0 ${size}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join(""));
    put(`trailer\n<</Size ${size}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
    return new File(parts, "dinari-statement.pdf", { type: "application/pdf" });
  }

  window.shareStatementPdf = async function (name) {
    try { await document.fonts.load("700 30px Cairo", "كشف"); } catch (e) {}
    const text = MaliEngine.buildCustomerStatementText(name, runMaliValuationEngine(state.transactions));
    // لا نُظهر للزبون ملاحظة التقييم الداخلية في آخر كل حركة
    const lines = text.split("\n").slice(1).map(l => l.startsWith("•") ? l.replace(/ \([^()]*\)$/, "") : l).filter(l => !/^-+$/.test(l));
    shareFile(makePdf(drawPages(lines)), "كشف حساب — " + appLink());
  };

  // ===== إضافة حساب من داخل قائمة الحسابات في المعاملة =====
  function initQuickAccount() {
    const NEW = "__new__", selects = [$("tx-sent-acc"), $("tx-rec-acc")];
    const panel = el(`<div class="hidden space-y-2 bg-white border border-indigo-200 rounded-xl p-3" style="grid-column:1/-1">
      <div class="text-xs font-extrabold">حساب جديد</div><input maxlength="60" placeholder="اسم الحساب" class="${BOX}"><select class="${BOX}"></select>
      <button type="button" class="${BTN}bg-indigo-600 text-white">حفظ الحساب</button>
      <button type="button" class="${BTN}bg-slate-50">إلغاء</button></div>`);
    const [, name, cat, save, cancel] = panel.children;
    MaliEngine.ACCOUNT_CATEGORIES.forEach(c => cat.add(new Option(c.label, c.id)));
    let target = null;
    const addOption = () => selects.forEach(s => s.add(new Option("➕ حساب جديد…", NEW)));
    const fill = window.populateSelectsAndDatalist;
    window.populateSelectsAndDatalist = function () { fill(); addOption(); panel.classList.add("hidden"); };
    addOption();
    selects.forEach(s => s.addEventListener("change", () => {
      if (s.value !== NEW) { if (s === target) panel.classList.add("hidden"); return; }
      target = s; s.parentElement.after(panel); panel.classList.remove("hidden"); name.focus();
    }));
    cancel.onclick = () => { target.value = ""; panel.classList.add("hidden"); };
    save.onclick = () => {
      const Name = name.value.trim();
      if (!Name) return showToast("اكتب اسم الحساب");
      if (state.accounts.some(a => a.Name === Name)) return showToast("هذا الحساب موجود");
      const kept = selects.map(s => s.value);
      state.accounts.push({ Name, Category: cat.value, DefaultCur: MaliEngine.getDefaultCurrency() });
      persistLocal(); window.populateSelectsAndDatalist();
      selects.forEach((s, i) => { s.value = s === target ? Name : (kept[i] === NEW ? "" : kept[i]); });
      target.dispatchEvent(new Event("change", { bubbles: true }));
      postToSheet({ action: "SYNC_ACCOUNTS" });
      name.value = "";
    };
    $("tx-form").addEventListener("submit", e => {
      if (selects.some(s => s.value === NEW)) { e.preventDefault(); e.stopImmediatePropagation(); showToast("احفظ الحساب الجديد أولاً"); }
    }, true);
  }

  // ===== تفاصيل بطاقتي الممتلكات وصافي الثروة =====
  function initCards() {
    const box = el(`<div class="hidden fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4" style="z-index:45">
      <div class="bg-white rounded-2xl p-5 space-y-2" style="width:100%;max-width:360px;max-height:80vh;overflow:auto"></div></div>`);
    document.body.appendChild(box);
    const body = box.firstElementChild;
    const show = (title, rows) => {
      body.replaceChildren(el(`<div class="font-extrabold text-sm">${title}</div>`));
      rows.forEach(([label, value, act]) => {
        const r = el(`<button type="button" class="w-full flex items-center justify-between gap-2 p-3 bg-slate-50 rounded-xl text-xs font-bold"><span></span><span></span></button>`);
        r.children[0].textContent = label; r.children[1].textContent = value;
        r.onclick = () => { if (act) { box.classList.add("hidden"); act(); } };
        body.appendChild(r);
      });
      if (!rows.length) body.appendChild(el(`<div class="text-xs text-slate-500">لا توجد أرصدة بعد</div>`));
      const x = el(`<button type="button" class="${BTN}bg-slate-50 w-full">إغلاق</button>`);
      x.onclick = () => box.classList.add("hidden"); body.appendChild(x);
      box.classList.remove("hidden");
    };
    const num = v => (Number(v) || 0).toFixed(2), cost = () => localStorage.getItem("mali_cost_currency") || MaliEngine.getDefaultCurrency();
    const card = id => $(id) && $(id).closest("button");
    if (card("dash-assets-total")) card("dash-assets-total").onclick = () => {
      const assets = new Set(state.accounts.filter(a => a.Category === "asset").map(a => a.Name));
      show("ممتلكاتك", Object.entries(window.lastEngineResult.balances)
        .map(([k, v]) => [...k.split("|"), v]).filter(([n, , v]) => assets.has(n) && Math.abs(v) > 0.005)
        .map(([n, c, v]) => [n, `${num(v)} ${c}`, () => openAccountTransactionsModal(n, c)]));
    };
    if (card("dash-net-worth")) card("dash-net-worth").onclick = () => {
      const e = window.lastEngineResult, c = cost();
      const money = e.netWorthDA - e.totalAssetValueDA - e.totalTradeCostDA;
      show("ما تملكه فعلاً", [["المال والديون (لك ناقص عليك)", `${num(money)} ${c}`], ["الممتلكات", `${num(e.totalAssetValueDA)} ${c}`],
        ["ثمن السلعة المتبقية", `${num(e.totalTradeCostDA)} ${c}`], ["المجموع", `${num(e.netWorthDA)} ${c}`]]);
    };
  }

  // ===== إخفاء الأرصدة: عين عامة، وعين لكل حساب =====
  const svg = d => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${d}</svg>`;
  const OPEN = svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>');
  const SHUT = svg('<path d="M2 9c3 4 6 6 10 6s7-2 10-6M5 13l-2 3M19 13l2 3M9 15l-1 4M15 15l1 4"/>');
  // كلمات أبسط للمستخدم
  const WORDS = [["تكلفة البضاعة وفروق الصرف", "ثمن السلعة وربح الصرف"], ["فروق الصرف", "ربح/خسارة الصرف"], ["فرق الصرف", "ربح/خسارة الصرف"],
    ["السيولة المتاحة", "المال الموجود"], ["السيولة", "المال الموجود"], ["صافي الثروة الحقيقية", "ما تملكه فعلاً"], ["الممتلكات والأصول", "ممتلكاتك"],
    ["التزامات بانتظار الدفع", "مبالغ يجب دفعها"], ["الالتزامات", "ما يجب دفعه"], ["التزامات", "ما يجب دفعه"],
    ["الجرد السريع وتسوية الأرصدة", "مراجعة المال الموجود"], ["الجرد السريع", "مراجعة المال"], [" (FIFO)", ""], ["FIFO", "الأقدم أولاً"]];
  const originals = new WeakMap();
  function reword(n) {
    let o = originals.get(n);
    if (!o || o.shown !== n.nodeValue) o = { raw: n.nodeValue };
    let t = o.raw;
    WORDS.forEach(w => { t = t.split(w[0]).join(w[1]); });
    const cur = localStorage.getItem("mali_cost_currency") || MaliEngine.getDefaultCurrency();
    if (cur !== "DA") t = t.split("بالدينار").join("بـ " + cur).replace(/(^|[^\u0621-\u064A])دج(?![\u0621-\u064A])/g, "$1" + cur);
    o.shown = t; originals.set(n, o);
    if (t !== n.nodeValue) n.nodeValue = t;
  }

  function initPrivacy() {
    document.head.appendChild(el(`<style>body.hide-money .money:not(.peek .money){font-size:0!important}
      body.hide-money .money:not(.peek .money)::after{content:"****";font-size:1rem}</style>`));
    const hidden = () => document.body.classList.contains("hide-money");
    const eye = el(`<button type="button" aria-label="إخفاء أو إظهار الأرصدة" style="position:fixed;left:12px;bottom:88px;z-index:30" class="p-3 rounded-full bg-slate-800 text-white"></button>`);
    const apply = on => {
      document.body.classList.toggle("hide-money", on); eye.innerHTML = on ? SHUT : OPEN;
      document.querySelectorAll(".peek").forEach(p => p.classList.remove("peek"));
      document.querySelectorAll(".one-eye").forEach(o => { o.innerHTML = SHUT; o.style.display = on ? "inline-block" : "none"; });
    };
    eye.onclick = () => { localStorage.setItem("dinari_hide_money", hidden() ? "0" : "1"); apply(!hidden()); };
    document.body.appendChild(eye);
    apply(localStorage.getItem("dinari_hide_money") === "1");
    const mark = () => {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = walk.nextNode());) {
        if (/SCRIPT|STYLE|OPTION|TEXTAREA/.test(n.parentElement.tagName)) continue;
        if (n.parentElement.closest('[id$="referral-host"]')) continue; // سعر العرض يبقى بالدينار
        reword(n);
        if (/\d\.\d{2}(?!\d)/.test(n.nodeValue)) n.parentElement.classList.add("money");
      }
      document.querySelectorAll('[onclick^="openAccountTransactionsModal"]:not([data-eye])').forEach(card => {
        card.dataset.eye = "1";
        const one = el(`<span class="one-eye" role="button" style="cursor:pointer;padding:0 8px;vertical-align:middle">${SHUT}</span>`);
        one.style.display = hidden() ? "inline-block" : "none";
        one.onclick = e => { e.stopPropagation(); one.innerHTML = card.classList.toggle("peek") ? OPEN : SHUT; };
        (card.tagName === "TR" ? card.cells[0] : card).appendChild(one);
      });
    };
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; mark(); });
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    mark();
  }

  // ===== النوافذ وزر الرجوع =====
  const openModals = () => [...document.querySelectorAll(".fixed.inset-0")].filter(m => m.id !== "gate" && m.offsetParent !== undefined && getComputedStyle(m).display !== "none");
  function closeModal(m) {
    const x = m.querySelector('[onclick*="close" i]');
    if (x) x.click();
    if (m.isConnected && getComputedStyle(m).display !== "none") m.classList.add("hidden");
  }
  function initNavigation() {
    let downOn = null;
    document.addEventListener("pointerdown", e => { downOn = e.target; });
    document.addEventListener("click", e => {
      if (e.target === downOn && openModals().includes(e.target)) closeModal(e.target);
    });
    // نحفظ مكان المستخدم في كل صفحة حتى يعود إليه
    const trail = [], go = window.switchTab;
    const current = () => { const s = document.querySelector('section[id^="tab-"]:not(.hidden)'); return s ? s.id.slice(4) : "dashboard"; };
    window.switchTab = function (tab) {
      const from = current();
      if (from !== tab) trail.push([from, window.scrollY]);
      go(tab);
      if (from !== tab) window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", e => e.stopImmediatePropagation(), true);
    const arm = () => history.pushState({ guard: 1 }, "");
    arm();
    window.addEventListener("popstate", () => {
      const m = openModals().pop();
      const dash = $("tab-dashboard");
      if (m) { closeModal(m); arm(); }
      else if (trail.length) { const [tab, y] = trail.pop(); go(tab); requestAnimationFrame(() => window.scrollTo(0, y)); arm(); }
      else if (dash && dash.classList.contains("hidden")) { go("dashboard"); arm(); }
      else { showToast("اضغط رجوع مرة أخرى للخروج"); setTimeout(arm, 2000); }
    });
    const clear = window.clearLocalData;
    window.clearLocalData = function () {
      if (confirm("تنبيه: سيُحذف ما على هذا الهاتف من بيانات. خذ نسخة احتياطية أولاً. هل تريد المتابعة؟")) return clear.apply(this, arguments);
    };
  }

  // ===== نسخة احتياطية كاملة واسترجاعها =====
  const SUBS = "mali_v8_subscriptions";
  window.exportJSON = function () {
    const data = Object.assign({}, state, { subscriptions: JSON.parse(localStorage.getItem(SUBS) || "[]") });
    ["deviceId", "deviceApproved", "licenseEmail", "licenseWebAppUrl", "webAppUrl"].forEach(k => delete data[k]);
    shareFile(new File([JSON.stringify(data, null, 2)], "dinari-backup.json", { type: "application/json" }), "نسخة احتياطية");
  };
  async function restore(input) {
    try {
      const d = JSON.parse(await input.files[0].text());
      if (!Array.isArray(d.accounts) || !Array.isArray(d.transactions)) throw new Error("bad");
      if (!confirm(`استرجاع ${d.transactions.length} معاملة؟ ستحل محل بيانات هذا الجهاز.`)) return;
      ["accounts", "transactions", "peopleContacts", "reminders"].forEach(k => { if (d[k]) state[k] = d[k]; });
      if (Array.isArray(d.subscriptions)) localStorage.setItem(SUBS, JSON.stringify(d.subscriptions));
      persistLocal();
      await postToSheet({ action: "SYNC_ACCOUNTS" });
      location.reload();
    } catch (e) { alert("تعذر قراءة ملف النسخة الاحتياطية"); }
    finally { input.value = ""; }
  }

  // ===== الإعدادات: استرجاع + صورة مع الاقتراح =====
  function initSettings() {
    const text = $("fb-text");
    if (!text) return;
    const img = el(`<label class="block text-xs font-bold text-slate-700">إرفاق صورة (اختياري) <input type="file" accept="image/*" class="${BOX}"></label>`);
    text.after(img);
    const file = img.querySelector("input"), oldSend = window.sendFeedback;
    window.sendFeedback = async function (web) {
      const pic = file.files[0];
      if (!pic) return oldSend(web);
      if (!text.value.trim()) return alert("اكتب اقتراحك أولاً");
      const to = "dinnariapp@gmail.com";
      if (navigator.canShare && navigator.canShare({ files: [pic] })) {
        alert("اختر تطبيق البريد، ثم ألصق العنوان في خانة المرسل إليه:\n" + to);
        if (navigator.clipboard) navigator.clipboard.writeText(to).catch(() => {});
        await shareFile(pic, `${$("fb-type").value}\n${text.value.trim()}\nإلى: ${to}`);
      } else {
        oldSend(web);
        alert("لا يمكن إرفاق الصورة تلقائياً على هذا المتصفح. أضفها إلى الرسالة يدوياً قبل الإرسال.");
      }
    };
    const up = el(`<label class="block text-xs font-bold text-slate-700 bg-white rounded-2xl p-5 border border-slate-200">♻️ استرجاع نسخة احتياطية (JSON) <input type="file" accept=".json,application/json" class="${BOX}"></label>`);
    up.querySelector("input").onchange = e => restore(e.target);
    $("cloud-host-settings").after(up);
  }

  window.addEventListener("load", () => { initNavigation(); initQuickAccount(); initPrivacy(); initSettings(); initCards(); });
})();