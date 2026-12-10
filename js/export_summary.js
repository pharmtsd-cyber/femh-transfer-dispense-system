// js/export_summary.js
let rawExportTransactions = [];
let filteredExportTransactions = [];
let currentExportSummaryList = [];
let hasInitializedExportFlowSelection = false;

window.initExportSummaryModule = function() {
    setExportDatesToToday();
    bindExportSummaryEvents();
};

window.initExportSummaryView = async function() {
    updatePerspectiveLabel();
    const startEl = document.getElementById('expStartDate');
    const endEl = document.getElementById('expEndDate');
    if (startEl && endEl && !startEl.value && !endEl.value) {
        setExportDatesToToday();
    }
    await fetchAndRenderExportSummary();
};

function getTaipeiTodayStr() {
    return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
}

function formatTaipeiDateTime(raw) {
    if (!raw) return '-';
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
        const d = new Date(str);
        if (!isNaN(d.getTime())) {
            return new Date(d.getTime() + 8 * 3600 * 1000)
                .toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        }
    }
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
        const d = new Date(str.replace(' ', 'T') + 'Z');
        if (!isNaN(d.getTime())) {
            return new Date(d.getTime() + 8 * 3600 * 1000)
                .toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        }
    }
    return str;
}

function setExportDatesToToday() {
    const today = getTaipeiTodayStr();
    const startEl = document.getElementById('expStartDate');
    const endEl = document.getElementById('expEndDate');
    if (startEl) startEl.value = today;
    if (endEl) endEl.value = today;
}

function getCurrentUserUnitName() {
    return (window.currentUser?.station || window.currentUser?.dept || '').trim();
}

function updatePerspectiveLabel() {
    const el = document.getElementById('expPerspectiveLabel');
    const unit = getCurrentUserUnitName();
    if (el) {
        el.innerText = unit
            ? `目前視角單位：${unit}（撥入本單位為「+」，撥出至他單位為「-」；請展開明細勾選或單筆作廢，已標記 SAP 或已作廢不可作廢）`
            : '目前視角：全部單位';
    }
}

function getSignedQtyForUnit(row) {
    const absQty = Math.abs(Number(row.quantity || 0));
    const myUnit = getCurrentUserUnitName();
    const outDept = (row.out_dept || '').trim();
    const inDept = (row.in_dept || '').trim();

    if (!myUnit) return absQty;
    if (outDept === myUnit && inDept !== myUnit) return -absQty;
    if (inDept === myUnit && outDept !== myUnit) return absQty;
    return absQty;
}

function formatSignedQtyBadge(signedQty) {
    if (signedQty < 0) {
        return `<span class="fw-bold text-danger fs-6">${signedQty}</span>`;
    }
    if (signedQty > 0) {
        return `<span class="fw-bold text-success fs-6">+${signedQty}</span>`;
    }
    return `<span class="fw-bold text-secondary fs-6">0</span>`;
}

function getExportSapBadgeHtml(status, reason) {
    if (status === '已輸入SAP') {
        return `<span class="badge bg-success">已輸入SAP</span>${reason ? `<div class="small text-muted">${API.escapeHtml(reason)}</div>` : ''}`;
    }
    if (status === '不輸入SAP') {
        return `<span class="badge bg-warning text-dark">不輸入SAP</span>${reason ? `<div class="small text-muted">${API.escapeHtml(reason)}</div>` : ''}`;
    }
    return `<span class="badge bg-secondary">待處理</span>`;
}

function isFlowRelatedToCurrentUser(flowStr) {
    const station = (window.currentUser?.station || '').trim();
    const dept = (window.currentUser?.dept || '').trim();
    const keywords = [station, dept].filter(Boolean);
    if (!keywords.length) return true;
    return keywords.some(kw => flowStr.includes(kw));
}

function getCheckedFlowSet() {
    const checks = Array.from(document.querySelectorAll('#expFlowCheckboxContainer .exp-flow-cb'));
    if (!checks.length) return null;
    return new Set(checks.filter(cb => cb.checked).map(cb => cb.value));
}

