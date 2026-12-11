// js/sap_summary.js
(function () {
    let sapRowsCache = [];
    let selectedSapIds = new Set();
    let isSapLoading = false;
    let isSapBatchUpdating = false;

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

    function getSapStatusNormalized(r) {
        if (r && r.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status || '').trim();
        if (!raw || raw === '待處理') return '待處理';
        return raw;
    }

    function matchesSapStatusFilter(r, filterVal) {
        const selected = String(filterVal || '全部').trim();
        if (selected === '全部') return true;
        const cur = getSapStatusNormalized(r);
        if (selected === '待處理') return cur === '待處理';
        return cur === selected;
    }

    function getFlowKey(r) {
        return `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
    }

    function updateSapSelectedLabel() {
        const el = document.getElementById('sapSelectedCountLabel');
        if (el) el.textContent = `已選 ${selectedSapIds.size} 筆明細`;
    }

    function syncSapDrugSummaryCheckboxes(container) {
        container.querySelectorAll('.sap-drug-chk').forEach(dChk => {
            const drugKey = dChk.getAttribute('data-drug-key') || '';
            const rowChks = Array.from(container.querySelectorAll(`.sap-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
            if (!rowChks.length) {
                dChk.checked = false;
                dChk.indeterminate = false;
                return;
            }
            const checkedCount = rowChks.filter(c => c.checked).length;
            dChk.checked = checkedCount === rowChks.length;
            dChk.indeterminate = checkedCount > 0 && checkedCount < rowChks.length;
        });
    }

    function rebuildSapFlowOptions(rows) {
        const sel = document.getElementById('sapFlowFilter');
        const badge = document.getElementById('sapFlowCountBadge');
        if (!sel) return;

        const prevVal = sel.value || '全部';
        const flows = Array.from(new Set((rows || []).map(getFlowKey))).sort();
        if (badge) badge.textContent = `${flows.length} 個流向`;

        sel.innerHTML = '<option value="全部">全部流向</option>' +
            flows.map(f => `<option value="${API.escapeHtml(f)}">${API.escapeHtml(f)}</option>`).join('');

        if (flows.includes(prevVal)) sel.value = prevVal;
    }

    function getFilteredSapRows() {
        const flowFilter = document.getElementById('sapFlowFilter')?.value || '全部';
        const kw = (document.getElementById('sapDrugKeyword')?.value || '').trim().toUpperCase();
        const isCtrl = document.getElementById('sapIsCtrl')?.value || '全部';
        const statusFilter = document.getElementById('sapStatusFilter')?.value || '待處理';

        return (sapRowsCache || []).filter(r => {
            if (r.record_status === '已作廢') return false;
            if (flowFilter !== '全部' && getFlowKey(r) !== flowFilter) return false;
            if (isCtrl === '1' && Number(r.is_ctrl || 0) !== 1) return false;
            if (isCtrl === '0' && Number(r.is_ctrl || 0) === 1) return false;
            if (!matchesSapStatusFilter(r, statusFilter)) return false;

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }
            return true;
        });
    }

    function renderSapBadgeHtml(r) {
        const st = getSapStatusNormalized(r);
        if (st === '已輸入SAP' || st === '已覆核') {
            return `<span class="badge bg-success">${API.escapeHtml(st)}</span>`;
        }
        if (st === '不輸入SAP' || st === '異常') {
            return `<span class="badge bg-warning text-dark">${API.escapeHtml(st)}</span>`;
        }
        return `<span class="badge bg-secondary">${API.escapeHtml(st)}</span>`;
    }

    function renderSapGroupedView() {
        const container = document.getElementById('sapGroupedContainer');
        const totalBadge = document.getElementById('sapPageTotalBadge');
        if (!container) return;

        const rows = getFilteredSapRows();
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        if (!rows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的調撥紀錄</div>';
            updateSapSelectedLabel();
            return;
        }

        const groups = new Map();
        rows.forEach(r => {
            const k = getFlowKey(r);
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(r);
        });

        let grpIdx = 0;
        let html = '';

        groups.forEach((list, flowTitle) => {
            grpIdx += 1;
            const grpToken = `sap_grp_${grpIdx}`;

            const drugMap = new Map();
            list.forEach(r => {
                const invKey = String(r.inv_code || '').trim().toUpperCase() || '(無藥品代碼)';
                if (!drugMap.has(invKey)) {
                    drugMap.set(invKey, {
                        inv_code: String(r.inv_code || '').trim() || '-',
                        drug_name: String(r.drug_name || '').trim() || '',
                        items: []
                    });
                }
                drugMap.get(invKey).items.push(r);
            });

            const sortedDrugs = Array.from(drugMap.values()).sort((a, b) =>
                a.inv_code.localeCompare(b.inv_code, undefined, { numeric: true, sensitivity: 'base' })
            );

            const drugRowsHtml = sortedDrugs.map((dg, dIdx) => {
                const sortedItems = [...dg.items].sort((a, b) =>
                    toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at))
                );
                const drugQtySum = sortedItems.reduce((acc, x) => acc + Number(x.quantity || 0), 0);
                const detailRowId = `sapDrugDetailRow_${grpIdx}_${dIdx}`;
                const drugKey = `${grpToken}__${dg.inv_code}`;

                return `
                    <tr class="bg-white">
                        <td><input type="checkbox" class="form-check-input sap-drug-chk" data-drug-key="${API.escapeHtml(drugKey)}"></td>
                        <td><span class="badge bg-light text-dark border">${sortedItems.length} 筆</span></td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(dg.inv_code)}</td>
                        <td class="text-start fw-bold">${API.escapeHtml(dg.drug_name)}</td>
                        <td class="fw-bold text-primary">${drugQtySum}</td>
                        <td>
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 sap-toggle-detail-btn" data-target-id="${API.escapeHtml(detailRowId)}" data-count="${sortedItems.length}">
                                展開明細 (${sortedItems.length})
                            </button>
                        </td>
                    </tr>
                    <tr class="hidden bg-light" id="${API.escapeHtml(detailRowId)}">
                        <td colspan="6" class="p-2">
                            <div class="table-responsive">
                                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 bg-white">
                                    <thead class="table-light">
                                        <tr>
                                            <th style="width:36px;">選</th>
                                            <th>時間（台灣）</th>
                                            <th>藥品代碼</th>
                                            <th class="text-start">藥品名稱</th>
                                            <th>數量</th>
                                            <th>藥師</th>
                                            <th>SAP 狀態</th>
                                            <th>備註／原因</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${sortedItems.map(r => `
                                            <tr>
                                                <td><input type="checkbox" class="form-check-input sap-row-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(grpToken)}" data-drug-key="${API.escapeHtml(drugKey)}" ${selectedSapIds.has(Number(r.id)) ? 'checked' : ''}></td>
                                                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                                                <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code || '')}</td>
                                                <td class="text-start">${API.escapeHtml(r.drug_name || '')}</td>
                                                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                                                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                                                <td>${renderSapBadgeHtml(r)}</td>
                                                <td class="text-start small">${API.escapeHtml(r.sap_reason || r.remark || '-')}</td>
                                            </tr>
                                        `).join('')}
                                    </tbody>
                                </table>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');

            html += `
                <div class="card mb-3 border-primary">
                    <div class="card-header bg-primary bg-opacity-10 d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                        <div>
                            <strong class="text-primary me-2">${API.escapeHtml(flowTitle)}</strong>
                            <span class="small fw-bold">共 ${list.length} 筆（${sortedDrugs.length} 種藥品）</span>
                        </div>
                        <div class="d-flex gap-1">
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 sap-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此段</button>
                            <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 sap-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取此段</button>
                        </div>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th style="width:36px;">選</th>
                                    <th style="width:9%;">筆數</th>
                                    <th style="width:15%;">藥品代碼</th>
                                    <th class="text-start">藥品名稱</th>
                                    <th style="width:14%;">數量加總</th>
                                    <th style="width:16%;">明細展開</th>
                                </tr>
                            </thead>
                            <tbody>${drugRowsHtml}</tbody>
                        </table>
                    </div>
                </div>
            `;
        });

        container.innerHTML = html;

        container.querySelectorAll('.sap-toggle-detail-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const targetId = btn.getAttribute('data-target-id');
                if (!targetId) return;
                const detailTr = document.getElementById(targetId);
                if (!detailTr) return;
                const isHidden = detailTr.classList.contains('hidden');
                detailTr.classList.toggle('hidden', !isHidden);
                const cnt = btn.getAttribute('data-count') || '0';
                btn.textContent = isHidden ? `收合明細 (${cnt})` : `展開明細 (${cnt})`;
            });
        });

        container.querySelectorAll('.sap-drug-chk').forEach(dChk => {
            dChk.addEventListener('change', () => {
                const drugKey = dChk.getAttribute('data-drug-key') || '';
                const rowChks = Array.from(container.querySelectorAll(`.sap-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
                rowChks.forEach(rChk => {
                    rChk.checked = dChk.checked;
                    const id = Number(rChk.getAttribute('data-id'));
                    if (dChk.checked) selectedSapIds.add(id);
                    else selectedSapIds.delete(id);
                });
                syncSapDrugSummaryCheckboxes(container);
                updateSapSelectedLabel();
            });
        });

        container.querySelectorAll('.sap-row-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedSapIds.add(id);
                else selectedSapIds.delete(id);
                syncSapDrugSummaryCheckboxes(container);
                updateSapSelectedLabel();
            });
        });

        container.querySelectorAll('.sap-group-select-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.sap-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = true;
                    selectedSapIds.add(Number(chk.getAttribute('data-id')));
                });
                syncSapDrugSummaryCheckboxes(container);
                updateSapSelectedLabel();
            });
        });

        container.querySelectorAll('.sap-group-deselect-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.sap-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = false;
                    selectedSapIds.delete(Number(chk.getAttribute('data-id')));
                });
                syncSapDrugSummaryCheckboxes(container);
                updateSapSelectedLabel();
            });
        });

        syncSapDrugSummaryCheckboxes(container);
        updateSapSelectedLabel();
    }

    async function fetchSapSummary() {
        if (isSapLoading) return;
        const startDate = document.getElementById('sapStartDate')?.value || '';
        const endDate = document.getElementById('sapEndDate')?.value || '';
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        const isCtrl = document.getElementById('sapIsCtrl')?.value || '全部';

        isSapLoading = true;
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl
            });
            sapRowsCache = Array.isArray(rows) ? rows : [];
            const validIds = new Set(
                sapRowsCache
                    .filter(r => r.record_status !== '已作廢')
                    .map(r => Number(r.id))
            );
            selectedSapIds = new Set(Array.from(selectedSapIds).filter(id => validIds.has(id)));
            rebuildSapFlowOptions(sapRowsCache);
            renderSapGroupedView();
        } catch (err) {
            console.warn('查詢藥庫SAP登帳匯總失敗:', err);
        } finally {
            isSapLoading = false;
        }
    }

    async function batchUpdateSapStatus(sapStatus) {
        if (isSapBatchUpdating) return;
        const ids = Array.from(selectedSapIds);
        if (!ids.length) {
            await Swal.fire('請先勾選', '請先勾選要更新 SAP 狀態的明細', 'warning');
            return;
        }
        const reason = (document.getElementById('sapBatchReasonInput')?.value || '').trim();

        isSapBatchUpdating = true;
        try {
            await API.post('updateTransactionSapStatus', {
                ids,
                sap_status: sapStatus,
                sap_reason: reason,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            selectedSapIds.clear();
            await fetchSapSummary();
            await Swal.fire({ icon: 'success', title: '已更新 SAP 狀態', timer: 1200, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新 SAP 狀態', 'error');
        } finally {
            isSapBatchUpdating = false;
        }
    }

    function downloadSapCsv() {
        const rows = getFilteredSapRows();
        if (!rows.length) {
            Swal.fire('無資料', '目前沒有可匯出的紀錄', 'info');
            return;
        }
        const headers = ['時間（台灣）', '撥出單位', '撥入單位', '藥品代碼', '批價代碼', '藥品名稱', '數量', '藥師', 'SAP狀態', '備註'];
        const lines = [headers.join(',')].concat(rows.map(r => [
            toTaipeiTimeStr(r.created_at),
            r.out_dept || '',
            r.in_dept || '',
            r.inv_code || '',
            r.price_code || '',
            r.drug_name || '',
            r.quantity ?? '',
            r.operator_name || '',
            getSapStatusNormalized(r),
            r.sap_reason || r.remark || ''
        ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')));

        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `藥庫SAP登帳匯總_${getTaipeiTodayStr()}.csv`;
        a.click();
    }

    window.initSapSummaryView = async function () {
        await fetchSapSummary();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('sapSearchBtn')?.addEventListener('click', fetchSapSummary);
        document.getElementById('sapTodayBtn')?.addEventListener('click', () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('sapStartDate');
            const eEl = document.getElementById('sapEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            fetchSapSummary();
        });
        document.getElementById('sapDownloadCsvBtn')?.addEventListener('click', downloadSapCsv);

        document.getElementById('sapDrugKeyword')?.addEventListener('input', renderSapGroupedView);
        ['sapFlowFilter', 'sapIsCtrl', 'sapStatusFilter'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderSapGroupedView);
        });

        document.getElementById('sapSelectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.sap-row-chk').forEach(c => {
                c.checked = true;
                selectedSapIds.add(Number(c.getAttribute('data-id')));
            });
            const container = document.getElementById('sapGroupedContainer');
            if (container) syncSapDrugSummaryCheckboxes(container);
            updateSapSelectedLabel();
        });
        document.getElementById('sapDeselectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.sap-row-chk').forEach(c => { c.checked = false; });
            selectedSapIds.clear();
            const container = document.getElementById('sapGroupedContainer');
            if (container) syncSapDrugSummaryCheckboxes(container);
            updateSapSelectedLabel();
        });

        document.getElementById('sapBatchMarkDoneBtn')?.addEventListener('click', () => batchUpdateSapStatus('已輸入SAP'));
        document.getElementById('sapBatchMarkSkipBtn')?.addEventListener('click', () => batchUpdateSapStatus('不輸入SAP'));
        document.getElementById('sapBatchClearBtn')?.addEventListener('click', () => batchUpdateSapStatus(''));
    });
})();
