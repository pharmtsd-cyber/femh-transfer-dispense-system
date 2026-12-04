// js/export_summary.js
let rawExportTransactions = [];
let filteredExportTransactions = [];

window.initExportSummaryModule = function() {
    bindExportSummaryEvents();
};

window.initExportSummaryView = async function() {
    await fetchAndRenderExportSummary();
};

function getExportSapBadgeHtml(status, reason) {
    if (status === '已輸入SAP') {
        return `<span class="badge bg-success">已輸入SAP</span>${reason ? `<div class="small text-muted">${API.escapeHtml(reason)}</div>` : ''}`;
    }
    if (status === '不輸入SAP') {
        return `<span class="badge bg-warning text-dark">不輸入SAP</span>${reason ? `<div class="small text-muted">${API.escapeHtml(reason)}</div>` : ''}`;
    }
    return `<span class="badge bg-secondary">待處理</span>`;
}

function populateExportFlowOptions(rows) {
    const select = document.getElementById('expFlowFilter');
    if (!select) return;
    const prev = select.value || '全部';
    const flows = Array.from(new Set(
        rows.filter(r => r.record_category === '調撥' && (r.out_dept || r.in_dept))
            .map(r => `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`)
    )).sort();

    select.innerHTML = '<option value="全部">全部流向</option>' +
        flows.map(f => `<option value="${API.escapeHtml(f)}">${API.escapeHtml(f)}</option>`).join('');
    if (Array.from(select.options).some(o => o.value === prev)) {
        select.value = prev;
    }
}

function bindExportSummaryEvents() {
    const allBtn = document.getElementById('expAllHistoryBtn');
    if (allBtn && allBtn.dataset.bound !== '1') {
        allBtn.dataset.bound = '1';
        allBtn.addEventListener('click', () => {
            document.getElementById('expStartDate').value = '';
            document.getElementById('expEndDate').value = '';
            fetchAndRenderExportSummary();
        });
    }

    const todayBtn = document.getElementById('expTodayBtn');
    if (todayBtn && todayBtn.dataset.bound !== '1') {
        todayBtn.dataset.bound = '1';
        todayBtn.addEventListener('click', () => {
            const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
            document.getElementById('expStartDate').value = today;
            document.getElementById('expEndDate').value = today;
            fetchAndRenderExportSummary();
        });
    }

    const searchBtn = document.getElementById('expSearchBtn');
    if (searchBtn && searchBtn.dataset.bound !== '1') {
        searchBtn.dataset.bound = '1';
        searchBtn.addEventListener('click', fetchAndRenderExportSummary);
    }

    ['expCategory', 'expFlowFilter', 'expIsCtrl', 'expSapStatus'].forEach(id => {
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
        csvBtn.addEventListener('click', () => {
            const rows = filteredExportTransactions || [];
            if (!rows.length) {
                Swal.fire('提醒', '目前篩選條件下無資料可匯出', 'info');
                return;
            }
            API.downloadCSV(
                `藥品調劑調撥紀錄_${new Date().toISOString().slice(0, 10)}.csv`,
                ["時間", "類別", "撥出單位", "撥入單位", "管制藥", "工作站", "作業項目", "藥品代碼", "批價代碼", "藥品名稱", "數量", "操作藥師", "紀錄狀態", "SAP狀態", "SAP原因", "備註"],
                rows.map(r => [
                    r.created_at, r.record_category, r.out_dept || "", r.in_dept || "",
                    r.is_ctrl ? "是" : "否", r.station, r.action_type, r.inv_code,
                    r.price_code, r.drug_name, r.quantity, r.operator_name,
                    r.record_status, r.sap_status || "待處理", r.sap_reason || "", r.remark || ""
                ])
            );
        });
    }
}

async function fetchAndRenderExportSummary() {
    const startDate = document.getElementById('expStartDate')?.value || '';
    const endDate = document.getElementById('expEndDate')?.value || '';

    try {
        const rows = await API.get("getTransactions", { startDate, endDate, category: "全部", isCtrl: "全部" });
        rawExportTransactions = Array.isArray(rows) ? rows : [];
        populateExportFlowOptions(rawExportTransactions);
        applyExportFiltersAndRender();
    } catch (err) {
        Swal.fire('查詢失敗', err.message, 'error');
    }
}

function applyExportFiltersAndRender() {
    const category = document.getElementById('expCategory')?.value || '全部';
    const flowFilter = document.getElementById('expFlowFilter')?.value || '全部';
    const keyword = (document.getElementById('expDrugKeyword')?.value || '').trim().toUpperCase();
    const isCtrl = document.getElementById('expIsCtrl')?.value || '全部';
    const sapStatus = document.getElementById('expSapStatus')?.value || '全部';

    filteredExportTransactions = rawExportTransactions.filter(r => {
        if (category !== '全部' && r.record_category !== category) return false;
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

    const summaryList = Array.from(sumMap.values());
    if (summaryBadge) summaryBadge.innerText = `${summaryList.length} 項`;

    summaryBody.innerHTML = summaryList.map(s => `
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