function setFlowCheckboxesByMode(mode) {
    const checks = Array.from(document.querySelectorAll('#expFlowCheckboxContainer .exp-flow-cb'));
    if (!checks.length) return;

    if (mode === 'all') {
        checks.forEach(cb => { cb.checked = true; });
    } else if (mode === 'none') {
        checks.forEach(cb => { cb.checked = false; });
    } else {
        const matched = checks.filter(cb => isFlowRelatedToCurrentUser(cb.value));
        if (matched.length > 0) {
            checks.forEach(cb => { cb.checked = isFlowRelatedToCurrentUser(cb.value); });
        } else {
            checks.forEach(cb => { cb.checked = true; });
        }
    }
    applyExportFiltersAndRender();
}

function renderExportFlowCheckboxes(rows) {
    const container = document.getElementById('expFlowCheckboxContainer');
    if (!container) return;

    const prevChecked = getCheckedFlowSet();
    const flows = Array.from(new Set(
        rows
            .filter(r => r.out_dept || r.in_dept)
            .map(r => `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`)
    )).sort();

    if (!flows.length) {
        container.innerHTML = '<span class="text-muted small">目前查詢區間無調撥流向</span>';
        return;
    }

    container.innerHTML = flows.map((flow, idx) => {
        const cbId = `expFlowCb_${idx}`;
        let checked = false;
        if (!hasInitializedExportFlowSelection) {
            checked = isFlowRelatedToCurrentUser(flow);
        } else if (prevChecked) {
            checked = prevChecked.has(flow);
        } else {
            checked = true;
        }

        return `
            <div class="form-check form-check-inline m-0">
                <input class="form-check-input exp-flow-cb" type="checkbox" id="${cbId}" value="${API.escapeHtml(flow)}" ${checked ? 'checked' : ''}>
                <label class="form-check-label small" for="${cbId}" style="cursor:pointer;">${API.escapeHtml(flow)}</label>
            </div>
        `;
    }).join('');

    hasInitializedExportFlowSelection = true;

    container.querySelectorAll('.exp-flow-cb').forEach(cb => {
        cb.addEventListener('change', applyExportFiltersAndRender);
    });
}

