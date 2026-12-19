/* Dinari — محرك التقييم: نقل حرفي لمنطق converter (Lots/FIFO/Debt/DAG) دون تعديل قواعده */
(function () {
const ENGINE_CONFIG = { DATA_START_ROW: 4, COLS: { DATE: 0, DESC: 1, OUT_QTY: 2, OUT_UNIT: 3, OUT_ITEM: 4, IN_QTY: 5, IN_UNIT: 6, IN_ITEM: 7, FEE_QTY: 8 } };
function processSingleRow(ctx, rowNum, rowIdx, dateVal, descVal, outQty, outUnit, outItem, inQty, inUnit, inItem, feeQty) {
  const isOutDA = (outUnit.toUpperCase() === "DA");
  const isInDA = (inUnit.toUpperCase() === "DA");
  // تحويل مالي بين الحسابات
  if (isOutDA && isInDA) {
    ctx.rowOutputs[rowIdx] = ["تحويل مالي بين الحسابات (DA ↔ DA)", outQty, inQty, 0];
    return;
  }
  const isInCommodity = (inQty > 0 && inItem !== "" && !isInDA);
  const isOutCommodity = (outQty > 0 && outItem !== "" && !isOutDA);
  // استلام بالدين بتكلفة غير معروفة
  if (isInCommodity && (!isOutDA || outQty === 0) && !isOutCommodity) {
    const lot = createLot(ctx, rowNum, dateVal, inItem, inUnit, inQty);
    lot.valuationStatus = "UNKNOWN";
    lot.debtStatus = "UNSETTLED_DEBT";
    lot.lineageNote = "استلام بالدين - تكلفة غير معروفة";
    pushDebt(ctx, lot);
    pushInventory(ctx, lot);
    ctx.rowOutputs[rowIdx] = ["استلام بالدين (تكلفة غير معروفة)", "", "", ""];
    return;
  }
  const inKey = makeCompositeKey(inItem, inUnit);
  const dQueue = ctx.debtQueues.get(inKey) || [];
  // تسوية ديون
  if (isInCommodity && dQueue.length > 0) {
    // سداد كاش بالدينار
    if (isOutDA && outQty > 0) {
      let paymentQtyRemaining = inQty;
      const effectiveRate = outQty / inQty;
      let totalSettledAmount = 0;
      while (dQueue.length > 0 && paymentQtyRemaining > 0) {
        const debtLot = dQueue[0];
        const unliq = debtLot.initialQty - debtLot.settledDebtQty;
        const takeQty = Math.min(unliq, paymentQtyRemaining);
        const takeAmount = takeQty * effectiveRate;
        const sliceStart = debtLot.settledDebtQty;
        const sliceEnd = sliceStart + takeQty;
        const sliceId = "SLICE-" + (ctx.sliceSeq++);
        debtLot.settledSlices.push({
          sliceId: sliceId, startOffset: sliceStart, endOffset: sliceEnd,
          qty: takeQty, rateDA: effectiveRate, amountDA: takeAmount, settleRowId: rowNum
        });
        debtLot.settledDebtQty += takeQty;
        totalSettledAmount += takeAmount;
        paymentQtyRemaining -= takeQty;
        if (debtLot.settledDebtQty >= debtLot.initialQty - 0.0001) {
          debtLot.debtStatus = "FULLY_PAID";
          dQueue.shift();
        } else {
          debtLot.debtStatus = "PARTIALLY_PAID";
        }
        evaluateLotCompleteness(debtLot, ctx);
      }
      if (paymentQtyRemaining > 0.0001) {
        const excessAmount = paymentQtyRemaining * effectiveRate;
        const excessLot = createLot(ctx, rowNum, dateVal, inItem, inUnit, paymentQtyRemaining);
        excessLot.valuationStatus = "COMPLETED";
        excessLot.debtStatus = "NOT_DEBT";
        excessLot.totalCostDA = excessAmount;
        excessLot.unitCostDA = effectiveRate;
        const sliceId = "SLICE-" + (ctx.sliceSeq++);
        excessLot.settledSlices.push({
          sliceId: sliceId, startOffset: 0, endOffset: paymentQtyRemaining,
          qty: paymentQtyRemaining, rateDA: effectiveRate, amountDA: excessAmount, settleRowId: rowNum
        });
        pushInventory(ctx, excessLot);
        ctx.rowOutputs[rowIdx] = ["تسوية دين + شراء نقدي للفائض", outQty, outQty, 0];
      } else {
        ctx.rowOutputs[rowIdx] = ["تسديد دين", totalSettledAmount, totalSettledAmount, 0];
      }
      return;
    }
    // تسوية دين بسلعة
    if (isOutCommodity) {
      const outKey = makeCompositeKey(outItem, outUnit);
      const invQueue = ctx.inventoryQueues.get(outKey) || [];
      let needed = outQty;
      const sourceSlices = [];
      while (invQueue.length > 0 && needed > 0) {
        const srcLot = invQueue[0];
        const avail = srcLot.remainingStockQty;
        const take = Math.min(avail, needed);
        const sOff = srcLot.initialQty - srcLot.remainingStockQty;
        srcLot.remainingStockQty -= take;
        needed -= take;
        sourceSlices.push({ srcLot: srcLot, qty: take, start: sOff, end: sOff + take });
        if (srcLot.remainingStockQty <= 0.0001) invQueue.shift();
      }
      if (needed > 0.0001) {
        const defLot = createLot(ctx, rowNum, dateVal, outItem, outUnit, needed);
        defLot.remainingStockQty = 0;
        defLot.debtStatus = "UNSETTLED_DEBT";
        defLot.valuationStatus = "UNKNOWN";
        pushDebt(ctx, defLot);
        sourceSlices.push({ srcLot: defLot, qty: needed, start: 0, end: needed });
      }
      let paymentQtyRemaining = inQty;
      let srcIdx = 0;
      let srcUsed = 0;
      const ratio = outQty > 0 ? (inQty / outQty) : 1;
      while (dQueue.length > 0 && paymentQtyRemaining > 0) {
        const dLot = dQueue[0];
        const unliq = dLot.initialQty - dLot.settledDebtQty;
        const takeIn = Math.min(unliq, paymentQtyRemaining);
        dLot.settledDebtQty += takeIn;
        paymentQtyRemaining -= takeIn;
        let neededOut = takeIn / ratio;
        while (neededOut > 0.0001 && srcIdx < sourceSlices.length) {
          const sSlice = sourceSlices[srcIdx];
          const sAvail = sSlice.qty - srcUsed;
          const takeOut = Math.min(sAvail, neededOut);
          const allocStart = sSlice.start + srcUsed;
          const allocEnd = allocStart + takeOut;
          srcUsed += takeOut;
          neededOut -= takeOut;
          const al = {
            allocId: "AL-" + (ctx.allocSeq++),
            targetRowId: rowNum, rowIdx: rowIdx,
            sourceLotId: sSlice.srcLot.lotId, targetLotId: dLot.lotId,
            item: outItem, unit: outUnit, allocatedQty: takeOut,
            consumptionStart: allocStart, consumptionEnd: allocEnd,
            unitCost: null, allocatedCostDA: null, isCostFinal: false
          };
          evaluateAllocationCost(al, sSlice.srcLot);
          ctx.allocations.push(al);
          ctx.allocationsById.set(al.allocId, al);
          if (!ctx.allocationsBySourceLot.has(sSlice.srcLot.lotId)) ctx.allocationsBySourceLot.set(sSlice.srcLot.lotId, []);
          ctx.allocationsBySourceLot.get(sSlice.srcLot.lotId).push(al);
          dLot.parentAllocations.push(al);
          if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
          ctx.rowAllocationsMap.get(rowNum).push(al);
          if (srcUsed >= sSlice.qty - 0.0001) {
            srcIdx++;
            srcUsed = 0;
          }
        }
        if (dLot.settledDebtQty >= dLot.initialQty - 0.0001) {
          dLot.debtStatus = "FULLY_PAID";
          dQueue.shift();
        } else {
          dLot.debtStatus = "PARTIALLY_PAID";
        }
        evaluateLotCompleteness(dLot, ctx);
      }
      if (paymentQtyRemaining > 0.0001) {
        const exLot = createLot(ctx, rowNum, dateVal, inItem, inUnit, paymentQtyRemaining);
        exLot.debtStatus = "BARTER_DERIVED";
        let neededOut = paymentQtyRemaining / ratio;
        while (neededOut > 0.0001 && srcIdx < sourceSlices.length) {
          const sSlice = sourceSlices[srcIdx];
          const sAvail = sSlice.qty - srcUsed;
          const takeOut = Math.min(sAvail, neededOut);
          const allocStart = sSlice.start + srcUsed;
          const allocEnd = allocStart + takeOut;
          srcUsed += takeOut;
          neededOut -= takeOut;
          const al = {
            allocId: "AL-" + (ctx.allocSeq++),
            targetRowId: rowNum, rowIdx: rowIdx,
            sourceLotId: sSlice.srcLot.lotId, targetLotId: exLot.lotId,
            item: outItem, unit: outUnit, allocatedQty: takeOut,
            consumptionStart: allocStart, consumptionEnd: allocEnd,
            unitCost: null, allocatedCostDA: null, isCostFinal: false
          };
          evaluateAllocationCost(al, sSlice.srcLot);
          ctx.allocations.push(al);
          ctx.allocationsById.set(al.allocId, al);
          if (!ctx.allocationsBySourceLot.has(sSlice.srcLot.lotId)) ctx.allocationsBySourceLot.set(sSlice.srcLot.lotId, []);
          ctx.allocationsBySourceLot.get(sSlice.srcLot.lotId).push(al);
          exLot.parentAllocations.push(al);
          if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
          ctx.rowAllocationsMap.get(rowNum).push(al);
          if (srcUsed >= sSlice.qty - 0.0001) {
            srcIdx++;
            srcUsed = 0;
          }
        }
        evaluateLotCompleteness(exLot, ctx);
        pushInventory(ctx, exLot);
      }
      const rAllocs = ctx.rowAllocationsMap.get(rowNum) || [];
      const allFinal = rAllocs.length > 0 && rAllocs.every(a => a.isCostFinal && a.allocatedCostDA !== null);
      const totalOutCost = allFinal ? rAllocs.reduce((s, a) => s + a.allocatedCostDA, 0) : null;
      const feeCost = (allFinal && outQty > 0 && feeQty > 0) ? (totalOutCost * (feeQty / outQty)) : 0;
      const inCost = allFinal ? (totalOutCost - feeCost) : null;
      const title = paymentQtyRemaining > 0.0001 ? "تسوية دين بسلعة + رصيد فائض" : "تسوية دين بسلعة (دين بدين)";
      ctx.rowOutputs[rowIdx] = [
        allFinal ? "تسوية دين بسلعة مكتملة" : title,
        allFinal ? totalOutCost : "",
        allFinal ? inCost : "",
        allFinal ? feeCost : ""
      ];
      return;
    }
  }
  // شراء نقدي مباشر بالدينار
  if (isOutDA && outQty > 0 && isInCommodity) {
    const lot = createLot(ctx, rowNum, dateVal, inItem, inUnit, inQty);
    lot.valuationStatus = "COMPLETED";
    lot.debtStatus = "NOT_DEBT";
    lot.totalCostDA = outQty;
    lot.unitCostDA = outQty / inQty;
    const sliceId = "SLICE-" + (ctx.sliceSeq++);
    lot.settledSlices.push({
      sliceId: sliceId, startOffset: 0, endOffset: inQty,
      qty: inQty, rateDA: outQty / inQty, amountDA: outQty, settleRowId: rowNum
    });
    pushInventory(ctx, lot);
    ctx.rowOutputs[rowIdx] = ["شراء نقدي مكتمل", outQty, outQty, 0];
    return;
  }
  // مقايضة
  if (isOutCommodity && isInCommodity) {
    const outKey = makeCompositeKey(outItem, outUnit);
    const invQueue = ctx.inventoryQueues.get(outKey) || [];
    let needed = outQty;
    const parentAllocations = [];
    while (invQueue.length > 0 && needed > 0) {
      const srcLot = invQueue[0];
      const avail = srcLot.remainingStockQty;
      const take = Math.min(avail, needed);
      const sOff = srcLot.initialQty - srcLot.remainingStockQty;
      srcLot.remainingStockQty -= take;
      needed -= take;
      const al = {
        allocId: "AL-" + (ctx.allocSeq++),
        targetRowId: rowNum, rowIdx: rowIdx,
        sourceLotId: srcLot.lotId, targetLotId: null,
        item: outItem, unit: outUnit, allocatedQty: take,
        consumptionStart: sOff, consumptionEnd: sOff + take,
        unitCost: null, allocatedCostDA: null, isCostFinal: false
      };
      evaluateAllocationCost(al, srcLot);
      ctx.allocations.push(al);
      ctx.allocationsById.set(al.allocId, al);
      if (!ctx.allocationsBySourceLot.has(srcLot.lotId)) ctx.allocationsBySourceLot.set(srcLot.lotId, []);
      ctx.allocationsBySourceLot.get(srcLot.lotId).push(al);
      parentAllocations.push(al);
      if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
      ctx.rowAllocationsMap.get(rowNum).push(al);
      if (srcLot.remainingStockQty <= 0.0001) invQueue.shift();
    }
    let hadDeficit = false;
    if (needed > 0.0001) {
      hadDeficit = true;
      const defLot = createLot(ctx, rowNum, dateVal, outItem, outUnit, needed);
      defLot.remainingStockQty = 0;
      defLot.valuationStatus = "UNKNOWN";
      defLot.debtStatus = "UNSETTLED_DEBT";
      pushDebt(ctx, defLot);
      const al = {
        allocId: "AL-" + (ctx.allocSeq++),
        targetRowId: rowNum, rowIdx: rowIdx,
        sourceLotId: defLot.lotId, targetLotId: null,
        item: outItem, unit: outUnit, allocatedQty: needed,
        consumptionStart: 0, consumptionEnd: needed,
        unitCost: null, allocatedCostDA: null, isCostFinal: false
      };
      evaluateAllocationCost(al, defLot);
      ctx.allocations.push(al);
      ctx.allocationsById.set(al.allocId, al);
      if (!ctx.allocationsBySourceLot.has(defLot.lotId)) ctx.allocationsBySourceLot.set(defLot.lotId, []);
      ctx.allocationsBySourceLot.get(defLot.lotId).push(al);
      parentAllocations.push(al);
      if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
      ctx.rowAllocationsMap.get(rowNum).push(al);
    }
    const derivedLot = createLot(ctx, rowNum, dateVal, inItem, inUnit, inQty);
    derivedLot.parentAllocations = parentAllocations;
    derivedLot.debtStatus = "BARTER_DERIVED";
    parentAllocations.forEach(a => { a.targetLotId = derivedLot.lotId; });
    evaluateLotCompleteness(derivedLot, ctx);
    pushInventory(ctx, derivedLot);
    const allFinal = parentAllocations.length > 0 && parentAllocations.every(a => a.isCostFinal && a.allocatedCostDA !== null);
    const totalOutCost = allFinal ? parentAllocations.reduce((s, a) => s + a.allocatedCostDA, 0) : null;
    const feeCost = (allFinal && outQty > 0 && feeQty > 0) ? (totalOutCost * (feeQty / outQty)) : 0;
    const inCost = allFinal ? (totalOutCost - feeCost) : null;
    if (allFinal) {
      ctx.rowOutputs[rowIdx] = ["مقايضة مكتملة", totalOutCost, inCost, feeCost];
    } else {
      ctx.rowOutputs[rowIdx] = [hadDeficit ? "مقايضة (تكلفة معلقة - اقتراض عجز)" : "مقايضة (تكلفة معلقة)", "", "", ""];
    }
    return;
  }
  // خروج بضاعة / بيع / رسوم
  if (isOutCommodity && (isInDA || inQty === 0)) {
    const outKey = makeCompositeKey(outItem, outUnit);
    const invQueue = ctx.inventoryQueues.get(outKey) || [];
    let needed = outQty;
    const parentAllocations = [];
    while (invQueue.length > 0 && needed > 0) {
      const srcLot = invQueue[0];
      const take = Math.min(srcLot.remainingStockQty, needed);
      const sOff = srcLot.initialQty - srcLot.remainingStockQty;
      srcLot.remainingStockQty -= take;
      needed -= take;
      const al = {
        allocId: "AL-" + (ctx.allocSeq++),
        targetRowId: rowNum, rowIdx: rowIdx,
        sourceLotId: srcLot.lotId, targetLotId: "CONSUMED_SALE",
        item: outItem, unit: outUnit, allocatedQty: take,
        consumptionStart: sOff, consumptionEnd: sOff + take,
        unitCost: null, allocatedCostDA: null, isCostFinal: false
      };
      evaluateAllocationCost(al, srcLot);
      ctx.allocations.push(al);
      ctx.allocationsById.set(al.allocId, al);
      if (!ctx.allocationsBySourceLot.has(srcLot.lotId)) ctx.allocationsBySourceLot.set(srcLot.lotId, []);
      ctx.allocationsBySourceLot.get(srcLot.lotId).push(al);
      parentAllocations.push(al);
      if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
      ctx.rowAllocationsMap.get(rowNum).push(al);
      if (srcLot.remainingStockQty <= 0.0001) invQueue.shift();
    }
    if (needed > 0.0001) {
      const defLot = createLot(ctx, rowNum, dateVal, outItem, outUnit, needed);
      defLot.remainingStockQty = 0;
      defLot.valuationStatus = "UNKNOWN";
      defLot.debtStatus = "UNSETTLED_DEBT";
      pushDebt(ctx, defLot);
      const al = {
        allocId: "AL-" + (ctx.allocSeq++),
        targetRowId: rowNum, rowIdx: rowIdx,
        sourceLotId: defLot.lotId, targetLotId: "CONSUMED_SALE",
        item: outItem, unit: outUnit, allocatedQty: needed,
        consumptionStart: 0, consumptionEnd: needed,
        unitCost: null, allocatedCostDA: null, isCostFinal: false
      };
      evaluateAllocationCost(al, defLot);
      ctx.allocations.push(al);
      ctx.allocationsById.set(al.allocId, al);
      if (!ctx.allocationsBySourceLot.has(defLot.lotId)) ctx.allocationsBySourceLot.set(defLot.lotId, []);
      ctx.allocationsBySourceLot.get(defLot.lotId).push(al);
      parentAllocations.push(al);
      if (!ctx.rowAllocationsMap.has(rowNum)) ctx.rowAllocationsMap.set(rowNum, []);
      ctx.rowAllocationsMap.get(rowNum).push(al);
    }
    const allFinal = parentAllocations.length > 0 && parentAllocations.every(a => a.isCostFinal && a.allocatedCostDA !== null);
    const totalOutCost = allFinal ? parentAllocations.reduce((s, a) => s + a.allocatedCostDA, 0) : null;
    const isFee = (inQty === 0 && inItem !== "");
    if (allFinal) {
      ctx.rowOutputs[rowIdx] = [
        isFee ? "خروج بضاعة (رسوم / مصاريف)" : "خروج بضاعة مقيم",
        totalOutCost,
        isFee ? "" : totalOutCost,
        isFee ? totalOutCost : ""
      ];
    } else {
      ctx.rowOutputs[rowIdx] = [isFee ? "خروج بضاعة (رسوم معلقة)" : "خروج بضاعة (تكلفة غير مكتملة)", "", "", ""];
    }
    return;
  }
  ctx.rowOutputs[rowIdx] = ["عملية غير مصنفة", "", "", ""];
}
function evaluateAllocationCost(alloc, srcLot) {
  const oldCost = alloc.allocatedCostDA;
  const oldFinal = alloc.isCostFinal;
  if (srcLot.valuationStatus === "COMPLETED" && srcLot.unitCostDA !== null && alloc.allocatedQty > 0) {
    alloc.allocatedCostDA = alloc.allocatedQty * srcLot.unitCostDA;
    alloc.unitCost = srcLot.unitCostDA;
    alloc.isCostFinal = true;
    return (oldCost !== alloc.allocatedCostDA || oldFinal !== alloc.isCostFinal);
  }
  if (srcLot.settledSlices && srcLot.settledSlices.length > 0) {
    let coveredCost = 0;
    let coveredQty = 0;
    for (let slice of srcLot.settledSlices) {
      const overlapStart = Math.max(slice.startOffset, alloc.consumptionStart);
      const overlapEnd = Math.min(slice.endOffset, alloc.consumptionEnd);
      if (overlapEnd > overlapStart) {
        const overlapQty = overlapEnd - overlapStart;
        coveredQty += overlapQty;
        coveredCost += overlapQty * slice.rateDA;
      }
    }
    if (coveredQty >= alloc.allocatedQty - 0.0001 && alloc.allocatedQty > 0) {
      alloc.allocatedCostDA = coveredCost;
      alloc.unitCost = coveredCost / alloc.allocatedQty;
      alloc.isCostFinal = true;
      return (oldCost !== alloc.allocatedCostDA || oldFinal !== alloc.isCostFinal);
    }
  }
  alloc.allocatedCostDA = null;
  alloc.unitCost = null;
  alloc.isCostFinal = false;
  return (oldCost !== null || oldFinal !== false);
}
function evaluateLotCompleteness(lot, ctx) {
  const oldCost = lot.totalCostDA;
  const oldStatus = lot.valuationStatus;
  const cashCost = (lot.settledSlices || []).reduce((s, sl) => s + sl.amountDA, 0);
  const allAllocsFinal = !lot.parentAllocations || lot.parentAllocations.length === 0 || 
    lot.parentAllocations.every(pa => {
      const rec = ctx.allocationsById.get(pa.allocId) || pa;
      return rec.isCostFinal && rec.allocatedCostDA !== null;
    });
  const allocCost = (lot.parentAllocations || []).reduce((s, pa) => {
    const rec = ctx.allocationsById.get(pa.allocId) || pa;
    return s + (rec.allocatedCostDA || 0);
  }, 0);
  if (lot.debtStatus === "FULLY_PAID" || lot.debtStatus === "NOT_DEBT" || lot.debtStatus === "BARTER_DERIVED") {
    if (allAllocsFinal && lot.initialQty > 0) {
      const totalCost = cashCost + allocCost;
      lot.totalCostDA = totalCost;
      lot.settledCostDA = totalCost;
      lot.unitCostDA = totalCost / lot.initialQty;
      lot.valuationStatus = "COMPLETED";
      return (oldCost !== totalCost || oldStatus !== "COMPLETED");
    }
  }
  return (oldCost !== null || oldStatus !== "UNKNOWN");
}
function resolveDAGCostPropagation(ctx) {
  const queue = [...ctx.lots];
  let maxLoop = ctx.lots.length * 100;
  let loops = 0;
  while (queue.length > 0 && loops < maxLoop) {
    loops++;
    const currentLot = queue.shift();
    const relatedAllocs = ctx.allocationsBySourceLot.get(currentLot.lotId) || [];
    for (let alloc of relatedAllocs) {
      const changed = evaluateAllocationCost(alloc, currentLot);
      if (changed) {
        if (alloc.targetLotId && alloc.targetLotId !== "CONSUMED_SALE") {
          const targetLot = ctx.lotsById.get(alloc.targetLotId);
          if (targetLot) {
            const lotChanged = evaluateLotCompleteness(targetLot, ctx);
            if (lotChanged) queue.push(targetLot);
          }
        }
      }
    }
  }
  for (let i = 0; i < ctx.rowOutputs.length; i++) {
    const rowNum = i + ENGINE_CONFIG.DATA_START_ROW;
    const currentStatus = String(ctx.rowOutputs[i][0] || "");
    if (currentStatus === "" || currentStatus.startsWith("تحويل مالي") || currentStatus === "شراء نقدي مكتمل") {
      continue;
    }
    const rowLots = ctx.lots.filter(l => l.rowId === rowNum);
    const pureDebt = rowLots.find(l => (l.debtStatus === "FULLY_PAID" || l.debtStatus === "NOT_DEBT") && currentStatus.startsWith("استلام بالدين"));
    if (pureDebt && pureDebt.totalCostDA !== null) {
      ctx.rowOutputs[i] = ["استلام بالدين مقيم بأثر رجعي", "", pureDebt.totalCostDA, 0];
      continue;
    }
    const rowAllocs = ctx.rowAllocationsMap.get(rowNum) || [];
    if (rowAllocs.length > 0) {
      const allFinal = rowAllocs.every(a => a.isCostFinal && a.allocatedCostDA !== null);
      if (allFinal) {
        const totalOutCost = rowAllocs.reduce((s, a) => s + a.allocatedCostDA, 0);
        const feeCost = (typeof ctx.rowOutputs[i][3] === "number") ? ctx.rowOutputs[i][3] : 0;
        const inCost = totalOutCost - feeCost;
        if (currentStatus.includes("مقايضة")) {
          ctx.rowOutputs[i] = ["مقايضة مكتملة بأثر رجعي", totalOutCost, inCost, feeCost];
        } else if (currentStatus.includes("خروج بضاعة")) {
          const isFee = currentStatus.includes("رسوم");
          ctx.rowOutputs[i] = ["خروج بضاعة مقيم بأثر رجعي", totalOutCost, isFee ? "" : totalOutCost, isFee ? totalOutCost : ""];
        } else if (currentStatus.includes("تسوية دين")) {
          ctx.rowOutputs[i] = ["تسوية دين بسلعة مكتملة بأثر رجعي", totalOutCost, inCost, feeCost];
        }
      }
    }
  }
}
function createLot(ctx, rowId, dateVal, item, unit, qty) {
  const lotId = "LOT-" + String(ctx.lotSeq++).padStart(4, "0");
  const lot = {
    lotId: lotId, rowId: rowId, date: dateVal, item: item, unit: unit,
    itemKey: makeCompositeKey(item, unit), initialQty: qty, remainingStockQty: qty,
    settledDebtQty: 0, settledCostDA: null, totalCostDA: null, unitCostDA: null,
    settledSlices: [], valuationStatus: "UNKNOWN", debtStatus: "NONE", parentAllocations: [], lineageNote: ""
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
function makeCompositeKey(item, unit) {
  return normalizeText(item) + "___" + normalizeText(unit);
}
function normalizeText(val) {
  if (!val) return "";
  return String(val).trim().replace(/\s+/g, " ");
}
function parseCleanNumber(val) {
  if (val === null || val === undefined || val === "") return 0;
  if (typeof val === "number") return isNaN(val) ? 0 : val;
  let s = String(val).trim().replace(/\u066b/g, ".").replace(/\u060c/g, ",");
  for (let i = 0; i < "٠١٢٣٤٥٦٧٨٩".length; i++) s = s.split("٠١٢٣٤٥٦٧٨٩"[i]).join(String(i));
  let isNegative = false;
  if ((s.startsWith("(") && s.endsWith(")")) || s.includes("-")) {
    isNegative = true;
    s = s.replace(/[\(\)\-]/g, "").trim();
  }
  s = s.replace(/[^-\d.,]/g, "");
  if (!s) return 0;
  if (s.includes(",") && s.includes(".")) {
    s = (s.lastIndexOf(".") > s.lastIndexOf(",")) ? s.split(",").join("") : s.split(".").join("").split(",").join(".");
  } else if (s.includes(",")) {
    const p = s.split(",");
    s = (p.length === 2) ? p[0] + "." + p[1] : s.split(",").join("");
  }
  const num = parseFloat(s);
  return isNaN(num) ? 0 : (isNegative ? -num : num);
}
function runConverter(raw) {
  const numRows = raw.length;
  const ctx = {
    lots: [],
    lotsById: new Map(),
    debtQueues: new Map(),
    inventoryQueues: new Map(),
    allocations: [],
    allocationsById: new Map(),
    allocationsBySourceLot: new Map(),
    settlements: [],
    errors: [],
    costLayersRecords: [],
    rowOutputs: new Array(raw.length),
    rowAllocationsMap: new Map(),
    lotSeq: 1,
    allocSeq: 1,
    settleSeq: 1,
    sliceSeq: 1
  };
  for (let i = 0; i < numRows; i++) {
    const rowNum = i + ENGINE_CONFIG.DATA_START_ROW;
    const r = raw[i];
    const dateVal = r[ENGINE_CONFIG.COLS.DATE];
    const descVal = String(r[ENGINE_CONFIG.COLS.DESC] || "").trim();
    const outQty = parseCleanNumber(r[ENGINE_CONFIG.COLS.OUT_QTY]);
    const outUnit = normalizeText(r[ENGINE_CONFIG.COLS.OUT_UNIT]);
    const outItem = normalizeText(r[ENGINE_CONFIG.COLS.OUT_ITEM]);
    const inQty = parseCleanNumber(r[ENGINE_CONFIG.COLS.IN_QTY]);
    const inUnit = normalizeText(r[ENGINE_CONFIG.COLS.IN_UNIT]);
    const inItem = normalizeText(r[ENGINE_CONFIG.COLS.IN_ITEM]);
    const feeQty = parseCleanNumber(r[ENGINE_CONFIG.COLS.FEE_QTY]);
    if (outQty === 0 && inQty === 0 && !outItem && !inItem) {
      ctx.rowOutputs[i] = ["", "", "", ""];
      continue;
    }
    processSingleRow(ctx, rowNum, i, dateVal, descVal, outQty, outUnit, outItem, inQty, inUnit, inItem, feeQty);
  }
  resolveDAGCostPropagation(ctx);
  return ctx;
}

const isTradeAccountOrDesc = (acc, desc, type) => {
  const m = (state.accounts || []).find(a => a.Name === acc);
  const t = String(type || "").toLowerCase();
  return !!((m && String(m.Category).toLowerCase() === "trade") || t.includes("تجارة") || t.includes("aliexpress") || String(acc || "").includes("منتجات") || String(acc || "").includes("تجارة"));
};
const num = v => Number(String(v == null ? "" : v).replace(/,/g, "")) || 0;
const cmpDate = (a, b) => String(a.Date || "").slice(0, 10).localeCompare(String(b.Date || "").slice(0, 10));
const orig = window.runMaliValuationEngine;
window.runMaliValuationEngine = function (transactions) {
  const eng = orig(transactions);
  try {
    const order = transactions.map((_, i) => i).sort((a, b) => cmpDate(transactions[a], transactions[b]) || a - b);
    const raw = order.map(i => { const t = transactions[i]; return [t.Date || "", t.Desc || "", num(t.SentAmt), t.SentCur || "", t.SentAcc || "", num(t.RecAmt), t.RecCur || "", t.RecAcc || "", num(t.Fee)]; });
    const ctx = runConverter(raw);
    let gain = 0, trade = 0;
    order.forEach((i, k) => {
      const t = transactions[i], o = ctx.rowOutputs[k] || ["", "", "", ""], e = eng.enrichedTx[i];
      const status = String(o[0] || ""), K = o[1] === "" ? null : Number(o[1]), L = o[2] === "" ? null : Number(o[2]);
      const pending = /معلقة|غير مكتملة/.test(status);
      const cost = pending ? 0 : (K || L || 0);
      let fx = null;
      if (!pending && /خروج بضاعة/.test(status) && t.RecCur === "DA" && t.SentCur !== "DA" && K != null) { fx = Number((num(t.RecAmt) - K).toFixed(2)); gain += fx; }
      if (!pending && t.RecCur !== "DA" && isTradeAccountOrDesc(t.RecAcc, t.Desc, t.Type) && !/تسديد دين|تسوية دين \+/.test(status)) trade += cost;
      e.costDA = cost; e.fxGainDA = fx; e.pendingReval = pending; e.valStatus = status;
    });
    const rem = {};
    ctx.lots.forEach(l => { if (l.remainingStockQty > 1e-9 && l.unitCostDA != null) { const k = l.item + "|" + l.unit; rem[k] = (rem[k] || 0) + l.remainingStockQty * l.unitCostDA; } });
    eng.remainingCostDA = rem; eng.totalFxGainDA = gain; eng.totalTradeCostDA = trade;
    eng.fxAndTradeLog = eng.enrichedTx.filter(e => e.fxGainDA !== null || e.pendingReval || (e.SentCur && e.RecCur && e.SentCur !== e.RecCur) || isTradeAccountOrDesc(e.RecAcc, e.Desc, e.Type))
      .map(e => ({ date: e.Date, desc: e.Desc, person: e.Person, sentAmt: e.SentAmt, sentCur: e.SentCur, sentAcc: e.SentAcc, recAmt: e.RecAmt, recCur: e.RecCur, recAcc: e.RecAcc, isTradeOrProduct: isTradeAccountOrDesc(e.RecAcc, e.Desc, e.Type), pendingReval: e.pendingReval, costDA: e.costDA, fxGainDA: e.fxGainDA }));
    window.__dinariCtx = ctx;
  } catch (err) { console.error("Dinari engine error", err); }
  return eng;
};
window.runConverter = runConverter;
})();
