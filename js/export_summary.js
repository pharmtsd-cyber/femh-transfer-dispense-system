// js/export_summary.js
(function () {
    let exportRowsCache = [];
    let selectedExportIds = new Set();
    let activeFlows = new Set();
    let flowSelectionCleared = false;
    let exportDisplayMode = 'flow'; // 'flow' | 'time'
    let isBatchVoiding = false;
    let isExportLoading = false;

    function compareDrugCode(a, b) {
        const codeA = String(a?.inv_code || a?.drug_code || a?.price_code || '').trim().toUpperCase();
        const codeB = String(b?.inv_code || b?.drug_code || b?.price_code || '').trim().toUpperCase();
        return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    }

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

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

    function getCurrentStation() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    }

    function formatOrderNo(r) {
        const isReturn = String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0;
        const val = isReturn
            ? (r.return_no || r.prescribe_no || '')
            : (r.prescribe_no || r.return_no || '');
        return String(val || '').trim() || '-';
    }

    function formatPatientNo(r) {
        return String(r.patient_no || '').trim() || '-';
    }

    function formatNonTodayPrescribeDate(r) {
        const todayStr = getTaipeiTodayStr();
        const pDate = String(r.prescribe_date || '').trim();
        if (!pDate || pDate === todayStr) return '-';
        return pDate;
    }

    function getFlowKey(r) {
        return `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
    }

    // 覆核狀態僅認「已覆核」、「異常」；其餘皆為「待處理」
    function getReviewLabel(r) {
        if (r?.record_status === '已作廢') return '免覆核';
        const raw = String(r?.review_status ?? '').trim();
        if (raw === '已覆核' || raw === '異常') return raw;
        return '待處理';
    }

    // SAP 狀態僅認「已入SAP」、「未入SAP」；其餘皆為「待處理」
    function getSapLabel(r) {
        if (r?.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status ?? '').trim();
        if (raw === '已入SAP' || raw === '未入SAP') return raw;
        return '待處理';
    }

    function isLockedByAuditOrSap(r) {
        if (!r) return false;
        const revSt = String(r?.review_status ?? '').trim();
        const sapSt = String(r?.sap_status ?? '').trim();
        return revSt === '已覆核' || revSt === '異常' || sapSt === '已入SAP' || sapSt === '未入SAP';
    }

    function isSelectableRow(r) {
        return Boolean(r && r.record_status !== '已作廢' && !isLockedByAuditOrSap(r));
    }

    function formatExportReviewStatusNoteCell(r) {
        if (r && r.record_status === '已作廢') {
            return '<span class="badge bg-light text-muted border">免覆核</span>';
        }
        const st = getReviewLabel(r);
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

    function formatExportReviewerUserTimeCell(r) {
        if (!r || r.record_status === '已作廢') return '<span class="text-muted">-</span>';
        const st = getReviewLabel(r);
        if (st !== '已覆核' && st !== '異常') return '<span class="text-muted">-</span>';
        const opName = String(r?.reviewed_by_name || r?.reviewed_by_id || '').trim();
        const opTime = toTaipeiTimeStr(r?.reviewed_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function formatExportSapStatusNoteCell(r) {
        if (r && r.record_status === '已作廢') {
            return '<span class="badge bg-secondary">已作廢</span>';
        }
        const st = getSapLabel(r);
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

    function formatExportSapUserTimeCell(r) {
        if (!r || r.record_status === '已作廢') return '<span class="text-muted">-</span>';
        const st = getSapLabel(r);
        if (st !== '已入SAP' && st !== '未入SAP') return '<span class="text-muted">-</span>';
        const opName = String(r?.sap_updated_by_name || r?.sap_updated_by_id || '').trim();
        const opTime = toTaipeiTimeStr(r?.sap_updated_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function hasModifiedOrVoidRecord(r) {
        if (!r) return false;
        if (r.record_status === '已作廢') return true;
        if (String(r.updated_at || '').trim() !== '') return true;
        if (String(r.void_reason || '').trim() !== '' || String(r.void_name || '').trim() !== '') return true;
        if (String(r.review_status || '').trim() !== '' || String(r.review_reason || '').trim() !== '' || String(r.reviewed_at || '').trim() !== '') return true;
        if (String(r.sap_status || '').trim() !== '' || String(r.sap_reason || '').trim() !== '' || String(r.sap_updated_at || '').trim() !== '') return true;
        return false;
    }

    window.openExportDetailModal = async function (txId) {
        const r = exportRowsCache.find(item => String(item.id) === String(txId));
        if (!r) return;

        const createdTp = toTaipeiTimeStr(r.created_at);
        const updatedTp = toTaipeiTimeStr(r.updated_at || '');
        const revSt = getReviewLabel(r);
        const revNote = String(r.review_reason || '').trim();
        const revUser = String(r.reviewed_by_name || r.reviewed_by_id || '').trim();
        const revTime = toTaipeiTimeStr(r.reviewed_at || '');

        const sapSt = getSapLabel(r);
        const sapNote = String(r.sap_reason || '').trim();
        const sapUser = String(r.sap_updated_by_name || r.sap_updated_by_id || '').trim();
        const sapTime = toTaipeiTimeStr(r.sap_updated_at || '');

        await Swal.fire({
            title: '調撥紀錄異動／作廢明細',
            html: `
                <div class="text-start small">
                    <div class="mb-1"><strong>流向：</strong>${API.escapeHtml(getFlowKey(r))}</div>
                    <div class="mb-1"><strong>藥品：</strong>${API.escapeHtml(r.inv_code || '')} - ${API.escapeHtml(r.drug_name || '')}</div>
                    <div class="mb-1"><strong>建立時間：</strong><span class="font-monospace">${API.escapeHtml(createdTp || '-')}</span></div>
                    <div class="mb-1"><strong>紀錄狀態：</strong>${API.escapeHtml(r.record_status || '正常')}｜<strong>數量：</strong>${API.escapeHtml(String(r.quantity ?? '-'))}｜<strong>操作人員：</strong>${API.escapeHtml(r.operator_name || '-')}</div>
                    <div class="mb-1"><strong>異動／編輯時間：</strong><span class="font-monospace">${API.escapeHtml(updatedTp || '-')}</span></div>
                    <div class="mb-2"><strong>作廢人員／理由：</strong>${API.escapeHtml(r.void_name || '-')}${r.void_emp_id ? ` (${API.escapeHtml(r.void_emp_id)})` : ''}｜${API.escapeHtml(r.void_reason || '-')}</div>
                    <hr class="my-2">
                    <div class="mb-1"><strong>覆核狀態/Note：</strong>${API.escapeHtml(revSt)}${revNote ? `｜<span class="text-danger">${API.escapeHtml(revNote)}</span>` : ''}</div>
                    <div class="mb-2"><strong>覆核人／時間：</strong>${API.escapeHtml(revUser || '-')}${revTime ? `｜<span class="font-monospace text-muted">${API.escapeHtml(revTime)}</span>` : ''}</div>
                    <div class="mb-1"><strong>SAP狀態/Note：</strong>${API.escapeHtml(sapSt)}${sapNote ? `｜<span class="text-primary">${API.escapeHtml(sapNote)}</span>` : ''}</div>
                    <div class="mb-1"><strong>操作人／時間：</strong>${API.escapeHtml(sapUser || '-')}${sapTime ? `｜<span class="font-monospace text-muted">${API.escapeHtml(sapTime)}</span>` : ''}</div>
                    ${r.remark ? `<div class="mt-2 text-muted"><strong>其他備註：</strong>${API.escapeHtml(r.remark)}</div>` : ''}
                </div>
            `,
            confirmButtonText: '關閉'
        });
    };

    function updateSelectedLabel() {
        const el = document.getElementById('expSelectedCountLabel');
        if (el) el.textContent = `已選 ${selectedExportIds.size} 筆明細`;
    }

    function syncDrugSummaryCheckboxes(container) {
        container.querySelectorAll('.exp-drug-chk').forEach(dChk => {
            const drugKey = dChk.getAttribute('data-drug-key') || '';
            const rowChks = Array.from(container.querySelectorAll(`.exp-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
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

    function rebuildFlowCheckboxes(rows) {
        const container = document.getElementById('expFlowCheckboxContainer');
        const flowBadge = document.getElementById('expFlowCountBadge');
        if (!container) return;

        const station = getCurrentStation();
        const flows = Array.from(new Set((rows || []).map(getFlowKey))).sort();
        if (flowBadge) flowBadge.textContent = `${flows.length} 個流向`;

        if (!flowSelectionCleared && !activeFlows.size) {
            const matched = station ? flows.filter(f => f.includes(station)) : flows;
            activeFlows = new Set(matched.length ? matched : flows);
        }

        if (!flows.length) {
            container.innerHTML = '<span class="text-muted small">查無流向</span>';
            return;
        }

        container.innerHTML = flows.map((fl, idx) => {
            const checked = activeFlows.has(fl) ? 'checked' : '';
            return `
                <div class="form-check form-check-inline m-0">
                    <input class="form-check-input exp-flow-chk" type="checkbox" id="expFlowChk_${idx}" value="${API.escapeHtml(fl)}" ${checked}>
                    <label class="form-check-label small" for="expFlowChk_${idx}">${API.escapeHtml(fl)}</label>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.exp-flow-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const v = chk.value;
                flowSelectionCleared = false;
                if (chk.checked) activeFlows.add(v);
                else activeFlows.delete(v);
                renderGroupedExport();
            });
        });
    }

    function getFilteredExportRows() {
        const kw = (document.getElementById('expDrugKeyword')?.value || '').trim().toUpperCase();
        const isCtrl = document.getElementById('expIsCtrl')?.value || '全部';
        const sapSt = document.getElementById('expSapStatus')?.value || '全部';

        return (exportRowsCache || []).filter(r => {
            if (flowSelectionCleared && activeFlows.size === 0) return false;
            if (activeFlows.size > 0 && !activeFlows.has(getFlowKey(r))) return false;
            if (isCtrl === '1' && Number(r.is_ctrl || 0) !== 1) return false;
            if (isCtrl === '0' && Number(r.is_ctrl || 0) === 1) return false;

            const stLabel = getSapLabel(r);
            if (sapSt !== '全部' && stLabel !== sapSt) return false;

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''} ${r.operator_name || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }
            return true;
        });
    }

    function renderDetailRowHtml(r, groupAttr = '', drugKeyAttr = '') {
        const voided = r.record_status === '已作廢';
        const canCheck = isSelectableRow(r);
        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayDate = formatNonTodayPrescribeDate(r);
        const dateHtml = nonTodayDate !== '-'
            ? `<span class="badge bg-info text-dark">${API.escapeHtml(nonTodayDate)}</span>`
            : '-';
        const detailBtnHtml = hasModifiedOrVoidRecord(r)
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1 ms-1" onclick="openExportDetailModal('${escapeJsSingleQuote(r.id)}')">詳細</button>`
            : '';

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td>${canCheck ? `<input type="checkbox" class="form-check-input exp-row-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(groupAttr)}" data-drug-key="${API.escapeHtml(drugKeyAttr)}" ${selectedExportIds.has(Number(r.id)) ? 'checked' : ''}>` : '-'}</td>
                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                <td class="font-monospace small">${API.escapeHtml(orderNo)}</td>
                <td class="font-monospace small">${API.escapeHtml(patientNo)}</td>
                <td class="font-monospace small">${dateHtml}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td>${formatExportReviewStatusNoteCell(r)}</td>
                <td>${formatExportReviewerUserTimeCell(r)}</td>
                <td>${formatExportSapStatusNoteCell(r)}</td>
                <td>${formatExportSapUserTimeCell(r)}</td>
                <td>
                    <span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                    ${detailBtnHtml}
                </td>
            </tr>
        `;
    }

    function renderDetailTableHeader() {
        return `
            <thead class="table-light">
                <tr>
                    <th style="width:36px;">選</th>
                    <th>時間（台灣）</th>
                    <th>領藥號/退藥號</th>
                    <th>病歷號</th>
                    <th>處方日期</th>
                    <th>藥品</th>
                    <th>數量</th>
                    <th>藥師</th>
                    <th>覆核狀態/Note</th>
                    <th>覆核人／時間</th>
                    <th>SAP狀態/Note</th>
                    <th>操作人／時間</th>
                    <th>紀錄狀態</th>
                </tr>
            </thead>
        `;
    }

    function bindGroupSelectionEvents(container) {
        container.querySelectorAll('.exp-toggle-detail-btn').forEach(btn => {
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

        container.querySelectorAll('.exp-drug-chk').forEach(dChk => {
            dChk.addEventListener('change', () => {
                const drugKey = dChk.getAttribute('data-drug-key') || '';
                const rowChks = Array.from(container.querySelectorAll(`.exp-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
                rowChks.forEach(rChk => {
                    rChk.checked = dChk.checked;
                    const id = Number(rChk.getAttribute('data-id'));
                    if (dChk.checked) selectedExportIds.add(id);
                    else selectedExportIds.delete(id);
                });
                syncDrugSummaryCheckboxes(container);
                updateSelectedLabel();
            });
        });

        container.querySelectorAll('.exp-row-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedExportIds.add(id);
                else selectedExportIds.delete(id);
                syncDrugSummaryCheckboxes(container);
                updateSelectedLabel();
            });
        });

        container.querySelectorAll('.exp-group-select-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.exp-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = true;
                    selectedExportIds.add(Number(chk.getAttribute('data-id')));
                });
                syncDrugSummaryCheckboxes(container);
                updateSelectedLabel();
            });
        });

        container.querySelectorAll('.exp-group-deselect-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.exp-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = false;
                    selectedExportIds.delete(Number(chk.getAttribute('data-id')));
                });
                syncDrugSummaryCheckboxes(container);
                updateSelectedLabel();
            });
        });

        syncDrugSummaryCheckboxes(container);
    }

    function renderFlowModeHtml(rows) {
        const groups = new Map();
        rows.forEach(r => {
            const key = getFlowKey(r);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(r);
        });

        let groupIdx = 0;
        let html = '';

        groups.forEach((list, flowTitle) => {
            groupIdx += 1;
            const grpToken = `flow_${groupIdx}`;

            const drugMap = new Map();
            list.forEach(r => {
                const invKey = String(r.inv_code || '').trim().toUpperCase() || '(無藥品代碼)';
                if (!drugMap.has(invKey)) {
                    drugMap.set(invKey, {
                        inv_code: String(r.inv_code || '').trim() || '-',
                        price_code: String(r.price_code || '').trim() || '-',
                        drug_name: String(r.drug_name || '').trim() || '',
                        items: []
                    });
                }
                drugMap.get(invKey).items.push(r);
            });

            const sortedDrugs = Array.from(drugMap.values()).sort(compareDrugCode);

            const collapsedDrugRowsHtml = sortedDrugs.map((dg, dIdx) => {
                const sortedItems = [...dg.items].sort((a, b) =>
                    toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at))
                );
                const drugQtySum = sortedItems
                    .filter(x => x.record_status !== '已作廢')
                    .reduce((acc, x) => acc + Number(x.quantity || 0), 0);
                const detailRowId = `expDrugDetailRow_${groupIdx}_${dIdx}`;
                const drugKey = `${grpToken}__${dg.inv_code}`;
                const hasSelectable = sortedItems.some(isSelectableRow);

                return `
                    <tr class="bg-white">
                        <td>${hasSelectable ? `<input type="checkbox" class="form-check-input exp-drug-chk" data-drug-key="${API.escapeHtml(drugKey)}">` : '-'}</td>
                        <td><span class="badge bg-light text-dark border">${sortedItems.length} 筆</span></td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(dg.inv_code)}</td>
                        <td class="font-monospace small">${API.escapeHtml(dg.price_code)}</td>
                        <td class="text-start fw-bold">${API.escapeHtml(dg.drug_name)}</td>
                        <td class="fw-bold text-primary">${drugQtySum}</td>
                        <td>
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 exp-toggle-detail-btn" data-target-id="${API.escapeHtml(detailRowId)}" data-count="${sortedItems.length}">
                                展開明細 (${sortedItems.length})
                            </button>
                        </td>
                    </tr>
                    <tr class="hidden bg-light" id="${API.escapeHtml(detailRowId)}">
                        <td colspan="7" class="p-2">
                            <div class="table-responsive">
                                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 bg-white">
                                    ${renderDetailTableHeader()}
                                    <tbody>
                                        ${sortedItems.map(r => renderDetailRowHtml(r, grpToken, drugKey)).join('')}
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
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 exp-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此段</button>
                            <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 exp-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取此段</button>
                        </div>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th style="width:36px;">選</th>
                                    <th style="width:9%;">筆數</th>
                                    <th style="width:14%;">藥品代碼</th>
                                    <th style="width:14%;">批價代碼</th>
                                    <th class="text-start">藥品名稱</th>
                                    <th style="width:13%;">數量加總</th>
                                    <th style="width:15%;">明細展開</th>
                                </tr>
                            </thead>
                            <tbody>${collapsedDrugRowsHtml}</tbody>
                        </table>
                    </div>
                </div>
            `;
        });

        return html;
    }

    function renderTimeModeHtml(rows) {
        const sorted = [...rows].sort((a, b) =>
            toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at))
        );

        const dateBuckets = new Map();
        sorted.forEach(r => {
            const dKey = toTaipeiTimeStr(r.created_at).substring(0, 10) || '未標示日期';
            if (!dateBuckets.has(dKey)) dateBuckets.set(dKey, []);
            dateBuckets.get(dKey).push(r);
        });

        let idx = 0;
        let html = '';
        dateBuckets.forEach((list, dateLabel) => {
            idx += 1;
            const grpToken = `time_${idx}`;
            html += `
                <div class="card mb-3 border-primary">
                    <div class="card-header bg-primary bg-opacity-10 d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                        <div>
                            <strong class="text-primary me-2">🕒 ${API.escapeHtml(dateLabel)}</strong>
                            <span class="small fw-bold">共 ${list.length} 筆</span>
                        </div>
                        <div class="d-flex gap-1">
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 exp-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此段</button>
                            <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 exp-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取此段</button>
                        </div>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                            ${renderDetailTableHeader()}
                            <tbody>
                                ${list.map(r => renderDetailRowHtml(r, grpToken, '')).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
        });

        return html;
    }

    function renderGroupedExport() {
        const container = document.getElementById('expGroupedContainer');
        const totalBadge = document.getElementById('expPageTotalBadge');
        if (!container) return;

        const rows = getFilteredExportRows();
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        if (!rows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的調撥明細</div>';
            updateSelectedLabel();
            return;
        }

        container.innerHTML = exportDisplayMode === 'time'
            ? renderTimeModeHtml(rows)
            : renderFlowModeHtml(rows);

        bindGroupSelectionEvents(container);
        updateSelectedLabel();
    }

    async function fetchExportSummary() {
        if (isExportLoading) return;
        const startDate = document.getElementById('expStartDate')?.value || getTaipeiTodayStr();
        const endDate = document.getElementById('expEndDate')?.value || getTaipeiTodayStr();
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        const isCtrl = document.getElementById('expIsCtrl')?.value || '全部';

        const persp = document.getElementById('expPerspectiveLabel');
        const st = getCurrentStation();
        if (persp) persp.textContent = `目前視角：${st || '全部單位'}`;

        isExportLoading = true;
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl
            });
            exportRowsCache = Array.isArray(rows) ? rows : [];
            const validIdSet = new Set(
                exportRowsCache
                    .filter(isSelectableRow)
                    .map(r => Number(r.id))
            );
            selectedExportIds = new Set(Array.from(selectedExportIds).filter(id => validIdSet.has(id)));
            rebuildFlowCheckboxes(exportRowsCache);
            renderGroupedExport();
        } catch (err) {
            console.warn('查詢調撥明細失敗:', err);
        } finally {
            isExportLoading = false;
        }
    }

    function downloadExportCsv() {
        const rows = getFilteredExportRows();
        if (!rows.length) {
            Swal.fire('無資料', '目前沒有可匯出的明細', 'info');
            return;
        }
        const headers = [
            '時間（台灣）', '撥出單位', '撥入單位', '領藥號/退藥號', '病歷號', '處方日期',
            '藥品代碼', '藥品名稱', '數量', '藥師',
            '覆核狀態', '覆核 Note', '覆核人', '覆核時間',
            'SAP 狀態', 'SAP Note', 'SAP 操作人', 'SAP 時間',
            '紀錄狀態'
        ];
        const lines = [headers.join(',')].concat(rows.map(r => {
            const voided = r.record_status === '已作廢';
            return [
                toTaipeiTimeStr(r.created_at),
                r.out_dept || '',
                r.in_dept || '',
                formatOrderNo(r),
                formatPatientNo(r),
                formatNonTodayPrescribeDate(r),
                r.inv_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                r.operator_name || '',
                getReviewLabel(r),
                voided ? '' : (r.review_reason || ''),
                voided ? '' : (r.reviewed_by_name || r.reviewed_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.reviewed_at || ''),
                getSapLabel(r),
                voided ? '' : (r.sap_reason || ''),
                voided ? '' : (r.sap_updated_by_name || r.sap_updated_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.sap_updated_at || ''),
                r.record_status || '正常'
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
        }));

        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `調撥明細_${getTaipeiTodayStr()}.csv`;
        a.click();
    }

    function setExportModeButtons(mode) {
        exportDisplayMode = mode === 'time' ? 'time' : 'flow';
        const flowBtn = document.getElementById('expModeFlowBtn');
        const timeBtn = document.getElementById('expModeTimeBtn');
        if (flowBtn && timeBtn) {
            if (exportDisplayMode === 'time') {
                timeBtn.className = 'btn btn-primary active fw-bold';
                flowBtn.className = 'btn btn-outline-primary fw-bold';
            } else {
                flowBtn.className = 'btn btn-primary active fw-bold';
                timeBtn.className = 'btn btn-outline-primary fw-bold';
            }
        }
        renderGroupedExport();
    }

    window.initExportSummaryView = function () {
        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('expStartDate');
        const eEl = document.getElementById('expEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;
        activeFlows.clear();
        flowSelectionCleared = false;
        selectedExportIds.clear();
        fetchExportSummary();
    };

    window.initExportSummaryModule = function () {
        document.getElementById('expModeFlowBtn')?.addEventListener('click', () => setExportModeButtons('flow'));
        document.getElementById('expModeTimeBtn')?.addEventListener('click', () => setExportModeButtons('time'));

        document.getElementById('expSearchBtn')?.addEventListener('click', fetchExportSummary);
        document.getElementById('expTodayBtn')?.addEventListener('click', () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('expStartDate');
            const eEl = document.getElementById('expEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            fetchExportSummary();
        });
        document.getElementById('expDownloadCsvBtn')?.addEventListener('click', downloadExportCsv);

        document.getElementById('expDrugKeyword')?.addEventListener('input', renderGroupedExport);
        ['expIsCtrl', 'expSapStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderGroupedExport);
        });

        document.getElementById('expFlowDefaultBtn')?.addEventListener('click', () => {
            activeFlows.clear();
            flowSelectionCleared = false;
            rebuildFlowCheckboxes(exportRowsCache);
            renderGroupedExport();
        });

        document.getElementById('expFlowSelectAllBtn')?.addEventListener('click', () => {
            flowSelectionCleared = false;
            activeFlows = new Set(exportRowsCache.map(getFlowKey));
            document.querySelectorAll('.exp-flow-chk').forEach(c => { c.checked = true; });
            renderGroupedExport();
        });

        document.getElementById('expFlowClearAllBtn')?.addEventListener('click', () => {
            flowSelectionCleared = true;
            activeFlows.clear();
            document.querySelectorAll('.exp-flow-chk').forEach(c => { c.checked = false; });
            renderGroupedExport();
        });

        document.getElementById('expBatchVoidBtn')?.addEventListener('click', async () => {
            if (isBatchVoiding) return;
            const ids = Array.from(selectedExportIds).filter(id => {
                const r = exportRowsCache.find(item => Number(item.id) === Number(id));
                return isSelectableRow(r);
            });
            if (!ids.length) {
                await Swal.fire('請先勾選', '請勾選可作廢的調撥明細（已作廢或已有覆核／SAP 狀態不可作廢）', 'warning');
                return;
            }
            const reason = (document.getElementById('expBatchVoidReasonInput')?.value || '').trim();
            if (!reason) {
                await Swal.fire('缺少作廢理由', '作廢理由不可空白', 'warning');
                document.getElementById('expBatchVoidReasonInput')?.focus();
                return;
            }

            const voidBtn = document.getElementById('expBatchVoidBtn');
            isBatchVoiding = true;
            if (voidBtn) voidBtn.disabled = true;
            try {
                for (const id of ids) {
                    await API.post('updateTransactionStatus', {
                        id,
                        mode: 'void',
                        reason,
                        operator_id: window.currentUser?.empId || '',
                        operator_name: window.currentUser?.name || ''
                    });
                }
                selectedExportIds.clear();
                await fetchExportSummary();
                await Swal.fire({ icon: 'success', title: '批次作廢完成', timer: 1200, showConfirmButton: false });
            } catch (err) {
                await Swal.fire('批次作廢失敗', err.message || '批次作廢失敗', 'error');
            } finally {
                isBatchVoiding = false;
                if (voidBtn) voidBtn.disabled = false;
            }
        });
    };
})();