function printUnitPerspectiveCsv() {
    const detailRows = filteredExportTransactions || [];
    const summaryRows = currentExportSummaryList || [];

    if (!detailRows.length && !summaryRows.length) {
        Swal.fire('提醒', '目前篩選條件下無資料可列印 CSV', 'info');
        return;
    }

    const escapeCell = (val) => {
        const s = val === null || val === undefined ? "" : String(val);
        return `"${s.replace(/"/g, '""')}"`;
    };

    const lines = [];

    lines.push(["【依藥品代碼 (inv_code) 統計總量】"].map(escapeCell).join(","));
    lines.push(["藥品代碼", "批價代碼", "藥品名稱", "筆數", "總數量(單位視角)"].map(escapeCell).join(","));
    summaryRows.forEach(s => {
        lines.push([
            s.inv_code,
            s.price_code || "",
            s.drug_name || "",
            s.tx_count,
            s.total_qty
        ].map(escapeCell).join(","));
    });

    lines.push("");

    lines.push(["【明細清單】"].map(escapeCell).join(","));
    lines.push([
        "時間", "撥出單位", "撥入單位", "流向", "管制藥",
        "工作站", "作業項目", "藥品代碼", "批價代碼", "藥品名稱",
        "數量(單位視角)", "結存量", "操作藥師", "紀錄狀態", "SAP狀態", "SAP原因", "作廢原因", "備註"
    ].map(escapeCell).join(","));

    const sortedDetails = [...detailRows].sort((a, b) => {
        const flowA = `${a.out_dept || ''} -> ${a.in_dept || ''}`;
        const flowB = `${b.out_dept || ''} -> ${b.in_dept || ''}`;
        const cmp = flowA.localeCompare(flowB);
        if (cmp !== 0) return cmp;
        return String(a.inv_code || '').localeCompare(String(b.inv_code || ''));
    });

    sortedDetails.forEach(r => {
        const isVoid = r.record_status === '已作廢';
        const flowStr = `${r.out_dept || '-'} -> ${r.in_dept || '-'}`;
        const signedQty = isVoid ? 0 : getSignedQtyForUnit(r);
        const balCsv = isVoid
            ? "-"
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? r.balance_after
                : "-");
        lines.push([
            formatTaipeiDateTime(r.created_at),
            r.out_dept || "",
            r.in_dept || "",
            flowStr,
            r.is_ctrl ? "是" : "否",
            r.station || "",
            r.action_type || "",
            r.inv_code || "",
            r.price_code || "",
            r.drug_name || "",
            signedQty,
            balCsv,
            r.operator_name || "",
            r.record_status || "",
            r.sap_status || "待處理",
            r.sap_reason || "",
            r.void_reason || "",
            r.remark || ""
        ].map(escapeCell).join(","));
    });

    const myUnit = getCurrentUserUnitName();
    const bom = "\uFEFF";
    const blob = new Blob([bom + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `調撥明細_${myUnit || '單位'}_${getTaipeiTodayStr()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

function bindExportSummaryEvents() {
    const todayBtn = document.getElementById('expTodayBtn');
    if (todayBtn && todayBtn.dataset.bound !== '1') {
        todayBtn.dataset.bound = '1';
        todayBtn.addEventListener('click', () => {
            setExportDatesToToday();
            fetchAndRenderExportSummary();
        });
    }

    const flowDefaultBtn = document.getElementById('expFlowDefaultBtn');
    if (flowDefaultBtn && flowDefaultBtn.dataset.bound !== '1') {
        flowDefaultBtn.dataset.bound = '1';
        flowDefaultBtn.addEventListener('click', () => setFlowCheckboxesByMode('default'));
    }

    const flowAllBtn = document.getElementById('expFlowSelectAllBtn');
    if (flowAllBtn && flowAllBtn.dataset.bound !== '1') {
        flowAllBtn.dataset.bound = '1';
        flowAllBtn.addEventListener('click', () => setFlowCheckboxesByMode('all'));
    }

    const flowClearBtn = document.getElementById('expFlowClearAllBtn');
    if (flowClearBtn && flowClearBtn.dataset.bound !== '1') {
        flowClearBtn.dataset.bound = '1';
        flowClearBtn.addEventListener('click', () => setFlowCheckboxesByMode('none'));
    }

    const searchBtn = document.getElementById('expSearchBtn');
    if (searchBtn && searchBtn.dataset.bound !== '1') {
        searchBtn.dataset.bound = '1';
        searchBtn.addEventListener('click', fetchAndRenderExportSummary);
    }

    ['expIsCtrl', 'expSapStatus'].forEach(id => {
        const el = document.getElementById(id);
        if (el && el.dataset.bound !== '1') {
            el.dataset.bound = '1';
            el.addEventListener('change', applyExportFiltersAndRender);
        }
    });

    const kwEl = document.getElementById('expDrugKeyword');
    if (kwEl && kwEl.dataset.bound !== '1') {
        kwEl.dataset.bound = '1';
        kwEl.addEventListener('input', applyExportFiltersAndRender);
    }

    const batchVoidBtn = document.getElementById('expBatchVoidBtn');
    if (batchVoidBtn && batchVoidBtn.dataset.bound !== '1') {
        batchVoidBtn.dataset.bound = '1';
        batchVoidBtn.addEventListener('click', submitBatchVoidExportRows);
    }

    const csvBtn = document.getElementById('expDownloadCsvBtn');
    if (csvBtn && csvBtn.dataset.bound !== '1') {
        csvBtn.dataset.bound = '1';
        csvBtn.addEventListener('click', printUnitPerspectiveCsv);
    }
}

async function fetchAndRenderExportSummary() {
    updatePerspectiveLabel();
    const startDate = document.getElementById('expStartDate')?.value || '';
    const endDate = document.getElementById('expEndDate')?.value || '';

    try {
        const rows = await API.get("getTransactions", { startDate, endDate, category: "調撥" });
        rawExportTransactions = Array.isArray(rows) ? rows : [];
        renderExportFlowCheckboxes(rawExportTransactions);
        applyExportFiltersAndRender();
    } catch (err) {
        Swal.fire('查詢失敗', err.message, 'error');
    }
}

function applyExportFiltersAndRender() {
    const keyword = (document.getElementById('expDrugKeyword')?.value || '').trim().toUpperCase();
    const isCtrl = document.getElementById('expIsCtrl')?.value || '全部';
    const sapStatus = document.getElementById('expSapStatus')?.value || '全部';
    const checkedFlows = getCheckedFlowSet();

    filteredExportTransactions = rawExportTransactions.filter(r => {
        if (isCtrl !== '全部' && String(r.is_ctrl ? 1 : 0) !== isCtrl) return false;

        if (checkedFlows) {
            const rowFlow = `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
            if (!checkedFlows.has(rowFlow)) return false;
        }

        const rowSap = r.sap_status || '待處理';
        if (sapStatus !== '全部' && rowSap !== sapStatus) return false;

        if (keyword) {
            const match = (r.inv_code || '').toUpperCase().includes(keyword) ||
                          (r.price_code || '').toUpperCase().includes(keyword) ||
                          (r.drug_name || '').toUpperCase().includes(keyword);
            if (!match) return false;
        }
        return true;
    });

    const totalBadge = document.getElementById('expPageTotalBadge');
    if (totalBadge) totalBadge.innerText = `共 ${filteredExportTransactions.length} 筆`;

    rebuildExportSummaryList();
    renderExportGroupedView();
}

