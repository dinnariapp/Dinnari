/* ============================================================================
 * Dinari — المحرك المحاسبي والمخزني الشامل (engine2.js)
 * يحافظ على قواعد المحرك التاريخي converter (Lots / FIFO / Debt / DAG / Fee)
 * مع الترتيب الزمني الكامل، التصنيفات المحاسبية الخمسة، وإصلاح تكلفة التجارة
 * ============================================================================ */
(function (global) {
  "use strict";

  const ENGINE_CONFIG = {
    DATA_START_ROW: 4,
    COLS: { DATE: 0, DESC: 1, OUT_QTY: 2, OUT_UNIT: 3, OUT_ITEM: 4, IN_QTY: 5, IN_UNIT: 6, IN_ITEM: 7, FEE_QTY: 8 }
  };

  const ACCOUNT_CATEGORIES = [
    {
      id: "liquid",
      label: "سيولة ونقدية",
      shortLabel: "سيولة",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      summary: "الأموال الجاهزة المتوفرة تحت يدك الآن بمختلف العملات.",
      impact: "تُجمع أرصدتها في بطاقات «السيولة المتاحة» في الرئيسية، وتخضع لـ FIFO عند تحويل العملات.",
      examples: "الصندوق النقدي، المحفظة الرئيسية، الحساب البنكي، CCP، محفظة اليورو/الدولار، باي بال."
    },
    {
      id: "trade",
      label: "بضاعة وتجارة",
      shortLabel: "تجارة",
      badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200",
      summary: "السلع أو العملات المشتراة خصيصاً بغرض التجارة وإعادة البيع.",
      impact: "يُجمع المتبقي الفعلي من تكلفتها (remainingCostDA) في «تكلفة المنتجات» فقط دون المحافظ الوسيطة.",
      examples: "المنتجات / التجارة، مخزون المحل، طلبات AliExpress، رصيد تجارة USDT."
    },
    {
      id: "receivable",
      label: "ديون لنا / مستحقات",
      shortLabel: "لنا",
      badgeClass: "bg-sky-50 text-sky-700 border-sky-200",
      summary: "أموال ومستحقات لك عند الزبائن أو الأشخاص الذين أقرضتهم.",
      impact: "تُعرض في تبويب «الأشخاص والديون» ولا تُضاف إلى السيولة النقدية المتاحة.",
      examples: "إقراض، دين الزبون أحمد، مستحقات شركة التوصيل."
    },
    {
      id: "payable",
      label: "ديون علينا / التزامات",
      shortLabel: "علينا",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
      summary: "قروض أو فواتير ومستحقات للموردين يجب عليك سدادها.",
      impact: "تُعرض منفصلة في تبويب الديون لمنع ظهور أرصدة سالبة مربكة في الرئيسية.",
      examples: "اقتراض، أمانات، دين المورد علي، مشتريات بالآجل."
    },
    {
      id: "expense",
      label: "مصاريف واستهلاك",
      shortLabel: "مصروف",
      badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      summary: "النفقات التشغيلية أو الشخصية غير المستردة.",
      impact: "تُحتسب ضمن «المصاريف الشهرية» مع عزل الاستحقاقات غير المؤكدة عن المدفوعات الفعلية.",
      examples: "مصاريف، إيجار المحل، فواتير الكهرباء والإنترنت، شحن ونقل."
    }
  ];

  const CATEGORY_MAP = {};
  ACCOUNT_CATEGORIES.forEach(c => { CATEGORY_MAP[c.id] = c; });

  const UPDATED_DEFAULT_ACCOUNTS = [
    { Name: "المحفظة الرئيسية", Category: "liquid", DefaultCur: "DA" },
    { Name: "الصندوق النقدي", Category: "liquid", DefaultCur: "DA" },
    { Name: "محفظة اليورو", Category: "liquid", DefaultCur: "EUR" },
    { Name: "محفظة الدولار", Category: "liquid", DefaultCur: "USD" },
    { Name: "المنتجات / التجارة", Category: "trade", DefaultCur: "USD" },
    { Name: "إقراض", Category: "receivable", DefaultCur: "DA" },
    { Name: "اقتراض", Category: "payable", DefaultCur: "DA" },
    { Name: "أمانات", Category: "payable", DefaultCur: "DA" },
    { Name: "مصاريف", Category: "expense", DefaultCur: "DA" },
    { Name: "دخل", Category: "income", DefaultCur: "DA" }
  ];

  function inferLegacyCategoryByName(accName) {
    const n = String(accName || "").trim(), low = n.toLowerCase();
    if (!n) return "liquid";
    if (n.includes("إقراض") || n.includes("اقراض") || low.includes("receivable") || n.includes("زبون")) return "receivable";
    if (n.includes("اقتراض") || n.includes("إقتراض") || n.includes("أمان") || n.includes("امان") || n.includes("مورد") || n.includes("دين عل") || low.includes("payable")) return "payable";
    if (n.includes("مصروف") || n.includes("مصاريف") || low.includes("expense")) return "expense";
    if (n === "دخل" || n.includes("إيراد") || low.includes("income")) return "income";
    if (n.includes("المنتجات") || n.includes("منتجات") || n.includes("تجارة") || n.includes("مخزون") || n.includes("بضاعة") || low.includes("trade")) return "trade";
    return "liquid";
  }

  function normalizeAccountCategory(cat, accName) {
    const c = String(cat || "").trim().toLowerCase();
    if (c === "liquid" || c === "wallet" || c === "cash" || c === "bank") return "liquid";
    if (c === "trade" || c === "asset" || c === "inventory" || c === "stock") return "trade";
    if (c === "receivable" || c === "payable" || c === "expense" || c === "income") return c;
    if (c === "debt" || !c) return inferLegacyCategoryByName(accName);
    return "liquid";
  }

  function getAccountCategoryMeta(catId) {
    if (CATEGORY_MAP[catId]) return CATEGORY_MAP[catId];
    if (catId === "income") {
      return { id: "income", label: "إيرادات ودخل", shortLabel: "دخل", badgeClass: "bg-teal-50 text-teal-700 border-teal-200", summary: "مصدر دخل وإيرادات عامة.", impact: "مصدر إيرادات لا يُحتسب ضمن الديون.", examples: "دخل، مبيعات، خدمات." };
    }
    return CATEGORY_MAP.liquid;
  }

  function getAccountsList() {
    return (global.state && Array.isArray(global.state.accounts)) ? global.state.accounts : UPDATED_DEFAULT_ACCOUNTS;
  }

  function getAccountCategory(accName) {
    const clean = String(accName || "").trim();
    if (!clean) return "liquid";
    const found = getAccountsList().find(a => a && String(a.Name).trim() === clean);
    return found ? normalizeAccountCategory(found.Category, clean) : inferLegacyCategoryByName(clean);
  }

  function migrateAccountsInPlace(list) {
    if (!Array.isArray(list)) return false;
    let changed = false;
    list.forEach(acc => {
      if (!acc || !acc.Name) return;
      const norm = normalizeAccountCategory(acc.Category, acc.Name);
      if (acc.Category !== norm) { acc.Category = norm; changed = true; }
      if (!acc.DefaultCur) { acc.DefaultCur = "DA"; changed = true; }
    });
    return changed;
  }

  function syncDefaultAccountsArray() {
    if (typeof DEFAULT_ACCOUNTS !== "undefined" && Array.isArray(DEFAULT_ACCOUNTS)) {
      DEFAULT_ACCOUNTS.splice(0, DEFAULT_ACCOUNTS.length, ...UPDATED_DEFAULT_ACCOUNTS.map(a => ({ ...a })));
    }
  }

  function ensureAccountsMigrated() {
    syncDefaultAccountsArray();
    if (global.state && Array.isArray(global.state.accounts)) {
      if (global.state.accounts.length === 0) {
        UPDATED_DEFAULT_ACCOUNTS.forEach(a => global.state.accounts.push({ ...a }));
      }
      if (migrateAccountsInPlace(global.state.accounts) && typeof global.persistLocal === "function") {
        global.persistLocal();
      }
    }
  }

  function renameOrReclassifyAccount(oldName, updates) {
    if (!global.state || !Array.isArray(global.state.accounts)) return { ok: false, error: "حالة التطبيق غير مهيأة" };
    const oldClean = String(oldName || "").trim();
    const newName = String((updates && updates.Name) || oldClean).trim();
    const newCat = normalizeAccountCategory(updates && updates.Category, newName);
    const newCur = String((updates && updates.DefaultCur) || "DA").trim() || "DA";
    if (!newName) return { ok: false, error: "اسم الحساب مطلوب" };

    const idx = global.state.accounts.findIndex(a => a && String(a.Name).trim() === oldClean);
    if (newName !== oldClean && global.state.accounts.some((a, i) => i !== idx && a && String(a.Name).trim() === newName)) {
      return { ok: false, error: "يوجد حساب آخر بنفس هذا الاسم" };
    }
    if (idx > -1) {
      global.state.accounts[idx].Name = newName;
      global.state.accounts[idx].Category = newCat;
      global.state.accounts[idx].DefaultCur = newCur;
    } else {
      global.state.accounts.push({ Name: newName, Category: newCat, DefaultCur: newCur });
    }

    if (newName !== oldClean && Array.isArray(global.state.transactions)) {
      global.state.transactions.forEach(tx => {
        if (!tx) return;
        if (String(tx.SentAcc || "").trim() === oldClean) tx.SentAcc = newName;
        if (String(tx.RecAcc || "").trim() === oldClean) tx.RecAcc = newName;
        if (String(tx.FeeAcc || "").trim() === oldClean) tx.FeeAcc = newName;
      });
    }
    if (newName !== oldClean && global.MaliSubscriptions && typeof global.MaliSubscriptions.renameAccountReferences === "function") {
      global.MaliSubscriptions.renameAccountReferences(oldClean, newName);
    }
    if (typeof global.persistLocal === "function") global.persistLocal();
    if (typeof global.renderAll === "function") global.renderAll();
    if (typeof global.postToSheet === "function") { try { global.postToSheet({ action: "SYNC_ACCOUNTS" }); } catch (e) {} }
    return { ok: true, name: newName, category: newCat, defaultCur: newCur };
  }

  /* ---- Core converter DAG Engine (Lots / FIFO / Debt / Barter / Fee) ---- */
  function normalizeText(val) { return val ? String(val).trim().replace(/\s+/g, " ") : ""; }
  function makeCompositeKey(item, unit) { return normalizeText(item) + "___" + normalizeText(unit); }

  function parseCleanNumber(val) {
    if (val === null || val === undefined || val === "") return 0;
    if (typeof val === "number") return isNaN(val) ? 0 : val;
    let s = String(val).trim().replace(/\u066b/g, ".").replace(/\u060c/g, ",");
    for (let i = 0; i < 10; i++) s = s.split("٠١٢٣٤٥٦٧٨٩"[i]).join(String(i));
    let neg = false;
    if ((s.startsWith("(") && s.endsWith(")")) || s.includes("-")) { neg = true; s = s.replace(/[\(\)\-]/g, "").trim(); }
    s = s.replace(/[^-\d.,]/g, "");
    if (!s) return 0;
    if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(".") > s.lastIndexOf(",") ? s.split(",").join("") : s.split(".").join("").split(",").join(".");
    else if (s.includes(",")) { const p = s.split(","); s = p.length === 2 ? p[0] + "." + p[1] : s.split(",").join(""); }
    const n = parseFloat(s);
    return isNaN(n) ? 0 : (neg ? -n : n);
  }

  function createLot(ctx, rowId, dateVal, item, unit, qty, meta) {
    const lotId = "LOT-" + String(ctx.lotSeq++).padStart(4, "0");
    const lot = {
      lotId, rowId, date: dateVal, item, unit, itemKey: makeCompositeKey(item, unit),
      initialQty: qty, remainingStockQty: qty, settledDebtQty: 0, settledCostDA: null,
      totalCostDA: null, unitCostDA: null, settledSlices: [], valuationStatus: "UNKNOWN",
      debtStatus: "NONE", parentAllocations: [], lineageNote: "", feeRatio: 0,
      person: (meta && meta.person) || ""
    };
    ctx.lots.push(lot);
    ctx.lotsById.set(lotId, lot);
    return lot;
  }

  function pushDebt(ctx, lot) {
    if (!ctx.debtQueues.has(lot.itemKey)) ctx.debtQueues.set(lot.itemKey, []);
    ctx.debtQueues.get(lot.itemKey).push(lot);
  }

  function pushInventory(ctx, lot) {
    if (!ctx.inventoryQueues.has(lot.itemKey)) ctx.inventoryQueues.set(lot.itemKey, []);
    ctx.inventoryQueues.get(lot.itemKey).push(lot);
  }

  function findOpenDebtQueue(ctx, inItem, inUnit, meta) {
    const directQ = ctx.debtQueues.get(makeCompositeKey(inItem, inUnit));
    if (directQ && directQ.length > 0) return directQ;
    const unitNorm = normalizeText(inUnit);
    const person = meta && meta.person ? normalizeText(meta.person) : "";
    const inCat = getAccountCategory(inItem);
    const txType = meta && meta.type ? String(meta.type).trim() : "";
    if (!person && inCat !== "payable" && txType !== "تسوية") return [];
    let matched = null;
    ctx.debtQueues.forEach(q => {
      if (matched || !q || q.length === 0) return;
      const ok = q.some(dl => {
        if (normalizeText(dl.unit) !== unitNorm || dl.settledDebtQty >= dl.initialQty - 0.0001) return false;
        if (person) return normalizeText(dl.person) === person;
        return inCat === "payable" || txType === "تسوية";
      });
      if (ok) matched = q;
    });
    return matched || [];
  }

  function evaluateAllocationCost(alloc, srcLot) {
    const oldC = alloc.allocatedCostDA, oldF = alloc.isCostFinal;
    if (srcLot.valuationStatus === "COMPLETED" && srcLot.unitCostDA !== null && alloc.allocatedQty > 0) {
      alloc.allocatedCostDA = alloc.allocatedQty * srcLot.unitCostDA;
      alloc.unitCost = srcLot.unitCostDA;
      alloc.isCostFinal = true;
      return oldC !== alloc.allocatedCostDA || oldF !== alloc.isCostFinal;
    }
    if (srcLot.settledSlices && srcLot.settledSlices.length > 0) {
      let coveredCost = 0, coveredQty = 0;
      for (const sl of srcLot.settledSlices) {
        const s = Math.max(sl.startOffset, alloc.consumptionStart), e = Math.min(sl.endOffset, alloc.consumptionEnd);
        if (e > s) { coveredQty += (e - s); coveredCost += (e - s) * sl.rateDA; }
      }
      if (coveredQty >= alloc.allocatedQty - 0.0001 && alloc.allocatedQty > 0) {
        alloc.allocatedCostDA = coveredCost;
        alloc.unitCost = coveredCost / alloc.allocatedQty;
        alloc.isCostFinal = true;
        return oldC !== alloc.allocatedCostDA || oldF !== alloc.isCostFinal;
      }
    }
    alloc.allocatedCostDA = null; alloc.unitCost = null; alloc.isCostFinal = false;
    return oldC !== null || oldF !== false;
  }

  function evaluateLotCompleteness(lot, ctx) {
    const oldC = lot.totalCostDA, oldS = lot.valuationStatus;
    const cashCost = (lot.settledSlices || []).reduce((s, sl) => s + sl.amountDA, 0);
    const pas = lot.parentAllocations || [];
    const allFinal = pas.length === 0 || pas.every(pa => { const r = ctx.allocationsById.get(pa.allocId) || pa; return r.isCostFinal && r.allocatedCostDA !== null; });
    const allocCost = pas.reduce((s, pa) => { const r = ctx.allocationsById.get(pa.allocId) || pa; return s + (r.allocatedCostDA || 0); }, 0);
    if (lot.debtStatus === "FULLY_PAID" || lot.debtStatus === "NOT_DEBT" || lot.debtStatus === "BARTER_DERIVED") {
      if (allFinal && lot.initialQty > 0) {
        const gross = cashCost + allocCost;
        const feeDeduction = lot.feeRatio > 0 ? gross * Math.min(1, lot.feeRatio) : 0;
        const totalCost = Math.max(0, gross - feeDeduction);
        lot.totalCostDA = totalCost; lot.settledCostDA = totalCost;
        lot.unitCostDA = totalCost / lot.initialQty; lot.valuationStatus = "COMPLETED";
        return oldC !== totalCost || oldS !== "COMPLETED";
      }
    }
    return oldC !== null || oldS !== "UNKNOWN";
  }

  function recordAlloc(ctx, rowNum, rowIdx, srcLot, targetLotId, outItem, outUnit, qty, startOff, endOff, listOut) {
    const al = {
      allocId: "AL-" + (ctx.allocSeq++), targetRowId: rowNum, rowIdx, sourceLotId: srcLot.lotId,
      targetLotId, item: outItem, unit: outUnit, allocatedQty: qty, consumptionStart: startOff,
      consumptionEnd: endOff, unitCost: null, allocatedCostDA: null, isCostFinal: false
    };
    evaluateAllocationCost(al, srcLot);
    ctx.allocations.push(al);
    ctx.allocationsById.set(al.allocId, al);
    if (!ctx.allocationsBySourceLot.has(srcLot.lotId)) ctx.allocationsBySourceLot.set(srcLot.lotId, []);
    ctx.allocationsBySourceLot.get(srcLot.lotId).push(al);
    if (listOut) listOut.push(al);
    if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
    ctx.rowAllocationsMap.get(rowNum).push(al);
    return al;
  }

  function processSingleRow(ctx, rowNum, rowIdx, dateVal, descVal, outQty, outUnit, outItem, inQty, inUnit, inItem, feeQty, meta) {
    const isOutDA = outUnit.toUpperCase() === "DA", isInDA = inUnit.toUpperCase() === "DA";
    ctx.rowFeeMeta[rowIdx] = { outQty, feeQty };
    if (isOutDA && isInDA) { ctx.rowOutputs[rowIdx] = ["تحويل مالي بين الحسابات (DA ↔ DA)", outQty, inQty, 0]; return; }

    const isInCommodity = inQty > 0 && inItem !== "" && !isInDA;
    const isOutCommodity = outQty > 0 && outItem !== "" && !isOutDA;

    if (isInCommodity && (!isOutDA || outQty === 0) && !isOutCommodity) {
      const lot = createLot(ctx, rowNum, dateVal, inItem, inUnit, inQty, meta);
      lot.valuationStatus = "UNKNOWN"; lot.debtStatus = "UNSETTLED_DEBT";
      lot.lineageNote = "استلام بالدين - تكلفة غير معروفة";
      pushDebt(ctx, lot); pushInventory(ctx, lot);
      ctx.rowOutputs[rowIdx] = ["استلام بالدين (تكلفة غير معروفة)", "", "", ""];
      return;
    }

    const dQueue = isInCommodity ? findOpenDebtQueue(ctx, inItem, inUnit, meta) : [];
    if (isInCommodity && dQueue.length > 0) {
      if (isOutDA && outQty > 0) {
        let remPay = inQty, totalSettled = 0;
        const rate = outQty / inQty;
        while (dQueue.length > 0 && remPay > 0) {
          const dLot = dQueue[0], unliq = dLot.initialQty - dLot.settledDebtQty, take = Math.min(unliq, remPay), amt = take * rate;
          const sStart = dLot.settledDebtQty;
          dLot.settledSlices.push({ sliceId: "SLICE-" + (ctx.sliceSeq++), startOffset: sStart, endOffset: sStart + take, qty: take, rateDA: rate, amountDA: amt, settleRowId: rowNum });
          dLot.settledDebtQty += take; totalSettled += amt; remPay -= take;
          if (dLot.settledDebtQty >= dLot.initialQty - 0.0001) { dLot.debtStatus = "FULLY_PAID"; dQueue.shift(); } else { dLot.debtStatus = "PARTIALLY_PAID"; }
          evaluateLotCompleteness(dLot, ctx);
        }
        if (remPay > 0.0001) {
          const exAmt = remPay * rate, exLot = createLot(ctx, rowNum, dateVal, inItem, inUnit, remPay, meta);
          exLot.valuationStatus = "COMPLETED"; exLot.debtStatus = "NOT_DEBT"; exLot.totalCostDA = exAmt; exLot.unitCostDA = rate;
          exLot.settledSlices.push({ sliceId: "SLICE-" + (ctx.sliceSeq++), startOffset: 0, endOffset: remPay, qty: remPay, rateDA: rate, amountDA: exAmt, settleRowId: rowNum });
          pushInventory(ctx, exLot);
          ctx.rowOutputs[rowIdx] = ["تسوية دين + شراء نقدي للفائض", outQty, outQty, 0, remPay];
        } else {
          ctx.rowOutputs[rowIdx] = ["تسديد دين", totalSettled, totalSettled, 0, 0];
        }
        return;
      }

      if (isOutCommodity) {
        const invQ = ctx.inventoryQueues.get(makeCompositeKey(outItem, outUnit)) || [];
        let needed = outQty;
        const srcSlices = [];
        while (invQ.length > 0 && needed > 0) {
          const sLot = invQ[0], take = Math.min(sLot.remainingStockQty, needed), sOff = sLot.initialQty - sLot.remainingStockQty;
          sLot.remainingStockQty -= take; needed -= take;
          srcSlices.push({ srcLot: sLot, qty: take, start: sOff, end: sOff + take });
          if (sLot.remainingStockQty <= 0.0001) invQ.shift();
        }
        if (needed > 0.0001) {
          const defLot = createLot(ctx, rowNum, dateVal, outItem, outUnit, needed, meta);
          defLot.remainingStockQty = 0; defLot.debtStatus = "UNSETTLED_DEBT";
          pushDebt(ctx, defLot);
          srcSlices.push({ srcLot: defLot, qty: needed, start: 0, end: needed });
        }
        let remPay = inQty, sIdx = 0, sUsed = 0;
        const ratio = outQty > 0 ? (inQty / outQty) : 1;
        while (dQueue.length > 0 && remPay > 0) {
          const dLot = dQueue[0], takeIn = Math.min(dLot.initialQty - dLot.settledDebtQty, remPay);
          dLot.settledDebtQty += takeIn; remPay -= takeIn;
          let needOut = takeIn / ratio;
          while (needOut > 0.0001 && sIdx < srcSlices.length) {
            const sl = srcSlices[sIdx], takeOut = Math.min(sl.qty - sUsed, needOut), aStart = sl.start + sUsed;
            sUsed += takeOut; needOut -= takeOut;
            recordAlloc(ctx, rowNum, rowIdx, sl.srcLot, dLot.lotId, outItem, outUnit, takeOut, aStart, aStart + takeOut, dLot.parentAllocations);
            if (sUsed >= sl.qty - 0.0001) { sIdx++; sUsed = 0; }
          }
          if (dLot.settledDebtQty >= dLot.initialQty - 0.0001) { dLot.debtStatus = "FULLY_PAID"; dQueue.shift(); } else { dLot.debtStatus = "PARTIALLY_PAID"; }
          evaluateLotCompleteness(dLot, ctx);
        }
        const excessQty = remPay;
        if (remPay > 0.0001) {
          const exLot = createLot(ctx, rowNum, dateVal, inItem, inUnit, remPay, meta);
          exLot.debtStatus = "BARTER_DERIVED";
          exLot.feeRatio = (outQty > 0 && feeQty > 0) ? Math.min(1, feeQty / outQty) : 0;
          let needOut = remPay / ratio;
          while (needOut > 0.0001 && sIdx < srcSlices.length) {
            const sl = srcSlices[sIdx], takeOut = Math.min(sl.qty - sUsed, needOut), aStart = sl.start + sUsed;
            sUsed += takeOut; needOut -= takeOut;
            recordAlloc(ctx, rowNum, rowIdx, sl.srcLot, exLot.lotId, outItem, outUnit, takeOut, aStart, aStart + takeOut, exLot.parentAllocations);
            if (sUsed >= sl.qty - 0.0001) { sIdx++; sUsed = 0; }
          }
          evaluateLotCompleteness(exLot, ctx); pushInventory(ctx, exLot);
        }
        const rAllocs = ctx.rowAllocationsMap.get(rowNum) || [];
        const allFinal = rAllocs.length > 0 && rAllocs.every(a => a.isCostFinal && a.allocatedCostDA !== null);
        const totalOut = allFinal ? rAllocs.reduce((s, a) => s + a.allocatedCostDA, 0) : null;
        const feeCost = (allFinal && outQty > 0 && feeQty > 0) ? totalOut * Math.min(1, feeQty / outQty) : 0;
        const title = excessQty > 0.0001 ? "تسوية دين بسلعة + رصيد فائض" : "تسوية دين بسلعة (دين بدين)";
        ctx.rowOutputs[rowIdx] = [allFinal ? "تسوية دين بسلعة مكتملة" : title, allFinal ? totalOut : "", allFinal ? (totalOut - feeCost) : "", allFinal ? feeCost : "", excessQty];
        return;
      }
    }

    if (isOutDA && outQty > 0 && isInCommodity) {
      const lot = createLot(ctx, rowNum, dateVal, inItem, inUnit, inQty, meta);
      lot.valuationStatus = "COMPLETED"; lot.debtStatus = "NOT_DEBT"; lot.totalCostDA = outQty; lot.unitCostDA = outQty / inQty;
      lot.settledSlices.push({ sliceId: "SLICE-" + (ctx.sliceSeq++), startOffset: 0, endOffset: inQty, qty: inQty, rateDA: outQty / inQty, amountDA: outQty, settleRowId: rowNum });
      pushInventory(ctx, lot);
      ctx.rowOutputs[rowIdx] = ["شراء نقدي مكتمل", outQty, outQty, 0];
      return;
    }

    if (isOutCommodity && isInCommodity) {
      const invQ = ctx.inventoryQueues.get(makeCompositeKey(outItem, outUnit)) || [];
      let needed = outQty;
      const pAllocs = [];
      while (invQ.length > 0 && needed > 0) {
        const sLot = invQ[0], take = Math.min(sLot.remainingStockQty, needed), sOff = sLot.initialQty - sLot.remainingStockQty;
        sLot.remainingStockQty -= take; needed -= take;
        recordAlloc(ctx, rowNum, rowIdx, sLot, null, outItem, outUnit, take, sOff, sOff + take, pAllocs);
        if (sLot.remainingStockQty <= 0.0001) invQ.shift();
      }
      let hadDeficit = false;
      if (needed > 0.0001) {
        hadDeficit = true;
        const defLot = createLot(ctx, rowNum, dateVal, outItem, outUnit, needed, meta);
        defLot.remainingStockQty = 0; defLot.debtStatus = "UNSETTLED_DEBT";
        pushDebt(ctx, defLot);
        recordAlloc(ctx, rowNum, rowIdx, defLot, null, outItem, outUnit, needed, 0, needed, pAllocs);
      }
      const derivedLot = createLot(ctx, rowNum, dateVal, inItem, inUnit, inQty, meta);
      derivedLot.parentAllocations = pAllocs; derivedLot.debtStatus = "BARTER_DERIVED";
      derivedLot.feeRatio = (outQty > 0 && feeQty > 0) ? Math.min(1, feeQty / outQty) : 0;
      pAllocs.forEach(a => { a.targetLotId = derivedLot.lotId; });
      evaluateLotCompleteness(derivedLot, ctx); pushInventory(ctx, derivedLot);

      const allFinal = pAllocs.length > 0 && pAllocs.every(a => a.isCostFinal && a.allocatedCostDA !== null);
      const totalOut = allFinal ? pAllocs.reduce((s, a) => s + a.allocatedCostDA, 0) : null;
      const feeCost = (allFinal && outQty > 0 && feeQty > 0) ? totalOut * Math.min(1, feeQty / outQty) : 0;
      ctx.rowOutputs[rowIdx] = allFinal ? ["مقايضة مكتملة", totalOut, totalOut - feeCost, feeCost] : [hadDeficit ? "مقايضة (تكلفة معلقة - اقتراض عجز)" : "مقايضة (تكلفة معلقة)", "", "", ""];
      return;
    }

    if (isOutCommodity && (isInDA || inQty === 0)) {
      const invQ = ctx.inventoryQueues.get(makeCompositeKey(outItem, outUnit)) || [];
      let needed = outQty;
      const pAllocs = [];
      while (invQ.length > 0 && needed > 0) {
        const sLot = invQ[0], take = Math.min(sLot.remainingStockQty, needed), sOff = sLot.initialQty - sLot.remainingStockQty;
        sLot.remainingStockQty -= take; needed -= take;
        recordAlloc(ctx, rowNum, rowIdx, sLot, "CONSUMED_SALE", outItem, outUnit, take, sOff, sOff + take, pAllocs);
        if (sLot.remainingStockQty <= 0.0001) invQ.shift();
      }
      if (needed > 0.0001) {
        const defLot = createLot(ctx, rowNum, dateVal, outItem, outUnit, needed, meta);
        defLot.remainingStockQty = 0; defLot.debtStatus = "UNSETTLED_DEBT";
        pushDebt(ctx, defLot);
        recordAlloc(ctx, rowNum, rowIdx, defLot, "CONSUMED_SALE", outItem, outUnit, needed, 0, needed, pAllocs);
      }
      const allFinal = pAllocs.length > 0 && pAllocs.every(a => a.isCostFinal && a.allocatedCostDA !== null);
      const totalOut = allFinal ? pAllocs.reduce((s, a) => s + a.allocatedCostDA, 0) : null;
      const isFee = inQty === 0 && inItem !== "";
      ctx.rowOutputs[rowIdx] = allFinal
        ? [isFee ? "خروج بضاعة (رسوم / مصاريف)" : "خروج بضاعة مقيم", totalOut, isFee ? "" : totalOut, isFee ? totalOut : ""]
        : [isFee ? "خروج بضاعة (رسوم معلقة)" : "خروج بضاعة (تكلفة غير مكتملة)", "", "", ""];
      return;
    }

    ctx.rowOutputs[rowIdx] = ["عملية غير مصنفة", "", "", ""];
  }

  function resolveDAGCostPropagation(ctx) {
    const queue = ctx.lots.slice();
    let loops = 0;
    const maxLoop = Math.max(100, ctx.lots.length * 100);
    while (queue.length > 0 && loops < maxLoop) {
      loops++;
      const cur = queue.shift();
      for (const al of (ctx.allocationsBySourceLot.get(cur.lotId) || [])) {
        if (evaluateAllocationCost(al, cur) && al.targetLotId && al.targetLotId !== "CONSUMED_SALE") {
          const tLot = ctx.lotsById.get(al.targetLotId);
          if (tLot && evaluateLotCompleteness(tLot, ctx)) queue.push(tLot);
        }
      }
    }
    for (let i = 0; i < ctx.rowOutputs.length; i++) {
      const rowNum = i + ENGINE_CONFIG.DATA_START_ROW;
      const st = String((ctx.rowOutputs[i] && ctx.rowOutputs[i][0]) || "");
      if (!st || st.startsWith("تحويل مالي") || st === "شراء نقدي مكتمل") continue;
      const pureDebt = ctx.lots.find(l => l.rowId === rowNum && (l.debtStatus === "FULLY_PAID" || l.debtStatus === "NOT_DEBT") && st.startsWith("استلام بالدين"));
      if (pureDebt && pureDebt.totalCostDA !== null) {
        ctx.rowOutputs[i] = ["استلام بالدين مقيم بأثر رجعي", "", pureDebt.totalCostDA, 0];
        continue;
      }
      const rAllocs = ctx.rowAllocationsMap.get(rowNum) || [];
      if (rAllocs.length > 0 && rAllocs.every(a => a.isCostFinal && a.allocatedCostDA !== null)) {
        const totalOut = rAllocs.reduce((s, a) => s + a.allocatedCostDA, 0);
        const fm = ctx.rowFeeMeta[i] || { outQty: 0, feeQty: 0 };
        const feeCost = (typeof ctx.rowOutputs[i][3] === "number" && ctx.rowOutputs[i][3] > 0)
          ? ctx.rowOutputs[i][3]
          : (fm.outQty > 0 && fm.feeQty > 0 ? totalOut * Math.min(1, fm.feeQty / fm.outQty) : 0);
        const inCost = totalOut - feeCost;
        if (st.includes("مقايضة")) ctx.rowOutputs[i] = ["مقايضة مكتملة بأثر رجعي", totalOut, inCost, feeCost];
        else if (st.includes("خروج بضاعة")) { const isF = st.includes("رسوم"); ctx.rowOutputs[i] = ["خروج بضاعة مقيم بأثر رجعي", totalOut, isF ? "" : totalOut, isF ? totalOut : ""]; }
        else if (st.includes("تسوية دين")) ctx.rowOutputs[i] = ["تسوية دين بسلعة مكتملة بأثر رجعي", totalOut, inCost, feeCost, ctx.rowOutputs[i][4] || 0];
      }
    }
  }

  function runConverter(raw, rowMetas) {
    const ctx = {
      lots: [], lotsById: new Map(), debtQueues: new Map(), inventoryQueues: new Map(),
      allocations: [], allocationsById: new Map(), allocationsBySourceLot: new Map(),
      settlements: [], errors: [], costLayersRecords: [],
      rowOutputs: new Array(raw.length), rowFeeMeta: new Array(raw.length),
      rowAllocationsMap: new Map(), lotSeq: 1, allocSeq: 1, settleSeq: 1, sliceSeq: 1
    };
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      const outQty = parseCleanNumber(r[ENGINE_CONFIG.COLS.OUT_QTY]), outUnit = normalizeText(r[ENGINE_CONFIG.COLS.OUT_UNIT]), outItem = normalizeText(r[ENGINE_CONFIG.COLS.OUT_ITEM]);
      const inQty = parseCleanNumber(r[ENGINE_CONFIG.COLS.IN_QTY]), inUnit = normalizeText(r[ENGINE_CONFIG.COLS.IN_UNIT]), inItem = normalizeText(r[ENGINE_CONFIG.COLS.IN_ITEM]);
      if (outQty === 0 && inQty === 0 && !outItem && !inItem) { ctx.rowOutputs[i] = ["", "", "", ""]; continue; }
      processSingleRow(ctx, i + ENGINE_CONFIG.DATA_START_ROW, i, r[ENGINE_CONFIG.COLS.DATE], String(r[ENGINE_CONFIG.COLS.DESC] || "").trim(), outQty, outUnit, outItem, inQty, inUnit, inItem, parseCleanNumber(r[ENGINE_CONFIG.COLS.FEE_QTY]), (rowMetas && rowMetas[i]) || {});
    }
    resolveDAGCostPropagation(ctx);
    return ctx;
  }

  function cleanDateStr(val) {
    if (typeof global.formatDateClean === "function") return global.formatDateClean(val);
    if (!val) return "";
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    return isNaN(d.getTime()) ? s : d.toISOString().slice(0, 10);
  }

  function round2(n) { return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100; }

  function describeValuation(status, tx, isTradeAcc, feeCost) {
    const st = String(status || "");
    if (/معلقة|غير مكتملة|غير معروفة/.test(st)) return { valuationStatus: "PENDING_DEBT", valuationLabel: "معلّقة بالدين", costSourceLabel: "شراء بالدين — يُقيّم تلقائياً عند السداد" };
    if (/أثر رجعي/.test(st)) return { valuationStatus: "RETROACTIVE_PAID", valuationLabel: "سُدّدت بأثر رجعي", costSourceLabel: "تم التقييم بأثر رجعي عبر سلسلة السداد" };
    if (/تسديد دين|تسوية دين/.test(st)) return { valuationStatus: "RETROACTIVE_PAID", valuationLabel: "تسوية دين", costSourceLabel: "سداد دين سابق وتحديث تكلفة الدفعات" };
    if (/مقايضة/.test(st)) return { valuationStatus: "VALUED", valuationLabel: "مقيّمة (مقايضة)", costSourceLabel: feeCost > 0 ? ("انتقال تكلفة FIFO من " + (tx.SentAcc || tx.SentCur) + " (مع فصل رسوم " + round2(feeCost) + " DA)") : ("انتقال تكلفة FIFO من " + (tx.SentAcc || tx.SentCur)) };
    if (/شراء نقدي/.test(st)) return { valuationStatus: "VALUED", valuationLabel: "مقيّمة", costSourceLabel: "شراء مباشر بالدينار (DA)" };
    if (/خروج بضاعة/.test(st)) return { valuationStatus: "VALUED", valuationLabel: "مقيّمة (FIFO)", costSourceLabel: isTradeAcc ? "خروج مخزون وفق FIFO" : "خروج عملة وفق FIFO" };
    if (/تحويل مالي/.test(st)) return { valuationStatus: "FINANCIAL_TRANSFER", valuationLabel: "مقيّمة (DA)", costSourceLabel: "حركة نقدية مباشرة بالدينار" };
    return { valuationStatus: "VALUED", valuationLabel: "مقيّمة", costSourceLabel: tx.RecCur === "DA" ? "قيمة مباشرة بالدينار" : "تقييم محاسبي" };
  }

  function runMaliValuationEngine(transactions) {
    ensureAccountsMigrated();
    const list = Array.isArray(transactions) ? transactions.slice() : [];
    if (global.MaliSubscriptions && typeof global.MaliSubscriptions.rehydrateAccrualTags === "function") {
      global.MaliSubscriptions.rehydrateAccrualTags(list);
    }

    const normalized = list.map((tx, idx) => {
      const sCur = String((tx && (tx.SentCur ?? tx.sentCur)) || "DA").trim() || "DA";
      const rCur = String((tx && (tx.RecCur ?? tx.recCur)) || "DA").trim() || "DA";
      return {
        ...tx, _idx: idx,
        ID: String((tx && (tx.ID || tx.id)) || ("TX-" + (idx + 1))),
        Date: cleanDateStr(tx && (tx.Date ?? tx.date)),
        Type: String((tx && (tx.Type ?? tx.type)) || "تحويل").trim(),
        Desc: String((tx && (tx.Desc ?? tx.desc)) || "").trim(),
        Person: String((tx && (tx.Person ?? tx.person)) || "").trim(),
        SentAmt: parseCleanNumber(tx && (tx.SentAmt ?? tx.sentAmt)),
        SentCur: sCur,
        SentAcc: String((tx && (tx.SentAcc ?? tx.sentAcc)) || "").trim(),
        RecAmt: parseCleanNumber(tx && (tx.RecAmt ?? tx.recAmt)),
        RecCur: rCur,
        RecAcc: String((tx && (tx.RecAcc ?? tx.recAcc)) || "").trim(),
        Fee: parseCleanNumber(tx && (tx.Fee ?? tx.fee)),
        FeeCur: String((tx && (tx.FeeCur ?? tx.feeCur)) || sCur || "DA").trim() || "DA",
        FeeAcc: String((tx && (tx.FeeAcc ?? tx.feeAcc)) || "").trim(),
        ManualCostDA: parseCleanNumber(tx && (tx.CostDA ?? tx.costDA)),
        origin: String((tx && tx.origin) || "").trim(),
        accrualConfirmed: Boolean(tx && tx.accrualConfirmed)
      };
    });

    normalized.sort((a, b) => (a.Date || "0000-00-00").localeCompare(b.Date || "0000-00-00") || (a._idx - b._idx));

    const activeRows = [], activeNormIndices = [], rowMetas = [];
    normalized.forEach((t, normIdx) => {
      if (t.origin === "ACCRUAL" && !t.accrualConfirmed) return;
      const rCat = getAccountCategory(t.RecAcc);
      let inQty = t.RecAmt;
      if (rCat === "expense" && t.SentAmt > 0 && t.SentCur !== "DA" && t.SentAcc) inQty = 0;
      activeRows.push([t.Date || "", t.Desc || "", t.SentAmt, t.SentCur, t.SentAcc, inQty, t.RecCur, t.RecAcc, t.Fee]);
      activeNormIndices.push(normIdx);
      rowMetas.push({ person: t.Person, type: t.Type });
    });

    const ctx = runConverter(activeRows, rowMetas);
    const converterByNormIdx = new Map();
    activeNormIndices.forEach((normIdx, k) => converterByNormIdx.set(normIdx, ctx.rowOutputs[k] || ["", "", "", ""]));

    const balances = {}, accountTxHistory = {}, peopleMap = {}, monthlyExpenseMap = {}, unconfirmedAccrualsByCur = {};
    let totalFxGainDA = 0, totalTradeProfitDA = 0, totalFeesDA = 0, totalConfirmedExpensesDA = 0, totalUnconfirmedAccrualsDA = 0;

    const addBal = (acc, cur, d) => { if (acc && cur) { const k = acc.trim() + "|" + cur.trim(); balances[k] = (balances[k] || 0) + d; } };
    const logAccTx = (acc, cur, delta, tx, role, costImpactDA) => {
      if (!acc || !cur) return;
      const k = acc.trim() + "|" + cur.trim();
      if (!accountTxHistory[k]) accountTxHistory[k] = [];
      accountTxHistory[k].push({ id: tx.ID, date: tx.Date, type: tx.Type, desc: tx.Desc, person: tx.Person, role, delta, cur, costImpactDA: costImpactDA || 0, origin: tx.origin || "", accrualConfirmed: tx.accrualConfirmed });
    };
    const getPerson = (name, cur) => {
      const p = String(name || "").trim();
      if (!p) return null;
      if (!peopleMap[p]) peopleMap[p] = {};
      const c = String(cur || "DA").trim() || "DA";
      if (!peopleMap[p][c]) peopleMap[p][c] = { lent: 0, borrowed: 0, trust: 0 };
      return peopleMap[p][c];
    };
    const recordMonthlyExpense = (dateStr, accName, amountDA, isConfirmed) => {
      if (!(amountDA > 0)) return;
      const mKey = dateStr && /^\d{4}-\d{2}/.test(dateStr) ? dateStr.slice(0, 7) : "غير مؤرخ";
      if (!monthlyExpenseMap[mKey]) monthlyExpenseMap[mKey] = { month: mKey, confirmedDA: 0, unconfirmedAccrualDA: 0, byAccount: {} };
      const m = monthlyExpenseMap[mKey], a = accName || "مصاريف عامة";
      if (!m.byAccount[a]) m.byAccount[a] = { confirmedDA: 0, unconfirmedAccrualDA: 0 };
      if (isConfirmed) { m.confirmedDA += amountDA; m.byAccount[a].confirmedDA += amountDA; totalConfirmedExpensesDA += amountDA; }
      else { m.unconfirmedAccrualDA += amountDA; m.byAccount[a].unconfirmedAccrualDA += amountDA; totalUnconfirmedAccrualsDA += amountDA; }
    };

    const impliedRateByCur = { EUR: null, USD: null };
    normalized.forEach(t => {
      if (t.origin === "ACCRUAL" && !t.accrualConfirmed) return;
      if (t.SentCur === "DA" && t.SentAmt > 0 && t.RecAmt > 0 && t.RecCur !== "DA") impliedRateByCur[t.RecCur] = t.SentAmt / t.RecAmt;
      else if (t.RecCur === "DA" && t.RecAmt > 0 && t.SentAmt > 0 && t.SentCur !== "DA") impliedRateByCur[t.SentCur] = t.RecAmt / t.SentAmt;
    });

    const enrichedTx = normalized.map((t, normIdx) => {
      if (t.origin === "ACCRUAL" && !t.accrualConfirmed) {
        const expCur = t.RecCur || t.SentCur || "DA", expAmt = t.RecAmt || t.SentAmt || 0;
        const estDA = expCur === "DA" ? expAmt : (t.ManualCostDA > 0 ? t.ManualCostDA : expAmt * (impliedRateByCur[expCur] || 0));
        unconfirmedAccrualsByCur[expCur] = (unconfirmedAccrualsByCur[expCur] || 0) + expAmt;
        recordMonthlyExpense(t.Date, t.RecAcc || "اشتراكات مستحقة", estDA, false);
        return { ...t, costDA: round2(estDA), feeCostDA: 0, fxGainDA: null, tradeProfitDA: null, pendingReval: false, valStatus: "استحقاق تلقائي (غير مؤكد)", valuationStatus: "ACCRUAL_UNCONFIRMED", valuationLabel: "استحقاق تلقائي (غير مؤكد)", costSourceLabel: "التزام مجدول — لا يُخصم من الرصيد قبل تأكيد الدفع" };
      }

      const o = converterByNormIdx.get(normIdx) || ["", "", "", ""];
      const status = String(o[0] || "");
      const K = (o[1] === "" || o[1] == null) ? null : Number(o[1]);
      const L = (o[2] === "" || o[2] == null) ? null : Number(o[2]);
      const M = (o[3] === "" || o[3] == null) ? 0 : Number(o[3]);
      const excessQty = (o.length > 4 && typeof o[4] === "number") ? o[4] : 0;

      const pending = /معلقة|غير مكتملة|غير معروفة/.test(status);
      const cost = pending ? 0 : round2(L !== null ? L : (K !== null ? K : 0));
      const feeCost = pending ? 0 : round2(M || 0);
      const sCat = getAccountCategory(t.SentAcc), rCat = getAccountCategory(t.RecAcc);

      if (t.SentAmt > 0 && t.SentAcc) {
        addBal(t.SentAcc, t.SentCur, -t.SentAmt);
        logAccTx(t.SentAcc, t.SentCur, -t.SentAmt, t, sCat === "payable" ? "التزام علينا" : "خارج / مرسل", -(K || t.SentAmt));
        const pSent = getPerson(t.Person, t.SentCur);
        if (pSent) {
          if (sCat === "receivable") pSent.lent -= t.SentAmt;
          else if (sCat === "payable") {
            if (t.Type !== "تسوية" && rCat !== "payable") pSent.borrowed += t.SentAmt;
            else if (t.SentAcc.includes("أمان") || t.SentAcc.includes("امان")) pSent.trust -= t.SentAmt;
            else pSent.borrowed -= t.SentAmt;
          }
        }
      }

      if (t.RecAmt > 0 && t.RecAcc) {
        const isPureSettle = status === "تسديد دين" || status === "تسوية دين بسلعة (دين بدين)" || status === "تسوية دين بسلعة مكتملة" || status === "تسوية دين بسلعة مكتملة بأثر رجعي";
        const isExcessSettle = status === "تسوية دين + شراء نقدي للفائض" || status === "تسوية دين بسلعة + رصيد فائض";
        let recDelta = t.RecAmt;
        if (rCat !== "payable") {
          if (isPureSettle) recDelta = 0;
          else if (isExcessSettle) recDelta = excessQty;
        }
        if (recDelta !== 0) {
          addBal(t.RecAcc, t.RecCur, recDelta);
          logAccTx(t.RecAcc, t.RecCur, recDelta, t, rCat === "payable" ? "سداد التزام علينا" : "وارد / مستلم", cost);
        } else if (isPureSettle) {
          logAccTx(t.RecAcc, t.RecCur, 0, t, "تسوية دين بأثر رجعي", cost);
        }
        const pRec = getPerson(t.Person, t.RecCur);
        if (pRec) {
          if (rCat === "receivable") pRec.lent += t.RecAmt;
          else if (rCat === "payable") {
            const isRepay = (t.SentAmt > 0 && Boolean(t.SentAcc)) || t.Type === "تسوية";
            if (isRepay) { if (t.RecAcc.includes("أمان") || t.RecAcc.includes("امان")) pRec.trust -= t.RecAmt; else pRec.borrowed -= t.RecAmt; }
            else { if (t.RecAcc.includes("أمان") || t.RecAcc.includes("امان")) pRec.trust += t.RecAmt; else pRec.borrowed += t.RecAmt; }
          }
        }
      }

      if (feeCost > 0) { totalFeesDA += feeCost; recordMonthlyExpense(t.Date, "رسوم تحويل ومقايضة", feeCost, true); }
      if (rCat === "expense" || (t.Type === "مصروف" && rCat !== "payable")) {
        const expDA = t.RecCur === "DA" && t.RecAmt > 0 ? t.RecAmt : (t.SentCur === "DA" && t.SentAmt > 0 ? t.SentAmt : (K || cost || 0));
        if (expDA > 0) recordMonthlyExpense(t.Date, t.RecAcc || "مصاريف", expDA, true);
      }

      let fxGainDA = null, tradeProfitDA = null;
      if (!pending && /خروج بضاعة/.test(status) && t.RecCur === "DA" && t.SentCur !== "DA" && K !== null && t.RecAmt > 0) {
        const diff = round2(t.RecAmt - K);
        fxGainDA = diff; totalFxGainDA += diff;
        if (sCat === "trade") { tradeProfitDA = diff; totalTradeProfitDA += diff; }
      }

      const valInfo = describeValuation(status, t, rCat === "trade" || sCat === "trade", feeCost);
      return { ...t, costDA: cost, feeCostDA: feeCost, fxGainDA, tradeProfitDA, pendingReval: pending, valStatus: status, valuationStatus: valInfo.valuationStatus, valuationLabel: valInfo.valuationLabel, costSourceLabel: valInfo.costSourceLabel };
    });

    ctx.lots.forEach(l => {
      const unliq = Math.max(0, l.initialQty - l.settledDebtQty);
      if (l.debtStatus === "UNSETTLED_DEBT" && unliq > 0.0001 && l.person) {
        const r = activeRows[l.rowId - ENGINE_CONFIG.DATA_START_ROW];
        const outItem = r ? r[ENGINE_CONFIG.COLS.OUT_ITEM] : "";
        if (getAccountCategory(outItem) !== "payable" && getAccountCategory(l.item) !== "payable") {
          const pb = getPerson(l.person, l.unit);
          if (pb) pb.borrowed += unliq;
        }
      }
    });

    const remainingCostDA = {};
    ctx.lots.forEach(l => {
      if (l.remainingStockQty > 1e-9 && l.unitCostDA !== null && l.unitCostDA !== undefined) {
        const k = l.item + "|" + l.unit;
        remainingCostDA[k] = (remainingCostDA[k] || 0) + l.remainingStockQty * l.unitCostDA;
      }
    });

    // الإصلاح الحاسم لمشكلة 8,500 -> 5,700 دج: جمع remainingCostDA لحسابات فئة "trade" فقط
    let totalTradeCostDA = 0;
    Object.keys(remainingCostDA).forEach(k => {
      const [accName, unit] = k.split("|");
      if (getAccountCategory(accName) === "trade" && unit !== "DA") totalTradeCostDA += remainingCostDA[k] || 0;
    });
    Object.keys(balances).forEach(k => {
      const [accName, cur] = k.split("|");
      if (getAccountCategory(accName) === "trade" && cur === "DA" && balances[k] > 0) totalTradeCostDA += balances[k];
    });

    const categoryTotals = { liquid: {}, trade: { totalCostDA: round2(totalTradeCostDA) }, receivable: {}, payable: {}, expense: {} };
    const receivablesList = [], payablesList = [];
    Object.keys(balances).forEach(k => {
      const val = balances[k];
      if (Math.abs(val) <= 1e-6) return;
      const [accName, cur] = k.split("|"), cat = getAccountCategory(accName);
      if (cat === "liquid") categoryTotals.liquid[cur] = (categoryTotals.liquid[cur] || 0) + val;
      else if (cat === "trade") categoryTotals.trade[cur] = (categoryTotals.trade[cur] || 0) + val;
      else if (cat === "receivable") { categoryTotals.receivable[cur] = (categoryTotals.receivable[cur] || 0) + val; receivablesList.push({ account: accName, currency: cur, amount: round2(val) }); }
      else if (cat === "payable") { const owed = val < 0 ? Math.abs(val) : val; categoryTotals.payable[cur] = (categoryTotals.payable[cur] || 0) + owed; payablesList.push({ account: accName, currency: cur, rawBalance: round2(val), owedAmount: round2(owed) }); }
      else if (cat === "expense") categoryTotals.expense[cur] = (categoryTotals.expense[cur] || 0) + val;
    });

    const fxAndTradeLog = enrichedTx
      .filter(e => e.valuationStatus !== "ACCRUAL_UNCONFIRMED" && (e.fxGainDA !== null || e.pendingReval || (e.SentCur && e.RecCur && e.SentCur !== e.RecCur) || getAccountCategory(e.RecAcc) === "trade" || getAccountCategory(e.SentAcc) === "trade"))
      .map(e => ({
        id: e.ID, date: e.Date, desc: e.Desc, person: e.Person,
        sentAmt: e.SentAmt, sentCur: e.SentCur, sentAcc: e.SentAcc,
        recAmt: e.RecAmt, recCur: e.RecCur, recAcc: e.RecAcc,
        isTradeOrProduct: getAccountCategory(e.RecAcc) === "trade" || getAccountCategory(e.SentAcc) === "trade",
        pendingReval: e.pendingReval, valStatus: e.valStatus, valuationStatus: e.valuationStatus,
        valuationLabel: e.valuationLabel, costSourceLabel: e.costSourceLabel,
        costDA: e.costDA, feeCostDA: e.feeCostDA, fxGainDA: e.fxGainDA
      }));

    const curMonth = new Date().toISOString().slice(0, 7);
    const curMonthObj = monthlyExpenseMap[curMonth] || { confirmedDA: 0, unconfirmedAccrualDA: 0, byAccount: {} };
    global.__dinariCtx = ctx;

    return {
      balances, remainingCostDA, accountTxHistory, peopleMap, fxAndTradeLog, impliedRateByCur,
      totalFxGainDA: round2(totalFxGainDA), totalTradeProfitDA: round2(totalTradeProfitDA),
      totalTradeCostDA: round2(totalTradeCostDA), totalFeesDA: round2(totalFeesDA),
      totalConfirmedExpensesDA: round2(totalConfirmedExpensesDA),
      totalUnconfirmedAccrualsDA: round2(totalUnconfirmedAccrualsDA),
      unconfirmedAccrualsByCur,
      monthlyExpenses: { currentMonthKey: curMonth, currentConfirmedDA: round2(curMonthObj.confirmedDA), currentAccruedUnconfirmedDA: round2(curMonthObj.unconfirmedAccrualDA), byMonth: monthlyExpenseMap },
      categoryTotals,
      debtSummary: { receivables: receivablesList, payables: payablesList, totalReceivableByCur: categoryTotals.receivable, totalPayableByCur: categoryTotals.payable },
      enrichedTx
    };
  }

  function getLiquidityByCurrency(cur, balances) {
    const targetCur = String(cur || "DA").trim(), items = [], seen = {};
    let total = 0;
    getAccountsList().forEach(acc => {
      if (!acc || !acc.Name) return;
      const name = String(acc.Name).trim(); seen[name] = true;
      if (normalizeAccountCategory(acc.Category, name) === "liquid") {
        const val = (balances && balances[name + "|" + targetCur]) || 0;
        if (Math.abs(val) > 0.0001) { items.push({ name, category: "liquid", balance: val }); total += val; }
      }
    });
    if (balances) {
      Object.keys(balances).forEach(k => {
        const [accName, bCur] = k.split("|");
        if (bCur === targetCur && !seen[accName] && getAccountCategory(accName) === "liquid") {
          const val = balances[k] || 0;
          if (Math.abs(val) > 0.0001) { items.push({ name: accName, category: "liquid", balance: val }); total += val; }
        }
      });
    }
    return { total: round2(total), items };
  }

  function buildCustomerStatementText(personOrAccountName, engineResult) {
    const target = String(personOrAccountName || "").trim();
    const engine = engineResult || runMaliValuationEngine((global.state && global.state.transactions) || []);
    const fmtFn = typeof global.fmt === "function" ? global.fmt : (n => Number(n || 0).toFixed(2));
    const lines = ["كشف حساب — Dinari", "الجهة / الحساب: " + target, "التاريخ: " + new Date().toISOString().slice(0, 10), "------------------------------"];

    if (engine.peopleMap && engine.peopleMap[target]) {
      const buckets = engine.peopleMap[target];
      Object.keys(buckets).forEach(cur => {
        const b = buckets[cur], liCando = b.lent || 0, lahuIndi = (b.borrowed || 0) + (b.trust || 0), net = liCando - lahuIndi;
        lines.push(`${cur}: لي عنده ${fmtFn(liCando)} | له عندي ${fmtFn(lahuIndi)} | الصافي: ${net >= 0 ? "+" : ""}${fmtFn(net)} ${cur}`);
      });
    }
    Object.keys(engine.balances || {}).forEach(k => {
      const [acc, cur] = k.split("|");
      if (acc === target && Math.abs(engine.balances[k]) > 0.001) {
        lines.push(`رصيد الحساب (${cur}): ${fmtFn(engine.balances[k])} ${cur}`);
      }
    });
    const recent = (engine.enrichedTx || []).filter(t => t.Person === target || t.SentAcc === target || t.RecAcc === target).slice(-10);
    if (recent.length > 0) {
      lines.push("------------------------------", "آخر الحركات:");
      recent.forEach(t => {
        const amt = t.RecAmt > 0 ? `${fmtFn(t.RecAmt)} ${t.RecCur}` : `${fmtFn(t.SentAmt)} ${t.SentCur}`;
        lines.push(`• ${t.Date || "—"} | ${t.Desc || t.Type} | ${amt} (${t.valuationLabel})`);
      });
    }
    return lines.join("\n");
  }

  syncDefaultAccountsArray();
  global.runMaliValuationEngine = runMaliValuationEngine;
  global.getLiquidityByCurrency = getLiquidityByCurrency;
  global.runConverter = runConverter;
  global.MaliEngine = {
    ACCOUNT_CATEGORIES, DEFAULT_ACCOUNTS: UPDATED_DEFAULT_ACCOUNTS,
    normalizeAccountCategory, inferLegacyCategoryByName, getAccountCategory, getAccountCategoryMeta,
    migrateAccountsInPlace, ensureAccountsMigrated, renameOrReclassifyAccount,
    runMaliValuationEngine, getLiquidityByCurrency, buildCustomerStatementText, runConverter
  };
  if (typeof global.renderAll === "function") {
    const origRenderAll = global.renderAll;
    global.renderAll = function () { ensureAccountsMigrated(); return origRenderAll.apply(this, arguments); };
  }
})(typeof window !== "undefined" ? window : globalThis);