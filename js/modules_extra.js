// js/modules_extra.js
let rawExportTransactions = [];
let filteredExportTransactions = [];

window.initExtraModules = function() {
    window.initDrugMasterModule?.();
    window.initCtrlListSetupModule?.();
    window.initUnitSetupModule?.();
    bindExportEvents();
};

window.initExportSummaryView = async function() {
    if (!window.currentUser?.canManageSap) {
        window.switchTab?.('transfer');
        return;
    }
    await fetchAndRenderExportSummary();
};

function bindExportEvents() {
    document.getElementById('expAllHistoryBtn')?.addEventListener('click', () => {
        document.getElementById('expStartDate').value = '';
        document.getElementById('expEndDate').value = '';
        fetchAndRenderExportSummary();
    });

    document.getElementById('expTodayBtn')?.addEventListener('click', () => {
        const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
        document.getElementById('expStartDate').value = today;
        document.getElementById('expEndDate').value = today;
        fetchAndRenderExportSummary();
    });

    document.getElementById('expSearchBtn')?.addEventListener('click', fetchAndRenderExportSummary);
    ['expFlowFilter', 'expIsCtrl', 'expSapStatus'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', applyLocalFiltersAndRender);
    });
    document.getElementById('expDrugKeyword')?.addEventListener('input', applyLocalFiltersAndRender);

    document.getElementById('sapSelectAllBtn')?.addEventListener('click', () => toggleAllSapCheckboxes(true));
    document.getElementById('sapDeselectAllBtn')?.addEventListener('click', () => toggleAllSapCheckboxes(false));

    document.getElementById('sapBatchMarkDoneBtn')?.addEventListener('click', () => submitBatchSapStatus('已輸入SAP'));
    document.getElementById('sapBatchMarkSkipBtn')?.addEventListener('click', () => submitBatchSapStatus('不輸入SAP'));
    document.getElementById('sapBatchClearBtn')?.addEventListener('click', () => submitBatchSapStatus(''));

    document.getElementById('expDownloadCsvBtn')?.addEventListener('click', () => {
        const rows = filteredExportTransactions || [];
        if (!rows.length) {
            Swal.fire('提醒', '目前篩選條件下無資料可匯出', 'info');
            return;
        }
        API.downloadCSV(
            `藥庫SAP登帳調撥紀錄_${new Date().toISOString().slice(0, 10)}.csv`,
            ["時間", "撥出單位", "撥入單位", "管制藥", "工作站", "作業項目", "藥品代碼", "批價代碼", "藥品名稱", "數量", "操作藥師", "紀錄狀態", "SAP狀態", "SAP原因", "SAP標記人員", "SAP標記時間", "備註"],
            rows.map(r => [
                r.created_at, r.out_dept || "", r.in_dept || "",
                r.is_ctrl ? "是" : "否", r.station, r.action_type, r.inv_code,
                r.price_code, r.drug_name, r.quantity, r.operator_name,
                r.record_status, r.sap_status || "待處理", r.sap_reason || "",
                r.sap_updated_by_name || "", r.sap_updated_at || "", r.remark || ""
            ])
        );
    });
}

async function fetchAndRenderExportSummary() {
    const startDate = document.getElementById('expStartDate')?.value || '';
    const endDate = document.getElementById('expEndDate')?.value || '';

    try {
        const rows = await API.get("getTransactions", { startDate, endDate, category: "調撥", isCtrl: "全部" });
        rawExportTransactions = Array.isArray(rows) ? rows : [];
        populateFlowFilterOptions(rawExportTransactions);
        applyLocalFiltersAndRender();
    } catch (err) {
        Swal.fire('查詢失敗', err.message, 'error');
    }
}

