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

    function formatTransReviewStatusNote(r) {
        if (r?.record_status === '已作廢') {
            return '<span class="badge bg-light text-muted border">免覆核</span>';
        }
        const rawSt = String(r?.review_status ?? '').trim();
        const st = (rawSt === '已覆核' || rawSt === '異常') ? rawSt : '待處理';
        const note = String(r?.review_reason ?? '').trim();
        const badge = st === '已覆核'
            ? '<span class="badge bg-success">已覆核</span>'
            : (st === '異常'
                ? '<span class="badge bg-warning text-dark">異常</span>'
                : '<span class="badge bg-secondary">待處理</span>');
        return `
            <div>${badge}</div>
            ${note ? `<div class="small text-danger mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">Note：${API.escapeHtml(note)}</div>` : ''}
        `;
    }

    function formatTransReviewerUserTime(r) {
        if (!r || r.record_status === '已作廢') return '<span class="text-muted">-</span>';
        const rawSt = String(r?.review_status ?? '').trim();
        if (rawSt !== '已覆核' && rawSt !== '異常') return '<span class="text-muted">-</span>';
        const user = String(r?.reviewed_by_name || r?.reviewed_by_id || '').trim();
        const time = toTaipeiTimeStr(r?.reviewed_at || '');
        if (!user && !time) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(user || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(time || '-')}</div>
        `;
    }

    function formatTransSapStatusNote(r) {
        if (r?.record_status === '已作廢') {
            return '<span class="badge bg-secondary">已作廢</span>';
        }
        const rawSt = String(r?.sap_status ?? '').trim();
        const st = (rawSt === '已入SAP' || rawSt === '未入SAP') ? rawSt : '待處理';
        const note = String(r?.sap_reason ?? '').trim();
        const badge = st === '已入SAP'
            ? '<span class="badge bg-success">已入SAP</span>'
            : (st === '未入SAP'
                ? '<span class="badge bg-warning text-dark">未入SAP</span>'
                : '<span class="badge bg-secondary">待處理</span>');
        return `
            <div>${badge}</div>
            ${note ? `<div class="small text-primary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">Note：${API.escapeHtml(note)}</div>` : ''}
        `;
    }

    function formatTransSapUserTime(r) {
        if (!r || r.record_status === '已作廢') return '<span class="text-muted">-</span>';
        const rawSt = String(r?.sap_status ?? '').trim();
        if (rawSt !== '已入SAP' && rawSt !== '未入SAP') return '<span class="text-muted">-</span>';
        const user = String(r?.sap_updated_by_name || r?.sap_updated_by_id || '').trim();
        const time = toTaipeiTimeStr(r?.sap_updated_at || '');
        if (!user && !time) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(user || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(time || '-')}</div>
        `;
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
            const tableEl = tbody.closest('table');
            const theadRow = tableEl?.querySelector('thead tr');
            if (theadRow && !theadRow.dataset.splitAuditCols) {
                theadRow.dataset.splitAuditCols = '1';
                theadRow.innerHTML = `
                    <th>時間（台灣）</th>
                    <th>流向（撥出 ➔ 撥入）</th>
                    <th>藥品代碼</th>
                    <th class="text-start">藥品名稱</th>
                    <th>數量</th>
                    <th>藥師</th>
                    <th>紀錄狀態</th>
                    <th>覆核狀態/Note</th>
                    <th>覆核人／時間</th>
                    <th>SAP狀態/Note</th>
                    <th>操作人／時間</th>
                    <th>操作</th>
                `;
            }

            const rows = await API.get('getTransactions', { startDate, endDate, category: '調撥' });
            const list = Array.isArray(rows) ? rows : [];
            tbody.innerHTML = list.map(r => {
                const isVoid = r.record_status === '已作廢';
                const revSt = String(r.review_status || '').trim();
                const sapSt = String(r.sap_status || '').trim();
                const hasProgress = Boolean(revSt || sapSt);
                const actionHtml = isVoid
                    ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(toTaipeiTimeStr(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`
                    : (hasProgress
                        ? `<span class="badge bg-info text-dark">已處理</span>`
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
                        <td>${formatTransReviewStatusNote(r)}</td>
                        <td>${formatTransReviewerUserTime(r)}</td>
                        <td>${formatTransSapStatusNote(r)}</td>
                        <td>${formatTransSapUserTime(r)}</td>
                        <td>${actionHtml}</td>
                    </tr>
                `;
            }).join('') || '<tr><td colspan="12" class="text-muted py-4">查無資料</td></tr>';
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
