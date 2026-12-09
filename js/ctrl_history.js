// js/ctrl_history.js
(function () {
    let ctrlHistMode = 'review'; // 'review' | 'list'
    let ctrlHistRowsCache = [];
    let selectedCtrlHistIds = new Set();

    function getTodayDateStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function isReturnRow(r) {
        return String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0;
    }

    function getReviewStatusText(r) {
        return (r.sap_status || '').trim() || '待處理';
    }

    function updateSelectedCountUI() {
        const label = document.getElementById('ctrlHistSelectedCountLabel');
        if (label) label.textContent = `已選 ${selectedCtrlHistIds.size} 筆明細`;
    }

    function filterRows(rows) {
        const typeFilter = document.getElementById('ctrlHistTypeFilter')?.value || '全部';
        const kw = (document.getElementById('ctrlHistKeyword')?.value || '').trim().toUpperCase();
        const revFilter = document.getElementById('ctrlHistReviewStatus')?.value || '全部';

        return (rows || []).filter(r => {
            if (typeFilter === '調劑' && isReturnRow(r)) return false;
            if (typeFilter === '退藥' && !isReturnRow(r)) return false;

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.patient_no || ''} ${r.operator_name || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }

            const st = getReviewStatusText(r);
            if (revFilter !== '全部' && st !== revFilter) return false;
            return true;
        });
    }

    function renderStatusBadge(r) {
        const st = getReviewStatusText(r);
        if (st === '已覆核') return '<span class="badge bg-success">已覆核</span>';
        if (st === '異常') {
            const title = r.sap_reason ? ` title="${API.escapeHtml(r.sap_reason)}"` : '';
            return `<span class="badge bg-warning text-dark"${title}>異常</span>`;
        }
        return '<span class="badge bg-secondary">待處理</span>';
    }

    function renderRowHtml(r) {
        const isVoid = r.record_status === '已作廢';
        const checked = selectedCtrlHistIds.has(Number(r.id)) ? 'checked' : '';
        const voidBtn = isVoid
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(String(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`
            : `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1" onclick="openSingleAbnormalModal(${r.id})">異常</button>`;

        return `
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td>
                    ${!isVoid ? `<input type="checkbox" class="form-check-input ctrl-hist-chk" data-id="${r.id}" ${checked}>` : '-'}
                </td>
                <td class="font-monospace small">${API.escapeHtml(r.created_at || '')}</td>
                <td><span class="badge ${isReturnRow(r) ? 'bg-warning text-dark' : 'bg-danger'}">${API.escapeHtml(r.action_type || '')}</span></td>
                <td class="font-monospace small">${API.escapeHtml(r.prescribe_date || '-')}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold ${Number(r.quantity) < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="small">${API.escapeHtml(r.patient_no || '-')}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>
                    ${renderStatusBadge(r)}
                    ${r.sap_reason ? `<div class="small text-muted text-truncate" style="max-width:120px;" title="${API.escapeHtml(r.sap_reason)}">${API.escapeHtml(r.sap_reason)}</div>` : ''}
                </td>
                <td>${voidBtn}</td>
            </tr>
        `;
    }

    function bindRowCheckboxes() {
        document.querySelectorAll('.ctrl-hist-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedCtrlHistIds.add(id);
                else selectedCtrlHistIds.delete(id);
                updateSelectedCountUI();
            });
        });
    }

    function renderCtrlHistoryView() {
        const container = document.getElementById('ctrlHistContainer');
        const groupBadge = document.getElementById('ctrlHistGroupCountBadge');
        const totalBadge = document.getElementById('ctrlHistTotalBadge');
        if (!container) return;

        const rows = filterRows(ctrlHistRowsCache);
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        const tableHead = `
            <thead class="table-danger">
                <tr>
                    <th style="width:36px;">選</th>
                    <th>時間</th>
                    <th>項目</th>
                    <th>處方日期</th>
                    <th>藥品</th>
                    <th>數量</th>
                    <th>病歷號</th>
                    <th>藥師</th>
                    <th>紀錄狀態</th>
                    <th>覆核狀態</th>
                    <th>操作</th>
                </tr>
            </thead>
        `;

        if (!rows.length) {
            if (groupBadge) groupBadge.textContent = '0 組';
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-white">查無符合條件的管制藥紀錄</div>';
            updateSelectedCountUI();
            return;
        }

        if (ctrlHistMode === 'list') {
            const sorted = [...rows].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
            if (groupBadge) groupBadge.textContent = '清單模式';
            container.innerHTML = `
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        ${tableHead}
                        <tbody>${sorted.map(renderRowHtml).join('')}</tbody>
                    </table>
                </div>
            `;
        } else {
            const groups = {};
            rows.forEach(r => {
                const key = `${isReturnRow(r) ? '退藥' : '調劑'}｜${r.action_type || '未分類'}`;
                if (!groups[key]) groups[key] = [];
                groups[key].push(r);
            });
            const keys = Object.keys(groups);
            if (groupBadge) groupBadge.textContent = `${keys.length} 組`;

            container.innerHTML = keys.map(k => {
                const list = groups[k];
                const sumQty = list.filter(x => x.record_status === '正常').reduce((acc, x) => acc + Number(x.quantity || 0), 0);
                return `
                    <div class="card mb-3 border-danger">
                        <div class="card-header bg-danger bg-opacity-10 d-flex justify-content-between align-items-center py-2">
                            <strong class="text-danger">${API.escapeHtml(k)}</strong>
                            <span class="small fw-bold">筆數：${list.length} 筆｜正常數量加總：${sumQty}</span>
                        </div>
                        <div class="table-responsive">
                            <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                                ${tableHead}
                                <tbody>${list.map(renderRowHtml).join('')}</tbody>
                            </table>
                        </div>
                    </div>
                `;
            }).join('');
        }

        bindRowCheckboxes();
        updateSelectedCountUI();
    }

    async function updateReviewStatus(ids, reviewStatus, reviewReason) {
        if (!ids.length) {
            await Swal.fire('請先勾選紀錄', '請至少勾選一筆正常紀錄', 'warning');
            return;
        }
        await API.post('updateCtrlReviewStatus', {
            ids,
            review_status: reviewStatus,
            review_reason: reviewReason || '',
            operator_id: window.currentUser?.empId || '',
            operator_name: window.currentUser?.name || ''
        });
        selectedCtrlHistIds.clear();
        await window.fetchCtrlHistoryFromDB();
    }

    window.openSingleAbnormalModal = async function (txId) {
        const row = ctrlHistRowsCache.find(r => Number(r.id) === Number(txId));
        if (!row) return;
        const res = await Swal.fire({
            title: '異常註記 / 修改數量',
            html: `
                <div class="text-start small">
                    <div class="mb-2"><strong>藥品：</strong>${API.escapeHtml(row.inv_code || '')} - ${API.escapeHtml(row.drug_name || '')}</div>
                    <div class="mb-2">
                        <label class="form-label fw-bold mb-1">修改數量（可維持原數量 ${row.quantity}）</label>
                        <input type="number" id="swalAbnQty" class="form-control form-control-sm" value="${row.quantity}">
                    </div>
                    <div>
                        <label class="form-label fw-bold text-danger mb-1">異常註記說明（不可空白）</label>
                        <input type="text" id="swalAbnReason" class="form-control form-control-sm" value="${API.escapeHtml(row.sap_reason || '')}" placeholder="請輸入異常原因或說明">
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '儲存異常註記',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            preConfirm: () => {
                const qty = parseInt(document.getElementById('swalAbnQty').value, 10);
                const reason = (document.getElementById('swalAbnReason').value || '').trim();
                if (isNaN(qty) || qty === 0) {
                    Swal.showValidationMessage('請輸入有效數量（不可為 0）');
                    return false;
                }
                if (!reason) {
                    Swal.showValidationMessage('異常註記說明不可空白');
                    return false;
                }
                return { qty, reason };
            }
        });
        if (!res.isConfirmed) return;

        if (res.value.qty !== Number(row.quantity)) {
            await API.post('updateTransactionStatus', {
                id: row.id,
                mode: 'edit',
                quantity: res.value.qty,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
        }
        await updateReviewStatus([row.id], '異常', res.value.reason);
        await Swal.fire({ icon: 'success', title: '已標記為異常', timer: 1200, showConfirmButton: false });
    };

    window.fetchCtrlHistoryFromDB = async function () {
        const startDate = document.getElementById('ctrlHistStartDate')?.value || '';
        const endDate = document.getElementById('ctrlHistEndDate')?.value || '';
        const rows = await API.get('getTransactions', { startDate, endDate, category: '調劑', isCtrl: '1' });
        ctrlHistRowsCache = Array.isArray(rows) ? rows : [];
        renderCtrlHistoryView();
    };

    function exportCtrlHistoryCsv() {
        const rows = filterRows(ctrlHistRowsCache);
        if (!rows.length) {
            Swal.fire('無資料可匯出', '目前篩選條件下沒有紀錄', 'info');
            return;
        }
        const headers = ['時間', '項目', '處方日期', '藥品代碼', '藥品名稱', '數量', '病歷號', '藥師', '紀錄狀態', '覆核狀態', '覆核備註'];
        const csvLines = [headers.join(',')].concat(rows.map(r => [
            r.created_at, r.action_type, r.prescribe_date, r.inv_code, r.drug_name,
            r.quantity, r.patient_no, r.operator_name, r.record_status, getReviewStatusText(r), r.sap_reason
        ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')));

        const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `管藥紀錄_${getTodayDateStr()}.csv`;
        a.click();
    }

    document.addEventListener('DOMContentLoaded', () => {
        const today = getTodayDateStr();
        const sEl = document.getElementById('ctrlHistStartDate');
        const eEl = document.getElementById('ctrlHistEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;

        document.getElementById('ctrlHistModeReviewBtn')?.addEventListener('click', () => {
            ctrlHistMode = 'review';
            document.getElementById('ctrlHistModeReviewBtn').className = 'btn btn-danger active fw-bold';
            document.getElementById('ctrlHistModeListBtn').className = 'btn btn-outline-danger fw-bold';
            renderCtrlHistoryView();
        });
        document.getElementById('ctrlHistModeListBtn')?.addEventListener('click', () => {
            ctrlHistMode = 'list';
            document.getElementById('ctrlHistModeListBtn').className = 'btn btn-danger active fw-bold';
            document.getElementById('ctrlHistModeReviewBtn').className = 'btn btn-outline-danger fw-bold';
            renderCtrlHistoryView();
        });

        document.getElementById('ctrlHistSearchBtn')?.addEventListener('click', window.fetchCtrlHistoryFromDB);
        document.getElementById('ctrlHistTodayBtn')?.addEventListener('click', () => {
            const t = getTodayDateStr();
            if (sEl) sEl.value = t;
            if (eEl) eEl.value = t;
            window.fetchCtrlHistoryFromDB();
        });
        document.getElementById('ctrlHistAllBtn')?.addEventListener('click', () => {
            if (sEl) sEl.value = '';
            if (eEl) eEl.value = '';
            window.fetchCtrlHistoryFromDB();
        });
        document.getElementById('ctrlHistDownloadCsvBtn')?.addEventListener('click', exportCtrlHistoryCsv);

        ['ctrlHistTypeFilter', 'ctrlHistKeyword', 'ctrlHistReviewStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('input', renderCtrlHistoryView);
            document.getElementById(id)?.addEventListener('change', renderCtrlHistoryView);
        });

        document.getElementById('ctrlHistSelectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.ctrl-hist-chk').forEach(c => {
                c.checked = true;
                selectedCtrlHistIds.add(Number(c.getAttribute('data-id')));
            });
            updateSelectedCountUI();
        });
        document.getElementById('ctrlHistDeselectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.ctrl-hist-chk').forEach(c => { c.checked = false; });
            selectedCtrlHistIds.clear();
            updateSelectedCountUI();
        });

        document.getElementById('ctrlHistBatchApproveBtn')?.addEventListener('click', () => {
            const reason = (document.getElementById('ctrlHistBatchReasonInput')?.value || '').trim();
            updateReviewStatus(Array.from(selectedCtrlHistIds), '已覆核', reason);
        });
        document.getElementById('ctrlHistSingleAbnormalBtn')?.addEventListener('click', () => {
            const ids = Array.from(selectedCtrlHistIds);
            if (ids.length !== 1) {
                Swal.fire('僅限單筆操作', '「異常（單筆註記/修改）」請只勾選 1 筆紀錄', 'warning');
                return;
            }
            window.openSingleAbnormalModal(ids[0]);
        });
        document.getElementById('ctrlHistBatchClearBtn')?.addEventListener('click', () => {
            updateReviewStatus(Array.from(selectedCtrlHistIds), '', '');
        });
    });
})();
