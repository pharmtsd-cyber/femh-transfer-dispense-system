// js/sap_summary.js
let rawSapTransactions = [];
let filteredSapTransactions = [];

window.initSapSummaryModule = function() {
    bindSapSummaryEvents();
};

window.initSapSummaryView = async function() {
    if (!window.currentUser?.canManageSap) {
        window.switchTab?.('transfer');
        return;
    }
    await fetchAndRenderSapSummary();
};

function formatTaipeiDateTime(raw) {
    if (!raw) return '-';
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}T/.test(str) || str.endsWith('Z')) {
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

function getSapBadgeHtml(status, reason) {
    if (status === '已輸入SAP') {
        return `<span class="badge bg-success">已輸入SAP</span>${reason ? `<div class="small text-muted">${API.escapeHtml(reason)}</div>` : ''}`;
    }
    if (status === '不輸入SAP') {
        return `<span class="badge bg-warning text-dark">不輸入SAP</span>${reason ? `<div class="small text-muted">${API.escapeHtml(reason)}</div>` : ''}`;
    }
    return `<span class="badge bg-secondary">待處理</span>`;
}

function populateSapFlowOptions(rows) {
    const select = document.getElementById('sapFlowFilter');
    if (!select) return;
    const prev = select.value || '全部';
    const flows = Array.from(new Set(
        rows.map(r => `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`)
    )).sort();

    select.innerHTML = '<option value="全部">全部流向</option>' +
        flows.map(f => `<option value="${API.escapeHtml(f)}">${API.escapeHtml(f)}</option>`).join('');
    if (Array.from(select.options).some(o => o.value === prev)) {
        select.value = prev;
    }
}

function printSapSummaryCsv() {
    const detailRows = filteredSapTransactions || [];
    if (!detailRows.length) {
        Swal.fire('提醒', '目前篩選條件下無資料可列印 CSV', 'info');
        return;
    }

    const escapeCell = (val) => {
        const s = val === null || val === undefined ? "" : String(val);
        return `"${s.replace(/"/g, '""')}"`;
    };

    const sumMap = new Map();
    detailRows.forEach(r => {
        const key = r.inv_code || 'UNKNOWN';
        if (!sumMap.has(key)) {
            sumMap.set(key, {
                inv_code: r.inv_code,
                price_code: r.price_code || '',
                drug_name: r.drug_name || '',
                tx_count: 0,
                total_qty: 0
            });
        }
        const s = sumMap.get(key);
        s.tx_count += 1;
        s.total_qty += Math.abs(Number(r.quantity || 0));
    });

    const summaryList = Array.from(sumMap.values()).sort((a, b) =>
        String(a.inv_code).localeCompare(String(b.inv_code))
    );

    const lines = [];
    lines.push(["【依藥品代碼 (inv_code) 統計總量】"].map(escapeCell).join(","));
    lines.push(["藥品代碼", "批價代碼", "藥品名稱", "筆數", "總數量(正整數)"].map(escapeCell).join(","));
    summaryList.forEach(s => {
        lines.push([
            s.inv_code,
            s.price_code,
            s.drug_name,
            s.tx_count,
            s.total_qty
        ].map(escapeCell).join(","));
    });

    lines.push("");

    lines.push(["【明細清單】"].map(escapeCell).join(","));
    lines.push([
        "藥品代碼", "批價代碼", "藥品名稱", "流向", "撥出單位", "撥入單位",
        "時間", "數量(正整數)", "管制藥", "操作藥師",
        "SAP狀態", "SAP原因", "SAP標記人員", "SAP標記時間", "備註"
    ].map(escapeCell).join(","));

    const sortedDetails = [...detailRows].sort((a, b) => {
        const drugCmp = String(a.inv_code || '').localeCompare(String(b.inv_code || ''));
        if (drugCmp !== 0) return drugCmp;
        const flowA = `${a.out_dept || ''} -> ${a.in_dept || ''}`;
        const flowB = `${b.out_dept || ''} -> ${b.in_dept || ''}`;
        const flowCmp = flowA.localeCompare(flowB);
        if (flowCmp !== 0) return flowCmp;
        return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

    sortedDetails.forEach(item => {
        const flowStr = `${item.out_dept || '-'} -> ${item.in_dept || '-'}`;
        const positiveQty = Math.abs(Number(item.quantity || 0));
        lines.push([
            item.inv_code || "",
            item.price_code || "",
            item.drug_name || "",
            flowStr,
            item.out_dept || "",
            item.in_dept || "",
            formatTaipeiDateTime(item.created_at),
            positiveQty,
            item.is_ctrl ? "是" : "否",
            item.operator_name || "",
            item.sap_status || "待處理",
            item.sap_reason || "",
            item.sap_updated_by_name || "",
            formatTaipeiDateTime(item.sap_updated_at),
            item.remark || ""
        ].map(escapeCell).join(","));
    });

    const todayStr = new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    const bom = "\uFEFF";
    const blob = new Blob([bom + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `藥庫SAP登帳匯總_${todayStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

function bindSapSummaryEvents() {
    const allBtn = document.getElementById('sapAllHistoryBtn');
    if (allBtn && allBtn.dataset.bound !== '1') {
        allBtn.dataset.bound = '1';
        allBtn.addEventListener('click', () => {
            document.getElementById('sapStartDate').value = '';
            document.getElementById('sapEndDate').value = '';
            fetchAndRenderSapSummary();
        });
    }

    const todayBtn = document.getElementById('sapTodayBtn');
    if (todayBtn && todayBtn.dataset.bound !== '1') {
        todayBtn.dataset.bound = '1';
        todayBtn.addEventListener('click', () => {
            const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
            document.getElementById('sapStartDate').value = today;
            document.getElementById('sapEndDate').value = today;
            fetchAndRenderSapSummary();
        });
    }

    const searchBtn = document.getElementById('sapSearchBtn');
    if (searchBtn && searchBtn.dataset.bound !== '1') {
        searchBtn.dataset.bound = '1';
        searchBtn.addEventListener('click', fetchAndRenderSapSummary);
    }

    const csvBtn = document.getElementById('sapDownloadCsvBtn');
    if (csvBtn && csvBtn.dataset.bound !== '1') {
        csvBtn.dataset.bound = '1';
        csvBtn.addEventListener('click', printSapSummaryCsv);
    }

    ['sapFlowFilter', 'sapIsCtrl', 'sapStatusFilter'].forEach(id => {
        const el = document.getElementById(id);
        if (el && el.dataset.bound !== '1') {
            el.dataset.bound = '1';
            el.addEventListener('change', applySapFiltersAndRender);
        }
    });

    const kwEl = document.getElementById('sapDrugKeyword');
    if (kwEl && kwEl.dataset.bound !== '1') {
        kwEl.dataset.bound = '1';
        kwEl.addEventListener('input', applySapFiltersAndRender);
    }

    const selAllBtn = document.getElementById('sapSelectAllBtn');
    if (selAllBtn && selAllBtn.dataset.bound !== '1') {
        selAllBtn.dataset.bound = '1';
        selAllBtn.addEventListener('click', () => toggleAllSapCheckboxes(true));
    }

    const deselAllBtn = document.getElementById('sapDeselectAllBtn');
    if (deselAllBtn && deselAllBtn.dataset.bound !== '1') {
        deselAllBtn.dataset.bound = '1';
        deselAllBtn.addEventListener('click', () => toggleAllSapCheckboxes(false));
    }

    const doneBtn = document.getElementById('sapBatchMarkDoneBtn');
    if (doneBtn && doneBtn.dataset.bound !== '1') {
        doneBtn.dataset.bound = '1';
        doneBtn.addEventListener('click', () => submitBatchSapStatus('已輸入SAP'));
    }

    const skipBtn = document.getElementById('sapBatchMarkSkipBtn');
    if (skipBtn && skipBtn.dataset.bound !== '1') {
        skipBtn.dataset.bound = '1';
        skipBtn.addEventListener('click', () => submitBatchSapStatus('不輸入SAP'));
    }

    const clearBtn = document.getElementById('sapBatchClearBtn');
    if (clearBtn && clearBtn.dataset.bound !== '1') {
        clearBtn.dataset.bound = '1';
        clearBtn.addEventListener('click', () => submitBatchSapStatus(''));
    }
}

async function fetchAndRenderSapSummary() {
    const startDate = document.getElementById('sapStartDate')?.value || '';
    const endDate = document.getElementById('sapEndDate')?.value || '';

    try {
        const rows = await API.get("getTransactions", { startDate, endDate, category: "調撥", isCtrl: "全部" });
        rawSapTransactions = Array.isArray(rows) ? rows : [];
        populateSapFlowOptions(rawSapTransactions);
        applySapFiltersAndRender();
    } catch (err) {
        Swal.fire('查詢失敗', err.message, 'error');
    }
}

function applySapFiltersAndRender() {
    const flowFilter = document.getElementById('sapFlowFilter')?.value || '全部';
    const keyword = (document.getElementById('sapDrugKeyword')?.value || '').trim().toUpperCase();
    const isCtrl = document.getElementById('sapIsCtrl')?.value || '全部';
    const sapStatus = document.getElementById('sapStatusFilter')?.value || '待處理';

    filteredSapTransactions = rawSapTransactions.filter(r => {
        if (r.record_status !== '正常') return false;
        if (isCtrl !== '全部' && String(r.is_ctrl ? 1 : 0) !== isCtrl) return false;

        const rowFlow = `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
        if (flowFilter !== '全部' && rowFlow !== flowFilter) return false;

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

    const totalBadge = document.getElementById('sapPageTotalBadge');
    if (totalBadge) totalBadge.innerText = `共 ${filteredSapTransactions.length} 筆`;

    renderSapSummaryView();
}

function renderSapSummaryView() {
    const container = document.getElementById('sapGroupedContainer');
    const flowBadge = document.getElementById('sapFlowCountBadge');
    if (!container) return;

    if (!filteredSapTransactions.length) {
        if (flowBadge) flowBadge.innerText = '0 個流向';
        container.innerHTML = '<div class="text-center text-muted py-5 border rounded bg-light">目前篩選條件下無調撥紀錄</div>';
        updateSapSelectedCount();
        return;
    }

    const flowMap = new Map();
    filteredSapTransactions.forEach(r => {
        const flowKey = `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
        if (!flowMap.has(flowKey)) flowMap.set(flowKey, new Map());
        const drugMap = flowMap.get(flowKey);
        const invKey = r.inv_code || 'UNKNOWN';
        if (!drugMap.has(invKey)) {
            drugMap.set(invKey, {
                inv_code: r.inv_code,
                price_code: r.price_code,
                drug_name: r.drug_name,
                totalQty: 0,
                items: []
            });
        }
        const entry = drugMap.get(invKey);
        entry.totalQty += Math.abs(Number(r.quantity || 0));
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
            const collapseId = `sapDetail_${groupIdx}_${drugIdx}`;
            const txIds = group.items.map(i => i.id).join(',');
            const pendingCount = group.items.filter(i => !i.sap_status).length;
            const doneCount = group.items.filter(i => i.sap_status === '已輸入SAP').length;
            const skipCount = group.items.filter(i => i.sap_status === '不輸入SAP').length;

            rowsHtml += `
                <tr class="table-white">
                    <td>
                        <input type="checkbox" class="form-check-input sap-group-checkbox" data-target-collapse="${collapseId}" data-tx-ids="${txIds}" onchange="onSapGroupCheckboxChange(this)">
                    </td>
                    <td class="fw-bold font-monospace">${API.escapeHtml(group.inv_code)}</td>
                    <td class="font-monospace">${API.escapeHtml(group.price_code || '-')}</td>
                    <td class="text-start fw-bold">${API.escapeHtml(group.drug_name)}</td>
                    <td class="fw-bold text-primary fs-6">${group.totalQty}</td>
                    <td>${group.items.length} 筆</td>
                    <td class="small">
                        ${pendingCount ? `<span class="badge bg-secondary me-1">待處理 ${pendingCount}</span>` : ''}
                        ${doneCount ? `<span class="badge bg-success me-1">已輸入 ${doneCount}</span>` : ''}
                        ${skipCount ? `<span class="badge bg-warning text-dark">不輸入 ${skipCount}</span>` : ''}
                    </td>
                    <td>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="toggleSapDetailRow('${collapseId}')">🔍 明細</button>
                    </td>
                </tr>
                <tr id="${collapseId}" class="hidden bg-light">
                    <td colspan="8" class="p-2">
                        <table class="table table-sm table-bordered mb-0 text-center align-middle bg-white">
                            <thead class="table-secondary small">
                                <tr>
                                    <th style="width:4%;">選取</th>
                                    <th>時間</th>
                                    <th>數量</th>
                                    <th>操作藥師</th>
                                    <th>備註</th>
                                    <th>SAP 狀態 / 原因</th>
                                    <th>單筆操作</th>
                                </tr>
                            </thead>
                            <tbody class="small">
                                ${group.items.map(item => `
                                    <tr>
                                        <td><input type="checkbox" class="form-check-input sap-tx-checkbox" value="${item.id}" data-group-id="${collapseId}" onchange="updateSapSelectedCount()"></td>
                                        <td class="font-monospace">${API.escapeHtml(formatTaipeiDateTime(item.created_at))}</td>
                                        <td class="fw-bold">${Math.abs(Number(item.quantity || 0))}</td>
                                        <td>${API.escapeHtml(item.operator_name)}</td>
                                        <td class="text-start">${API.escapeHtml(item.remark || '-')}</td>
                                        <td>${getSapBadgeHtml(item.sap_status, item.sap_reason)}</td>
                                        <td><button type="button" class="btn btn-sm btn-outline-dark py-0 px-2" onclick="openSingleSapEditModal(${item.id}, '${API.escapeHtml(item.sap_status || '')}', '${API.escapeHtml(item.sap_reason || '')}')">✏️ 註記/修改</button></td>
                                    </tr>
                                `).join('')}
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
                    <div class="d-flex gap-2 align-items-center">
                        <button type="button" class="btn btn-sm btn-outline-primary py-0" onclick="toggleFlowGroupCheckboxes('flowCard_${groupIdx}', true)">全選此流向</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary py-0" onclick="toggleFlowGroupCheckboxes('flowCard_${groupIdx}', false)">全取</button>
                    </div>
                </div>
                <div class="table-responsive" id="flowCard_${groupIdx}">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        <thead class="table-light">
                            <tr>
                                <th style="width:5%;">選取</th>
                                <th style="width:11%;">藥品代碼</th>
                                <th style="width:10%;">批價代碼</th>
                                <th>藥品名稱</th>
                                <th style="width:9%;">累計數量</th>
                                <th style="width:8%;">筆數</th>
                                <th style="width:18%;">SAP 進度</th>
                                <th style="width:9%;">明細</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
    updateSapSelectedCount();
}

window.toggleSapDetailRow = function(collapseId) {
    document.getElementById(collapseId)?.classList.toggle('hidden');
};

window.onSapGroupCheckboxChange = function(groupCb) {
    const collapseId = groupCb.getAttribute('data-target-collapse');
    document.querySelectorAll(`.sap-tx-checkbox[data-group-id="${collapseId}"]`).forEach(cb => {
        cb.checked = groupCb.checked;
    });
    updateSapSelectedCount();
};

window.toggleFlowGroupCheckboxes = function(flowCardId, checked) {
    const card = document.getElementById(flowCardId);
    if (!card) return;
    card.querySelectorAll('.sap-group-checkbox, .sap-tx-checkbox').forEach(cb => {
        cb.checked = checked;
    });
    updateSapSelectedCount();
};

function toggleAllSapCheckboxes(checked) {
    document.querySelectorAll('#sapGroupedContainer .sap-group-checkbox, #sapGroupedContainer .sap-tx-checkbox').forEach(cb => {
        cb.checked = checked;
    });
    updateSapSelectedCount();
}

window.updateSapSelectedCount = function() {
    const count = document.querySelectorAll('#sapGroupedContainer .sap-tx-checkbox:checked').length;
    const label = document.getElementById('sapSelectedCountLabel');
    if (label) label.innerText = `已選 ${count} 筆明細`;
};

async function submitBatchSapStatus(sapStatus) {
    if (!window.currentUser?.canManageSap) {
        Swal.fire('權限不足', '僅藥品管理組或系統管理員可執行 SAP 狀態標記', 'error');
        return;
    }
    const ids = Array.from(document.querySelectorAll('#sapGroupedContainer .sap-tx-checkbox:checked')).map(cb => parseInt(cb.value, 10));
    if (!ids.length) {
        Swal.fire('提醒', '請先勾選至少一筆調撥明細', 'warning');
        return;
    }
    const reason = (document.getElementById('sapBatchReasonInput')?.value || '').trim();

    try {
        await API.post("updateTransactionSapStatus", {
            ids,
            sap_status: sapStatus,
            sap_reason: reason,
            operator_id: window.currentUser.empId,
            operator_name: window.currentUser.name
        });
        document.getElementById('sapBatchReasonInput').value = '';
        await fetchAndRenderSapSummary();
        Swal.fire({ icon: 'success', title: `已更新 ${ids.length} 筆 SAP 狀態`, timer: 1200, showConfirmButton: false });
    } catch (err) {
        Swal.fire('更新失敗', err.message, 'error');
    }
}

window.openSingleSapEditModal = async function(txId, currentStatus, currentReason) {
    if (!window.currentUser?.canManageSap) return;
    const res = await Swal.fire({
        title: '✏️ 修改單筆 SAP 狀態',
        html: `
            <div class="text-start">
                <label class="form-label small fw-bold">SAP 狀態</label>
                <select id="swalSapStatus" class="form-select form-select-sm mb-3">
                    <option value="已輸入SAP" ${currentStatus === '已輸入SAP' ? 'selected' : ''}>已輸入SAP</option>
                    <option value="不輸入SAP" ${currentStatus === '不輸入SAP' ? 'selected' : ''}>不輸入SAP</option>
                    <option value="" ${!currentStatus ? 'selected' : ''}>待處理（清除標記）</option>
                </select>
                <label class="form-label small fw-bold">原因／備註（非必填）</label>
                <input type="text" id="swalSapReason" class="form-control form-control-sm" value="${API.escapeHtml(currentReason)}" placeholder="可留空">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '儲存',
        cancelButtonText: '取消',
        preConfirm: () => ({
            sap_status: document.getElementById('swalSapStatus').value,
            sap_reason: document.getElementById('swalSapReason').value.trim()
        })
    });
    if (!res.isConfirmed || !res.value) return;

    try {
        await API.post("updateTransactionSapStatus", {
            ids: [txId],
            sap_status: res.value.sap_status,
            sap_reason: res.value.sap_reason,
            operator_id: window.currentUser.empId,
            operator_name: window.currentUser.name
        });
        await fetchAndRenderSapSummary();
        Swal.fire({ icon: 'success', title: '已更新 SAP 狀態', timer: 1000, showConfirmButton: false });
    } catch (err) {
        Swal.fire('更新失敗', err.message, 'error');
    }
};
