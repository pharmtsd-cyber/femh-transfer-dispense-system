// js/ctrl_history.js
document.addEventListener('DOMContentLoaded', () => {
    const today = new Date().toISOString().split('T')[0];
    if (document.getElementById('ctrlHistStartDate')) document.getElementById('ctrlHistStartDate').value = today;
    if (document.getElementById('ctrlHistEndDate')) document.getElementById('ctrlHistEndDate').value = today;
    document.getElementById('ctrlHistSearchBtn')?.addEventListener('click', window.fetchCtrlHistoryFromDB);
});

window.fetchCtrlHistoryFromDB = async function() {
    const startDate = document.getElementById('ctrlHistStartDate')?.value || '';
    const endDate = document.getElementById('ctrlHistEndDate')?.value || '';
    const rows = await API.get("getTransactions", { startDate, endDate, category: "調劑", isCtrl: "1" });
    const tbody = document.getElementById('ctrlHistTableBody');
    if (!tbody) return;
    tbody.innerHTML = rows.map(r => `
        <tr class="${r.record_status === '已作廢' ? 'table-secondary text-muted' : ''}">
            <td>${API.escapeHtml(r.created_at)}</td>
            <td><span class="badge bg-danger">${API.escapeHtml(r.action_type)}</span></td>
            <td>${API.escapeHtml(r.prescribe_date || '-')}</td>
            <td class="fw-bold">${API.escapeHtml(r.inv_code)}</td>
            <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
            <td class="fw-bold">${r.quantity}</td>
            <td>${API.escapeHtml(r.operator_name)}</td>
            <td>${API.escapeHtml(r.record_status)}</td>
            <td>
                ${r.record_status === '正常' ? `<button class="btn btn-sm btn-outline-danger" onclick="voidTxItem(${r.id}, 'ctrl')">🗑️</button>` : '已作廢'}
            </td>
        </tr>
    `).join('') || '<tr><td colspan="9" class="text-muted py-4">查無資料</td></tr>';
};
