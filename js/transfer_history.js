// js/transfer_history.js
document.addEventListener('DOMContentLoaded', () => {
    const today = new Date().toISOString().split('T')[0];
    if (document.getElementById('transHistStartDate')) document.getElementById('transHistStartDate').value = today;
    if (document.getElementById('transHistEndDate')) document.getElementById('transHistEndDate').value = today;
    document.getElementById('transHistSearchBtn')?.addEventListener('click', window.fetchTransHistoryFromDB);
});

window.fetchTransHistoryFromDB = async function() {
    const startDate = document.getElementById('transHistStartDate')?.value || '';
    const endDate = document.getElementById('transHistEndDate')?.value || '';
    const rows = await API.get("getTransactions", { startDate, endDate, category: "調撥" });
    const tbody = document.getElementById('transHistTableBody');
    if (!tbody) return;
    tbody.innerHTML = rows.map(r => `
        <tr class="${r.record_status === '已作廢' ? 'table-secondary text-muted' : ''}">
            <td>${API.escapeHtml(r.created_at)}</td>
            <td>${API.escapeHtml(r.out_dept)} ➔ ${API.escapeHtml(r.in_dept)}</td>
            <td class="fw-bold">${API.escapeHtml(r.inv_code)}</td>
            <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
            <td class="fw-bold">${r.quantity}</td>
            <td>${API.escapeHtml(r.operator_name)}</td>
            <td>${API.escapeHtml(r.record_status)}</td>
            <td>
                ${r.record_status === '正常' && !r.sap_status
                    ? `<button class="btn btn-sm btn-outline-danger" onclick="voidTxItem(${r.id}, 'trans')">🗑️</button>`
                    : (r.sap_status ? `<span class="badge bg-info text-dark">${API.escapeHtml(r.sap_status)}</span>` : '已作廢')}
            </td>
        </tr>
    `).join('') || '<tr><td colspan="8" class="text-muted py-4">查無資料</td></tr>';
};

window.voidTxItem = async function(id, src) {
    const reason = prompt("請輸入作廢理由：");
    if (!reason) return;
    try {
        await API.post("updateTransactionStatus", {
            id, mode: "void", reason,
            operator_id: window.currentUser.empId, operator_name: window.currentUser.name
        });
        if (src === 'trans') window.fetchTransHistoryFromDB();
        else window.fetchCtrlHistoryFromDB();
    } catch (err) {
        alert("❌ 作廢失敗：" + err.message);
    }
};