function rebuildExportSummaryList() {
    const sumMap = new Map();
    filteredExportTransactions.filter(r => r.record_status !== '已作廢').forEach(r => {
        const key = r.inv_code || 'UNKNOWN';
        if (!sumMap.has(key)) {
            sumMap.set(key, {
                inv_code: r.inv_code,
                price_code: r.price_code,
                drug_name: r.drug_name,
                tx_count: 0,
                total_qty: 0
            });
        }
        const s = sumMap.get(key);
        s.tx_count += 1;
        s.total_qty += getSignedQtyForUnit(r);
    });

    currentExportSummaryList = Array.from(sumMap.values()).sort((a, b) =>
        String(a.inv_code).localeCompare(String(b.inv_code))
    );
}

function renderExportGroupedView() {
    const container = document.getElementById('expGroupedContainer');
    const flowBadge = document.getElementById('expFlowCountBadge');
    if (!container) return;

    if (!filteredExportTransactions.length) {
        if (flowBadge) flowBadge.innerText = '0 個流向';
        container.innerHTML = '<div class="text-center text-muted py-5 border rounded bg-light">目前篩選條件下無調撥紀錄</div>';
        updateExportSelectedCount();
        return;
    }

    const flowMap = new Map();
    filteredExportTransactions.forEach(r => {
        const flowKey = `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
        if (!flowMap.has(flowKey)) flowMap.set(flowKey, new Map());
        const drugMap = flowMap.get(flowKey);
        const invKey = r.inv_code || 'UNKNOWN';
        if (!drugMap.has(invKey)) {
            drugMap.set(invKey, {
                inv_code: r.inv_code,
                price_code: r.price_code,
                drug_name: r.drug_name,
                netQty: 0,
                items: []
            });
        }
        const entry = drugMap.get(invKey);
        if (r.record_status !== '已作廢') {
            entry.netQty += getSignedQtyForUnit(r);
        }
        entry.items.push(r);
    });

    if (flowBadge) flowBadge.innerText = `${flowMap.size} 個流向`;

    let html = '';
    let groupIdx = 0;

    flowMap.forEach((drugMap, flowName) => {
        groupIdx++;
        const itemCount = drugMap.size;
        const txTotalCount = Array.from(drugMap.values()).reduce((sum, g) => sum + g.items.length, 0);

        let rowsHtml = '';
        let drugIdx = 0;

        drugMap.forEach((group) => {
            drugIdx++;
            const collapseId = `expDetail_${groupIdx}_${drugIdx}`;

            rowsHtml += `
                <tr class="table-white">
                    <td class="fw-bold font-monospace">${API.escapeHtml(group.inv_code)}</td>
                    <td class="font-monospace">${API.escapeHtml(group.price_code || '-')}</td>
                    <td class="text-start fw-bold">${API.escapeHtml(group.drug_name)}</td>
                    <td>${formatSignedQtyBadge(group.netQty)}</td>
                    <td>${group.items.length} 筆</td>
                    <td>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="toggleExpDetailRow('${collapseId}')">🔍 明細</button>
                    </td>
                </tr>
                <tr id="${collapseId}" class="hidden bg-light">
                    <td colspan="6" class="p-2">
                        <table class="table table-sm table-bordered mb-0 text-center align-middle bg-white">
                            <thead class="table-secondary small">
                                <tr>
                                    <th style="width:5%;">選取</th>
                                    <th>時間</th>
                                    <th>數量</th>
                                    <th>結存量</th>
                                    <th>操作藥師</th>
                                    <th>SAP 狀態 / 原因</th>
                                    <th>紀錄狀態</th>
                                    <th>作廢操作</th>
                                </tr>
                            </thead>
                            <tbody class="small">
                                ${group.items.map(item => {
                                    const isVoid = item.record_status === '已作廢';
                                    const hasSap = Boolean(item.sap_status);
                                    const canVoid = !isVoid && !hasSap;
                                    const signedQty = isVoid ? 0 : getSignedQtyForUnit(item);
                                    const balText = isVoid
                                        ? '-'
                                        : (item.balance_after !== null && item.balance_after !== undefined && item.balance_after !== ''
                                            ? String(item.balance_after)
                                            : '-');

                                    let actionCell = '-';
                                    if (isVoid) {
                                        actionCell = `<span class="text-muted">${API.escapeHtml(item.void_reason || '已作廢')}</span>`;
                                    } else if (hasSap) {
                                        actionCell = `<span class="badge bg-info text-dark" title="已標記 SAP 狀態，不可作廢">SAP已鎖定</span>`;
                                    } else {
                                        actionCell = `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="voidSingleExportRow(${item.id})">作廢</button>`;
                                    }

                                    return `
                                        <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                                            <td>
                                                ${canVoid
                                                    ? `<input type="checkbox" class="form-check-input exp-tx-checkbox" value="${item.id}" data-group-id="${collapseId}" onchange="updateExportSelectedCount()">`
                                                    : `<span class="text-muted">-</span>`}
                                            </td>
                                            <td class="font-monospace">${API.escapeHtml(formatTaipeiDateTime(item.created_at))}</td>
                                            <td>${isVoid ? `<span class="text-decoration-line-through">${getSignedQtyForUnit(item)}</span>` : formatSignedQtyBadge(signedQty)}</td>
                                            <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                                            <td>${API.escapeHtml(item.operator_name)}</td>
                                            <td>${getExportSapBadgeHtml(item.sap_status, item.sap_reason)}</td>
                                            <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(item.record_status || '正常')}</span></td>
                                            <td>${actionCell}</td>
                                        </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                    </td>
                </tr>
            `;
        });

        html += `
            <div class="card mb-3 border-secondary shadow-sm">
                <div class="card-header bg-light d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                    <div class="d-flex align-items-center gap-2">
                        <strong class="text-dark">🚚 流向：${API.escapeHtml(flowName)}</strong>
                        <span class="badge bg-primary">${itemCount} 項</span>
                        <span class="badge bg-light text-dark border">${txTotalCount} 筆明細</span>
                    </div>
                </div>
                <div class="table-responsive" id="expFlowCard_${groupIdx}">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        <thead class="table-light">
                            <tr>
                                <th style="width:12%;">藥品代碼</th>
                                <th style="width:11%;">批價代碼</th>
                                <th>藥品名稱</th>
                                <th style="width:12%;">淨異動量</th>
                                <th style="width:9%;">筆數</th>
                                <th style="width:10%;">明細</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
    updateExportSelectedCount();
}

window.toggleExpDetailRow = function(collapseId) {
    document.getElementById(collapseId)?.classList.toggle('hidden');
};

window.updateExportSelectedCount = function() {
    const count = document.querySelectorAll('#expGroupedContainer .exp-tx-checkbox:checked').length;
    const label = document.getElementById('expSelectedCountLabel');
    if (label) label.innerText = `已選 ${count} 筆明細`;
};

async function askVoidReasonModal(defaultReason = '輸入錯誤') {
    const ask = await Swal.fire({
        icon: 'warning',
        title: '確認作廢所選調撥紀錄？',
        input: 'text',
        inputLabel: '作廢理由（可修改，留空預設為「輸入錯誤」，作廢後僅留檔不刪除）',
        inputValue: defaultReason,
        inputPlaceholder: '輸入錯誤',
        showCancelButton: true,
        confirmButtonText: '確認作廢',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545'
    });
    if (!ask.isConfirmed) return null;
    return (ask.value ?? '').trim() || '輸入錯誤';
}

async function submitBatchVoidExportRows() {
    const ids = Array.from(document.querySelectorAll('#expGroupedContainer .exp-tx-checkbox:checked'))
        .map(cb => parseInt(cb.value, 10));

    if (!ids.length) {
        Swal.fire('提醒', '請先展開明細並勾選至少一筆可作廢的調撥紀錄', 'warning');
        return;
    }

    const lockedRows = filteredExportTransactions.filter(r => ids.includes(Number(r.id)) && r.sap_status);
    if (lockedRows.length) {
        Swal.fire('無法作廢', '勾選項目中包含已標記 SAP 狀態的紀錄，請取消勾選後再試', 'warning');
        return;
    }

    const inputReason = (document.getElementById('expBatchVoidReasonInput')?.value ?? '').trim() || '輸入錯誤';
    const finalReason = await askVoidReasonModal(inputReason);
    if (finalReason === null) return;

    try {
        for (const txId of ids) {
            await API.post("updateTransactionStatus", {
                id: txId,
                mode: "void",
                reason: finalReason,
                operator_id: window.currentUser?.empId || "",
                operator_name: window.currentUser?.name || ""
            });
        }
        await fetchAndRenderExportSummary();
        Swal.fire({ icon: 'success', title: `已作廢 ${ids.length} 筆紀錄`, timer: 1200, showConfirmButton: false });
    } catch (err) {
        Swal.fire('作廢失敗', err.message, 'error');
    }
}

window.voidSingleExportRow = async function(txId) {
    const target = filteredExportTransactions.find(x => Number(x.id) === Number(txId));
    if (target?.sap_status) {
        Swal.fire('無法作廢', `此筆紀錄已標記為「${target.sap_status}」，不可作廢`, 'warning');
        return;
    }

    const currentReason = (document.getElementById('expBatchVoidReasonInput')?.value ?? '').trim() || '輸入錯誤';
    const finalReason = await askVoidReasonModal(currentReason);
    if (finalReason === null) return;

    try {
        await API.post("updateTransactionStatus", {
            id: txId,
            mode: "void",
            reason: finalReason,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await fetchAndRenderExportSummary();
        Swal.fire({ icon: 'success', title: '已作廢留檔', timer: 1200, showConfirmButton: false });
    } catch (err) {
        Swal.fire('作廢失敗', err.message, 'error');
    }
};
