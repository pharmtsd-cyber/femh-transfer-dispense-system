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

function setExportDatesToToday() {
    const today = getTaipeiTodayStr();
    const startEl = document.getElementById('expStartDate');
    const endEl = document.getElementById('expEndDate');
    if (startEl) startEl.value = today;
    if (endEl) endEl.value = today;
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
            .filter(r => r.record_category === '調撥' && (r.out_dept || r.in_dept))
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

function downloadSummaryAndDetailCsv() {
    const detailRows = filteredExportTransactions || [];
    const summaryRows = currentExportSummaryList || [];

    if (!detailRows.length && !summaryRows.length) {
        Swal.fire('提醒', '目前篩選條件下無資料可匯出', 'info');
        return;
    }

    const escapeCell = (val) => {
        const s = val === null || val === undefined ? "" : String(val);
        return `"${s.replace(/"/g, '""')}"`;
    };

    const lines = [];

    // 區塊一：依藥品代碼 (inv_code) 統計總量
    lines.push(["【依藥品代碼 (inv_code) 統計總量】"].map(escapeCell).join(","));
    lines.push(["藥品代碼", "批價代碼", "藥品名稱", "類別", "筆數", "總數量"].map(escapeCell).join(","));
    summaryRows.forEach(s => {
        lines.push([
            s.inv_code,
            s.price_code || "",
            s.drug_name || "",
            s.record_category || "",
            s.tx_count,
            s.total_qty
        ].map(escapeCell).join(","));
    });

    // 間隔空列
    lines.push("");

    // 區塊二：明細清單
    lines.push(["【明細清單】"].map(escapeCell).join(","));
    lines.push([
        "時間", "類別", "撥出單位", "撥入單位", "流向", "管制藥",
        "工作站", "作業項目", "藥品代碼", "批價代碼", "藥品名稱",
        "數量", "操作藥師", "紀錄狀態", "SAP狀態", "SAP原因", "備註"
    ].map(escapeCell).join(","));

    detailRows.forEach(r => {
        const flow = r.record_category === '調撥' ? `${r.out_dept || '-'} -> ${r.in_dept || '-'}` : "";
        lines.push([
            r.created_at,
            r.record_category,
            r.out_dept || "",
            r.in_dept || "",
            flow,
            r.is_ctrl ? "是" : "否",
            r.station || "",
            r.action_type || "",
            r.inv_code || "",
            r.price_code || "",
            r.drug_name || "",
            r.quantity,
            r.operator_name || "",
            r.record_status || "",
            r.sap_status || "待處理",
            r.sap_reason || "",
            r.remark || ""
        ].map(escapeCell).join(","));
    });

    const bom = "\uFEFF";
    const blob = new Blob([bom + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `藥品統計總量與明細_${getTaipeiTodayStr()}.csv`;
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

    const allBtn = document.getElementById('expAllHistoryBtn');
    if (allBtn && allBtn.dataset.bound !== '1') {
        allBtn.dataset.bound = '1';
        allBtn.addEventListener('click', () => {
            document.getElementById('expStartDate').value = '';
            document.getElementById('expEndDate').value = '';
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

    ['expCategory', 'expIsCtrl', 'expSapStatus'].forEach(id => {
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

    const csvBtn = document.getElementById('expDownloadCsvBtn');
    if (csvBtn && csvBtn.dataset.bound !== '1') {
        csvBtn.dataset.bound = '1';
        csvBtn.addEventListener('click', downloadSummaryAndDetailCsv);
    }
}

async function fetchAndRenderExportSummary() {
    const startDate = document.getElementById('expStartDate')?.value || '';
    const endDate = document.getElementById('expEndDate')?.value || '';

    try {
        const rows = await API.get("getTransactions", { startDate, endDate, category: "全部", isCtrl: "全部" });
        rawExportTransactions = Array.isArray(rows) ? rows : [];
        renderExportFlowCheckboxes(rawExportTransactions);
        applyExportFiltersAndRender();
    } catch (err) {
        Swal.fire('查詢失敗', err.message, 'error');
    }
}

function applyExportFiltersAndRender() {
    const category = document.getElementById('expCategory')?.value || '全部';
    const keyword = (document.getElementById('expDrugKeyword')?.value || '').trim().toUpperCase();
    const isCtrl = document.getElementById('expIsCtrl')?.value || '全部';
    const sapStatus = document.getElementById('expSapStatus')?.value || '全部';
    const checkedFlows = getCheckedFlowSet();

    filteredExportTransactions = rawExportTransactions.filter(r => {
        if (category !== '全部' && r.record_category !== category) return false;
        if (isCtrl !== '全部' && String(r.is_ctrl ? 1 : 0) !== isCtrl) return false;

        if (r.record_category === '調撥' && checkedFlows) {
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

    renderExportSummaryAndDetailTables();
}

function renderExportSummaryAndDetailTables() {
    const detailBody = document.getElementById('expDetailBody');
    const summaryBody = document.getElementById('expSummaryBody');
    const summaryBadge = document.getElementById('expSummaryCountBadge');
    const detailBadge = document.getElementById('expDetailCountBadge');
    if (!detailBody || !summaryBody) return;

    if (detailBadge) detailBadge.innerText = `${filteredExportTransactions.length} 項`;

    detailBody.innerHTML = filteredExportTransactions.map(r => {
        const isVoid = r.record_status === '已作廢';
        const hasSap = Boolean(r.sap_status);

        let statusActionHtml = '';
        if (isVoid) {
            statusActionHtml = '<span class="badge bg-secondary">已作廢</span>';
        } else if (hasSap) {
            statusActionHtml = '<span class="badge bg-info text-dark" title="已上 SAP 狀態，不可作廢">正常（SAP已標記）</span>';
        } else {
            statusActionHtml = `
                <span class="badge bg-success me-1">正常</span>
                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="voidExportDetailRow(${r.id})">作廢</button>
            `;
        }

        return `
            <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                <td class="font-monospace">${API.escapeHtml(r.created_at)}</td>
                <td>${API.escapeHtml(r.record_category)}</td>
                <td>${r.record_category === '調撥' ? `${API.escapeHtml(r.out_dept || '-')} ➔ ${API.escapeHtml(r.in_dept || '-')}` : '-'}</td>
                <td>${r.is_ctrl ? '<span class="badge bg-danger">管制藥</span>' : '<span class="badge bg-secondary">非管制</span>'}</td>
                <td class="fw-bold font-monospace">${API.escapeHtml(r.inv_code)}</td>
                <td class="font-monospace">${API.escapeHtml(r.price_code || '-')}</td>
                <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
                <td class="fw-bold">${r.quantity}</td>
                <td>${API.escapeHtml(r.operator_name)}</td>
                <td>${r.record_category === '調撥' ? getExportSapBadgeHtml(r.sap_status, r.sap_reason) : '-'}</td>
                <td>${statusActionHtml}</td>
            </tr>
        `;
    }).join('') || '<tr><td colspan="11" class="text-muted py-3">查無資料</td></tr>';

    const sumMap = new Map();
    filteredExportTransactions.filter(r => r.record_status === '正常').forEach(r => {
        const key = `${r.inv_code}__${r.record_category}`;
        if (!sumMap.has(key)) {
            sumMap.set(key, {
                inv_code: r.inv_code,
                price_code: r.price_code,
                drug_name: r.drug_name,
                record_category: r.record_category,
                tx_count: 0,
                total_qty: 0
            });
        }
        const s = sumMap.get(key);
        s.tx_count += 1;
        s.total_qty += Number(r.quantity || 0);
    });

    currentExportSummaryList = Array.from(sumMap.values());
    if (summaryBadge) summaryBadge.innerText = `${currentExportSummaryList.length} 項`;

    summaryBody.innerHTML = currentExportSummaryList.map(s => `
        <tr>
            <td class="fw-bold font-monospace">${API.escapeHtml(s.inv_code)}</td>
            <td class="font-monospace">${API.escapeHtml(s.price_code || '-')}</td>
            <td class="text-start">${API.escapeHtml(s.drug_name)}</td>
            <td>${API.escapeHtml(s.record_category)}</td>
            <td>${s.tx_count}</td>
            <td class="fw-bold text-primary">${s.total_qty}</td>
        </tr>
    `).join('') || '<tr><td colspan="6" class="text-muted py-3">無統計資料</td></tr>';
}

window.voidExportDetailRow = async function(txId) {
    const target = filteredExportTransactions.find(x => Number(x.id) === Number(txId));
    if (target?.sap_status) {
        Swal.fire('無法作廢', `此筆紀錄已標記為「${target.sap_status}」，不可作廢`, 'warning');
        return;
    }

    const ask = await Swal.fire({
        icon: 'warning',
        title: '確認作廢此筆紀錄？',
        input: 'text',
        inputLabel: '作廢原因（非必填，預設為「輸入錯誤」，作廢後僅留檔不刪除）',
        inputValue: '輸入錯誤',
        inputPlaceholder: '輸入錯誤',
        showCancelButton: true,
        confirmButtonText: '確認作廢',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545'
    });
    if (!ask.isConfirmed) return;

    const reason = (ask.value ?? '').trim() || '輸入錯誤';
    try {
        await API.post("updateTransactionStatus", {
            id: txId,
            mode: "void",
            reason,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await fetchAndRenderExportSummary();
        Swal.fire({ icon: 'success', title: '已作廢留檔', timer: 1200, showConfirmButton: false });
    } catch (err) {
        Swal.fire('作廢失敗', err.message, 'error');
    }
};