function populateFlowFilterOptions(rows) {
    const select = document.getElementById('expFlowFilter');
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

function applyLocalFiltersAndRender() {
    const flowFilter = document.getElementById('expFlowFilter')?.value || '全部';
    const keyword = (document.getElementById('expDrugKeyword')?.value || '').trim().toUpperCase();
    const isCtrl = document.getElementById('expIsCtrl')?.value || '全部';
    const sapStatus = document.getElementById('expSapStatus')?.value || '待處理';

    filteredExportTransactions = rawExportTransactions.filter(r => {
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
    if (totalBadge) totalBadge.innerText = `共 ${filteredExportTransactions.length} 筆`;

    renderSapSummaryView();
    renderSummaryAndDetailTables();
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

function renderSapSummaryView() {
    const container = document.getElementById('sapGroupedContainer');
    const flowBadge = document.getElementById('sapFlowCountBadge');
    if (!container) return;

    const validForSap = filteredExportTransactions.filter(r => r.record_status === '正常');
    if (!validForSap.length) {
        if (flowBadge) flowBadge.innerText = '0 個流向';
        container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">目前篩選條件下無正常調撥紀錄</div>';
        updateSapSelectedCount();
        return;
    }

    const flowMap = new Map();
    validForSap.forEach(r => {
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
        entry.totalQty += Number(r.quantity || 0);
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
                                        <td class="font-monospace">${API.escapeHtml(item.created_at)}</td>
                                        <td class="fw-bold">${item.quantity}</td>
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
        await fetchAndRenderExportSummary();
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
        await fetchAndRenderExportSummary();
        Swal.fire({ icon: 'success', title: '已更新 SAP 狀態', timer: 1000, showConfirmButton: false });
    } catch (err) {
        Swal.fire('更新失敗', err.message, 'error');
    }
};

function renderSummaryAndDetailTables() {
    const detailBody = document.getElementById('expDetailBody');
    const summaryBody = document.getElementById('expSummaryBody');
    const summaryBadge = document.getElementById('expSummaryCountBadge');
    const detailBadge = document.getElementById('expDetailCountBadge');
    if (!detailBody || !summaryBody) return;

    if (detailBadge) {
        detailBadge.innerText = `${filteredExportTransactions.length} 項`;
    }

    detailBody.innerHTML = filteredExportTransactions.map(r => {
        const isVoid = r.record_status === '已作廢';
        const hasSap = Boolean(r.sap_status);
        const canVoid = !isVoid && !hasSap;

        let statusActionHtml = '';
        if (isVoid) {
            statusActionHtml = '<span class="badge bg-secondary">已作廢</span>';
        } else if (hasSap) {
            statusActionHtml = `<span class="badge bg-info text-dark" title="已上 SAP 狀態，不可作廢">正常（SAP已標記）</span>`;
        } else {
            statusActionHtml = `
                <span class="badge bg-success me-1">正常</span>
                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="voidSapSummaryDetailRow(${r.id})">作廢</button>
            `;
        }

        return `
            <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                <td class="font-monospace">${API.escapeHtml(r.created_at)}</td>
                <td>${API.escapeHtml(r.out_dept || '-')} ➔ ${API.escapeHtml(r.in_dept || '-')}</td>
                <td>${r.is_ctrl ? '<span class="badge bg-danger">管制藥</span>' : '<span class="badge bg-secondary">非管制</span>'}</td>
                <td class="fw-bold font-monospace">${API.escapeHtml(r.inv_code)}</td>
                <td class="font-monospace">${API.escapeHtml(r.price_code || '-')}</td>
                <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
                <td class="fw-bold">${r.quantity}</td>
                <td>${API.escapeHtml(r.operator_name)}</td>
                <td>${getSapBadgeHtml(r.sap_status, r.sap_reason)}</td>
                <td>${canVoid ? statusActionHtml : statusActionHtml}</td>
            </tr>
        `;
    }).join('') || '<tr><td colspan="10" class="text-muted py-3">查無資料</td></tr>';

    const sumMap = new Map();
    filteredExportTransactions.filter(r => r.record_status === '正常').forEach(r => {
        const key = `${r.inv_code}__${r.out_dept || ''}__${r.in_dept || ''}`;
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
        s.total_qty += Number(r.quantity || 0);
    });

    const summaryList = Array.from(sumMap.values());
    if (summaryBadge) {
        summaryBadge.innerText = `${summaryList.length} 項`;
    }

    summaryBody.innerHTML = summaryList.map(s => `
        <tr>
            <td class="fw-bold font-monospace">${API.escapeHtml(s.inv_code)}</td>
            <td class="font-monospace">${API.escapeHtml(s.price_code || '-')}</td>
            <td class="text-start">${API.escapeHtml(s.drug_name)}</td>
            <td>${s.tx_count}</td>
            <td class="fw-bold text-primary">${s.total_qty}</td>
        </tr>
    `).join('') || '<tr><td colspan="5" class="text-muted py-3">無統計資料</td></tr>';
}

window.voidSapSummaryDetailRow = async function(txId) {
    const target = filteredExportTransactions.find(x => Number(x.id) === Number(txId));
    if (target?.sap_status) {
        Swal.fire('無法作廢', `此筆紀錄已標記為「${target.sap_status}」，不可作廢`, 'warning');
        return;
    }

    const ask = await Swal.fire({
        icon: 'warning',
        title: '確認作廢此筆調撥紀錄？',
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
