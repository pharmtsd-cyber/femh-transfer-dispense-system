// js/transfer_history.js
(function () {
    function getTaipeiTodayStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function toTaipeiTimeStr(raw) {
        if (!raw) return '';
        const s = String(raw).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
            const d = new Date(s);
            if (!isNaN(d.getTime())) {
                return new Date(d.getTime() + 8 * 3600 * 1000)
                    .toISOString()
                    .replace('T', ' ')
                    .substring(0, 19);
            }
        }
        return s.replace('T', ' ').substring(0, 19);
    }

    document.addEventListener('DOMContentLoaded', () => {
        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('transHistStartDate');
        const eEl = document.getElementById('transHistEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;
        document.getElementById('transHistSearchBtn')?.addEventListener('click', window.fetchTransHistoryFromDB);
    });

    window.fetchTransHistoryFromDB = async function () {
        const today = getTaipeiTodayStr();
        const startDate = document.getElementById('transHistStartDate')?.value || today;
        const endDate = document.getElementById('transHistEndDate')?.value || today;
        const tbody = document.getElementById('transHistTableBody');
        if (!tbody) return;

        try {
            const rows = await API.get('getTransactions', { startDate, endDate, category: '調撥' });
            const list = Array.isArray(rows) ? rows : [];
            tbody.innerHTML = list.map(r => {
                const isVoid = r.record_status === '已作廢';
                const sapSt = String(r.sap_status || '').trim();
                const lockedBySap = sapSt === '已輸入SAP' || sapSt === '已覆核';
                const actionHtml = isVoid
                    ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(toTaipeiTimeStr(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`
                    : (lockedBySap
                        ? `<span class="badge bg-success">${API.escapeHtml(sapSt)}</span>`
                        : `<button type="button" class="btn btn-sm btn-outline-danger" onclick="voidTxItem(${r.id}, 'trans')">🗑️</button>`);

                return `
                    <tr class="${isVoid ? 'table-secondary text-muted' : ''}">
                        <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                        <td>${API.escapeHtml(r.out_dept || '-')} ➔ ${API.escapeHtml(r.in_dept || '-')}</td>
                        <td class="fw-bold font-monospace">${API.escapeHtml(r.inv_code || '')}</td>
                        <td class="text-start">${API.escapeHtml(r.drug_name || '')}</td>
                        <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                        <td>${API.escapeHtml(r.operator_name || '-')}</td>
                        <td>${API.escapeHtml(r.record_status || '正常')}</td>
                        <td>${actionHtml}</td>
                    </tr>
                `;
            }).join('') || '<tr><td colspan="8" class="text-muted py-4">查無資料</td></tr>';
        } catch (err) {
            await Swal.fire('查詢失敗', err.message || '無法載入調撥紀錄', 'error');
        }
    };

    window.voidTxItem = async function (id, src) {
        const ask = await Swal.fire({
            title: '作廢調撥紀錄',
            input: 'text',
            inputLabel: '請輸入作廢理由',
            inputValue: '輸入錯誤',
            showCancelButton: true,
            confirmButtonText: '確認作廢',
            cancelButtonText: '取消',
            confirmButtonColor: '#dc3545'
        });
        if (!ask.isConfirmed) return;

        try {
            await API.post('updateTransactionStatus', {
                id,
                mode: 'void',
                reason: (ask.value || '').trim() || '輸入錯誤',
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            if (src === 'trans') await window.fetchTransHistoryFromDB();
            else await window.fetchCtrlHistoryFromDB?.();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        }
    };
})();
