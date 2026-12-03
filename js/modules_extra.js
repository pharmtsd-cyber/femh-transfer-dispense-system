// js/modules_extra.js
window.initExtraModules = function() {
    window.initDrugMasterModule?.();
    window.initCtrlListSetupModule?.();
    window.initUnitSetupModule?.();
    bindExportEvents();
};

// 調劑/調撥紀錄匯出 (CSV) 與 單日 inv_code 統計總量
function bindExportEvents() {
    const today = new Date().toISOString().split('T')[0];
    if (document.getElementById('expStartDate')) document.getElementById('expStartDate').value = today;
    if (document.getElementById('expEndDate')) document.getElementById('expEndDate').value = today;

    document.getElementById('expSearchBtn')?.addEventListener('click', async () => {
        const startDate = document.getElementById('expStartDate').value;
        const endDate = document.getElementById('expEndDate').value;
        const category = document.getElementById('expCategory').value;
        const isCtrl = document.getElementById('expIsCtrl').value;

        const [rows, dailySummary] = await Promise.all([
            API.get("getTransactions", { startDate, endDate, category, isCtrl }),
            API.get("getDailySummary", { date: startDate, category })
        ]);
        window.lastExportRows = rows;

        document.getElementById('expDetailBody').innerHTML = rows.map(r => `
            <tr>
                <td>${API.escapeHtml(r.created_at)}</td>
                <td>${API.escapeHtml(r.record_category)}</td>
                <td>${r.is_ctrl ? '<span class="badge bg-danger">管制藥</span>' : '<span class="badge bg-secondary">非管制</span>'}</td>
                <td class="fw-bold">${API.escapeHtml(r.inv_code)}</td>
                <td>${API.escapeHtml(r.price_code)}</td>
                <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
                <td class="fw-bold">${r.quantity}</td>
                <td>${API.escapeHtml(r.operator_name)}</td>
                <td>${API.escapeHtml(r.record_status)}</td>
            </tr>`).join('') || '<tr><td colspan="9" class="text-muted">查無資料</td></tr>';

        document.getElementById('expSummaryBody').innerHTML = dailySummary.map(s => `
            <tr>
                <td class="fw-bold">${API.escapeHtml(s.inv_code)}</td>
                <td>${API.escapeHtml(s.price_code)}</td>
                <td class="text-start">${API.escapeHtml(s.drug_name)}</td>
                <td>${API.escapeHtml(s.record_category)}</td>
                <td>${s.tx_count}</td>
                <td class="fw-bold text-primary">${s.total_qty}</td>
            </tr>`).join('') || '<tr><td colspan="6" class="text-muted">當日無統計資料</td></tr>';
    });

    document.getElementById('expDownloadCsvBtn')?.addEventListener('click', () => {
        const rows = window.lastExportRows || [];
        if (!rows.length) { alert("請先查詢資料"); return; }
        API.downloadCSV(
            `藥品調劑調撥紀錄_${new Date().toISOString().slice(0, 10)}.csv`,
            ["時間", "類別", "管制藥", "單位", "作業項目", "藥品代碼", "批價代碼", "藥品名稱", "數量", "操作藥師", "狀態", "備註"],
            rows.map(r => [r.created_at, r.record_category, r.is_ctrl ? "是" : "否", r.station, r.action_type, r.inv_code, r.price_code, r.drug_name, r.quantity, r.operator_name, r.record_status, r.remark])
        );
    });
}
