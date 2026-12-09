// js/ctrl_history.js
(function () {
    let ctrlHistMode = 'review'; // 'review' | 'list'
    let ctrlHistRowsCache = [];
    let selectedCtrlHistIds = new Set();

    function getTodayDateStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function toTaipeiStr(raw) {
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
        const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
        if (m) return `${m[1]} ${m[2]}`;
        return s;
    }

    function getHandoverPeriodBounds() {
        const rangeEl = document.getElementById('handoverPeriodRangeText');
        const txt = (rangeEl?.textContent || '').trim();
        const matches = txt.match(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?/g) || [];
        const today = getTodayDateStr();

        let startStr = matches[0] ? toTaipeiStr(matches[0]) : `${today} 00:00:00`;
        let endStr = matches[1] ? toTaipeiStr(matches[1]) : `${today} 23:59:59`;

        if (/^\d{4}-\d{2}-\d{2}$/.test(startStr)) startStr = `${startStr} 00:00:00`;
        if (/^\d{4}-\d{2}-\d{2}$/.test(endStr)) endStr = `${endStr} 23:59:59`;

        return {
            startStr: startStr.substring(0, 19),
            endStr: endStr.substring(0, 19),
            startDate: startStr.substring(0, 10),
            endDate: endStr.substring(0, 10)
        };
    }

    function isVoidRow(r) {
        return r.record_status === '已作廢';
    }

    function classifyCtrlCategory(r) {
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) return '調撥管制藥';
        if (act.includes('退藥') || Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function getReviewStatusText(r) {
        if (isVoidRow(r)) return '免覆核';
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
            const catLabel = classifyCtrlCategory(r);
            if (typeFilter !== '全部' && catLabel !== typeFilter) return false;

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.patient_no || ''} ${r.operator_name || ''} ${r.out_dept || ''} ${r.in_dept || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }

            if (revFilter !== '全部') {
                if (isVoidRow(r)) return false;
                if (getReviewStatusText(r) !== revFilter) return false;
            }
            return true;
        });
    }

    function renderStatusBadge(r) {
        if (isVoidRow(r)) {
            return '<span class="badge bg-light text-muted border">免覆核（已作廢）</span>';
        }
        const st = getReviewStatusText(r);
        if (st === '已覆核') return '<span class="badge bg-success">已覆核</span>';
        if (st === '異常') {
            const title = r.sap_reason ? ` title="${API.escapeHtml(r.sap_reason)}"` : '';
            return `<span class="badge bg-warning text-dark"${title}>異常</span>`;
        }
        return '<span class="badge bg-secondary">待處理</span>';
    }

    function renderRowHtml(r, groupAttr = '') {
        const voided = isVoidRow(r);
        const catLabel = classifyCtrlCategory(r);
        const badgeClass = catLabel === '調撥管制藥'
            ? 'bg-primary'
            : (catLabel === '退藥' ? 'bg-warning text-dark' : 'bg-danger');

        const detailInfo = catLabel === '調撥管制藥'
            ? `<div class="small text-muted">${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</div>`
            : '';

        const tpTime = toTaipeiStr(r.created_at);
        const actionBtn = voided
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(toTaipeiStr(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`
            : `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1" onclick="markCtrlSingleAbnormal(${r.id})">異常</button>`;

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td>
                    ${!voided ? `<input type="checkbox" class="form-check-input ctrl-hist-chk" data-id="${r.id}" data-group="${API.escapeHtml(groupAttr)}" ${selectedCtrlHistIds.has(Number(r.id)) ? 'checked' : ''}>` : '-'}
                </td>
                <td class="font-monospace small">${API.escapeHtml(tpTime)}</td>
                <td>
                    <span class="badge ${badgeClass}">${API.escapeHtml(catLabel)}</span>
                    <div class="small mt-1">${API.escapeHtml(r.action_type || '')}</div>
                    ${detailInfo}
                </td>
                <td class="font-monospace small">${API.escapeHtml(r.prescribe_date || '-')}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold ${Number(r.quantity) < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="small">${API.escapeHtml(r.patient_no || '-')}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>
                    ${renderStatusBadge(r)}
                    ${!voided && r.sap_reason ? `<div class="small text-muted text-truncate" style="max-width:120px;" title="${API.escapeHtml(r.sap_reason)}">${API.escapeHtml(r.sap_reason)}</div>` : ''}
                </td>
                <td>${actionBtn}</td>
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

        document.querySelectorAll('.ctrl-group-select-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                document.querySelectorAll(`.ctrl-hist-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = true;
                    selectedCtrlHistIds.add(Number(chk.getAttribute('data-id')));
                });
                updateSelectedCountUI();
            });
        });

        document.querySelectorAll('.ctrl-group-deselect-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                document.querySelectorAll(`.ctrl-hist-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = false;
                    selectedCtrlHistIds.delete(Number(chk.getAttribute('data-id')));
                });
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
                    <th>時間（台灣）</th>
                    <th>作業／項目</th>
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
            if (groupBadge) groupBadge.textContent = '0 分段';
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-white">交接統計區間內查無符合條件的管制藥紀錄</div>';
            updateSelectedCountUI();
            return;
        }

        if (ctrlHistMode === 'list') {
            const sorted = [...rows].sort((a, b) => toTaipeiStr(b.created_at).localeCompare(toTaipeiStr(a.created_at)));
            if (groupBadge) groupBadge.textContent = '清單模式';
            container.innerHTML = `
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        ${tableHead}
                        <tbody>${sorted.map(r => renderRowHtml(r, '')).join('')}</tbody>
                    </table>
                </div>
            `;
        } else {
            const sectionOrder = ['調撥管制藥', '退藥', '調劑'];
            const groups = {};
            rows.forEach(r => {
                const key = classifyCtrlCategory(r);
                if (!groups[key]) groups[key] = [];
                groups[key].push(r);
            });
            const orderedKeys = sectionOrder.filter(k => groups[k] && groups[k].length > 0);
            if (groupBadge) groupBadge.textContent = `${orderedKeys.length} 分段`;

            container.innerHTML = orderedKeys.map((k, idx) => {
                const list = groups[k];
                const normalList = list.filter(x => !isVoidRow(x));
                const sumQty = normalList.reduce((acc, x) => acc + Number(x.quantity || 0), 0);
                const unreviewedCount = normalList.filter(x => (x.sap_status || '').trim() !== '已覆核').length;
                const grpToken = `grp_${idx}`;
                return `
                    <div class="card mb-3 border-danger">
                        <div class="card-header bg-danger bg-opacity-10 d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                            <div>
                                <strong class="text-danger me-2">${API.escapeHtml(k)}</strong>
                                <span class="small fw-bold">正常筆數：${normalList.length} 筆（總 ${list.length} 筆）｜待覆核：${unreviewedCount} 筆｜正常數量加總：${sumQty}</span>
                            </div>
                            <div class="d-flex gap-1">
                                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 ctrl-group-select-all" data-group="${grpToken}">全選此作業</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 ctrl-group-deselect-all" data-group="${grpToken}">全取</button>
                            </div>
                        </div>
                        <div class="table-responsive">
                            <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                                ${tableHead}
                                <tbody>${list.map(r => renderRowHtml(r, grpToken)).join('')}</tbody>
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
        const validIds = (ids || []).filter(id => {
            const row = ctrlHistRowsCache.find(r => Number(r.id) === Number(id));
            return row && !isVoidRow(row);
        });

        if (!validIds.length) {
            await Swal.fire('請先勾選紀錄', '已作廢紀錄免覆核，請勾選正常紀錄', 'warning');
            return;
        }
        await API.post('updateCtrlReviewStatus', {
            ids: validIds,
            review_status: reviewStatus,
            review_reason: reviewReason || '',
            operator_id: window.currentUser?.empId || '',
            operator_name: window.currentUser?.name || ''
        });
        selectedCtrlHistIds.clear();
        await window.fetchCtrlHistoryFromDB();
    }

    window.markCtrlSingleAbnormal = async function (txId) {
        const row = ctrlHistRowsCache.find(r => Number(r.id) === Number(txId));
        if (!row || isVoidRow(row)) return;

        const res = await Swal.fire({
            title: '標記為異常',
            html: `
                <div class="text-start small">
                    <div class="mb-2"><strong>藥品：</strong>${API.escapeHtml(row.inv_code || '')} - ${API.escapeHtml(row.drug_name || '')}</div>
                    <label for="swalCtrlAbnReason" class="form-label fw-bold text-danger mb-1">異常原因說明（不可空白）</label>
                    <input type="text" id="swalCtrlAbnReason" class="form-control form-control-sm" value="${API.escapeHtml(row.sap_reason || '')}" placeholder="請輸入異常原因">
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認標記異常',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            preConfirm: () => {
                const reason = (document.getElementById('swalCtrlAbnReason')?.value || '').trim();
                if (!reason) {
                    Swal.showValidationMessage('異常原因說明不可空白');
                    return false;
                }
                return reason;
            }
        });

        if (!res.isConfirmed) return;
        await updateReviewStatus([row.id], '異常', res.value);
        await Swal.fire({ icon: 'success', title: '已標記為異常', timer: 1200, showConfirmButton: false });
    };

    window.fetchCtrlHistoryFromDB = async function () {
        const { startStr, endStr, startDate, endDate } = getHandoverPeriodBounds();
        const badge = document.getElementById('ctrlHistPeriodBadge');
        if (badge) {
            badge.textContent = `交接統計區間（台灣時間）：${startStr} ～ ${endStr}`;
        }

        const rows = await API.get('getTransactions', { startDate, endDate, isCtrl: '1' });
        ctrlHistRowsCache = (Array.isArray(rows) ? rows : []).filter(r => {
            const tp = toTaipeiStr(r.created_at);
            return tp && tp >= startStr && tp <= endStr;
        });
        renderCtrlHistoryView();
    };

    window.jumpToCtrlHistoryUnreviewed = async function () {
        const stSel = document.getElementById('ctrlHistReviewStatus');
        const typeSel = document.getElementById('ctrlHistTypeFilter');
        const kwInput = document.getElementById('ctrlHistKeyword');

        if (stSel) stSel.value = '待處理';
        if (typeSel) typeSel.value = '全部';
        if (kwInput) kwInput.value = '';

        window.switchTab?.('ctrl-history');
        await window.fetchCtrlHistoryFromDB();
    };

    function exportCtrlHistoryCsv() {
        const rows = filterRows(ctrlHistRowsCache);
        if (!rows.length) {
            Swal.fire('無資料可匯出', '目前篩選條件下沒有紀錄', 'info');
            return;
        }
        const headers = ['時間（台灣）', '分類', '項目', '處方日期', '藥品代碼', '藥品名稱', '數量', '病歷號', '藥師', '紀錄狀態', '覆核狀態', '覆核備註'];
        const csvLines = [headers.join(',')].concat(rows.map(r => [
            toTaipeiStr(r.created_at), classifyCtrlCategory(r), r.action_type, r.prescribe_date, r.inv_code, r.drug_name,
            r.quantity, r.patient_no, r.operator_name, r.record_status, getReviewStatusText(r), isVoidRow(r) ? '' : r.sap_reason
        ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')));

        const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `確認管藥清單_${getTodayDateStr()}.csv`;
        a.click();
    }

    document.addEventListener('DOMContentLoaded', () => {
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
        document.getElementById('ctrlHistBatchClearBtn')?.addEventListener('click', () => {
            updateReviewStatus(Array.from(selectedCtrlHistIds), '', '');
        });
    });
})();
