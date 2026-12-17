// js/loss_list.js
(function () {
    let lossRowsCache = [];
    let lossSnapshotMap = new Map();
    let selectedLossIds = new Set();
    let showZeroOffsetItems = false;
    let isLossLoading = false;
    let isLossBatchUpdating = false;

    function compareDrugCode(a, b) {
        const codeA = String(a?.inv_code || a?.drug_code || a?.price_code || '').trim().toUpperCase();
        const codeB = String(b?.inv_code || b?.drug_code || b?.price_code || '').trim().toUpperCase();
        return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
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

    function isLossListRecord(r) {
        const outD = String(r?.out_dept || '').trim();
        const inD = String(r?.in_dept || '').trim();
        return outD.includes('虧損清單') || inD.includes('虧損清單');
    }

    // SAP 狀態僅認「已入SAP」、「未入SAP」；其餘皆為「待處理」
    function getLossStatusNormalized(r) {
        if (r && r.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status ?? '').trim();
        if (raw === '已入SAP' || raw === '未入SAP') return raw;
        return '待處理';
    }

    function formatLossReviewStatusNoteCell(r) {
        if (r && r.record_status === '已作廢') {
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

    function formatLossReviewerUserTimeCell(r) {
        if (!r || r.record_status === '已作廢') return '<span class="text-muted">-</span>';
        const rawSt = String(r?.review_status ?? '').trim();
        if (rawSt !== '已覆核' && rawSt !== '異常') return '<span class="text-muted">-</span>';
        const opName = String(r?.reviewed_by_name || r?.reviewed_by_id || '').trim();
        const opTime = toTaipeiTimeStr(r?.reviewed_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function formatLossSapStatusNoteCell(r) {
        if (r && r.record_status === '已作廢') {
            return '<span class="badge bg-secondary">已作廢</span>';
        }
        const st = getLossStatusNormalized(r);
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

    function formatLossSapUserTimeCell(r) {
        if (!r || r.record_status === '已作廢') return '<span class="text-muted">-</span>';
        const st = getLossStatusNormalized(r);
        if (st !== '已入SAP' && st !== '未入SAP') return '<span class="text-muted">-</span>';
        const opName = String(r?.sap_updated_by_name || r?.sap_updated_by_id || '').trim();
        const opTime = toTaipeiTimeStr(r?.sap_updated_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function buildSnapshotEntry(r) {
        return {
            record_status: String(r?.record_status || '正常').trim(),
            quantity: Number(r?.quantity ?? 0),
            sap_status: getLossStatusNormalized(r)
        };
    }

    function rebuildSnapshotMap(rows) {
        const nextMap = new Map();
        (rows || []).forEach(r => {
            if (r && r.id !== undefined && r.id !== null) {
                nextMap.set(Number(r.id), buildSnapshotEntry(r));
            }
        });
        lossSnapshotMap = nextMap;
    }

    function matchesLossStatusFilter(r, filterVal) {
        const selected = String(filterVal || '全部').trim();
        if (selected === '全部') return true;
        return getLossStatusNormalized(r) === selected;
    }

    function getDeptPair(r) {
        const outDept = String(r?.out_dept || '').trim() || '-';
        const inDept = String(r?.in_dept || '').trim() || '-';
        return { outDept, inDept };
    }

    function getFlowKey(r) {
        const { outDept, inDept } = getDeptPair(r);
        return `${outDept} ➔ ${inDept}`;
    }

    function getDrugIdentityKey(r) {
        const inv = String(r?.inv_code || '').trim().toUpperCase();
        const pc = String(r?.price_code || '').trim().toUpperCase();
        const name = String(r?.drug_name || '').trim().toUpperCase();
        return inv || pc || name || '(無藥品代碼)';
    }

    function getUndirectedPairKey(outDept, inDept) {
        const a = String(outDept || '-').trim();
        const b = String(inDept || '-').trim();
        return a.localeCompare(b, 'zh-Hant') <= 0 ? `${a}|||${b}` : `${b}|||${a}`;
    }

    function updateLossSelectedLabel() {
        const el = document.getElementById('lossSelectedCountLabel');
        if (el) el.textContent = `已選 ${selectedLossIds.size} 筆明細`;
    }

    function syncLossActionButtonsLabel() {
        const doneBtn = document.getElementById('lossBatchMarkDoneBtn');
        const skipBtn = document.getElementById('lossBatchMarkSkipBtn');
        const clearBtn = document.getElementById('lossBatchClearBtn');
        if (doneBtn) doneBtn.textContent = '標記已入SAP';
        if (skipBtn) skipBtn.textContent = '標記未入SAP';
        if (clearBtn) clearBtn.textContent = '退回待處理';
    }

    function ensureLossZeroOffsetToggleControl() {
        let toggleBtn = document.getElementById('lossToggleZeroOffsetBtn');
        if (!toggleBtn) {
            const manageControls = document.getElementById('lossManageControls');
            if (manageControls) {
                toggleBtn = document.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.id = 'lossToggleZeroOffsetBtn';
                manageControls.prepend(toggleBtn);
            }
        }
        if (toggleBtn) {
            toggleBtn.className = showZeroOffsetItems
                ? 'btn btn-sm btn-dark fw-bold'
                : 'btn btn-sm btn-outline-dark fw-bold';
            toggleBtn.textContent = showZeroOffsetItems ? '隱藏已抵銷為 0' : '顯示已抵銷為 0';
            if (toggleBtn.dataset.boundZero !== '1') {
                toggleBtn.dataset.boundZero = '1';
                toggleBtn.addEventListener('click', () => {
                    showZeroOffsetItems = !showZeroOffsetItems;
                    renderLossGroupedView();
                });
            }
        }
    }

    function syncLossDrugSummaryCheckboxes(container) {
        container.querySelectorAll('.loss-drug-chk').forEach(dChk => {
            const drugKey = dChk.getAttribute('data-drug-key') || '';
            const rowChks = Array.from(container.querySelectorAll(`.loss-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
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

    function rebuildLossFlowOptions(rows) {
        const sel = document.getElementById('lossFlowFilter');
        const badge = document.getElementById('lossFlowCountBadge');
        if (!sel) return;

        const prevVal = sel.value || '全部';
        const flows = Array.from(new Set((rows || []).map(getFlowKey))).sort();
        if (badge) badge.textContent = `${flows.length} 個流向`;

        sel.innerHTML = '<option value="全部">全部流向</option>' +
            flows.map(f => `<option value="${API.escapeHtml(f)}">${API.escapeHtml(f)}</option>`).join('');

        if (flows.includes(prevVal)) sel.value = prevVal;
    }

    function getBaseActiveLossRows() {
        const kw = (document.getElementById('lossDrugKeyword')?.value || '').trim().toUpperCase();
        return (lossRowsCache || []).filter(r => {
            if (!r || r.record_status === '已作廢') return false;
            if (!isLossListRecord(r)) return false;
            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }
            return true;
        });
    }

    function buildOffsetSummaryEntries(baseRows, statusFilter, flowFilter) {
        const normalizedFilter = String(statusFilter || '全部').trim();
        const buckets = new Map();

        (baseRows || []).forEach(r => {
            const { outDept, inDept } = getDeptPair(r);
            const drugKey = getDrugIdentityKey(r);
            const pairKey = getUndirectedPairKey(outDept, inDept);
            const statusScope = normalizedFilter === '全部' ? 'ALL' : getLossStatusNormalized(r);
            const bucketKey = `${pairKey}##${drugKey}##${statusScope}`;

            if (!buckets.has(bucketKey)) {
                const parts = pairKey.split('|||');
                buckets.set(bucketKey, {
                    bucketKey,
                    pairKey,
                    deptA: parts[0],
                    deptB: parts[1],
                    drugKey,
                    inv_code: String(r.inv_code || '').trim() || '-',
                    price_code: String(r.price_code || '').trim() || '',
                    drug_name: String(r.drug_name || '').trim() || '',
                    statusScope,
                    forwardItems: [],
                    reverseItems: []
                });
            }

            const entry = buckets.get(bucketKey);
            if (!entry.drug_name && r.drug_name) entry.drug_name = String(r.drug_name).trim();
            if (!entry.price_code && r.price_code) entry.price_code = String(r.price_code).trim();

            if (outDept === entry.deptA && inDept === entry.deptB) {
                entry.forwardItems.push(r);
            } else {
                entry.reverseItems.push(r);
            }
        });

        const results = [];
        buckets.forEach(entry => {
            const forwardSum = entry.forwardItems.reduce((acc, x) => acc + Math.abs(Number(x.quantity || 0)), 0);
            const reverseSum = entry.reverseItems.reduce((acc, x) => acc + Math.abs(Number(x.quantity || 0)), 0);
            const diffQty = forwardSum - reverseSum;

            let displayFlow = `${entry.deptA} ➔ ${entry.deptB}`;
            let remainingQty = 0;

            if (diffQty > 0) {
                displayFlow = `${entry.deptA} ➔ ${entry.deptB}`;
                remainingQty = diffQty;
            } else if (diffQty < 0) {
                displayFlow = `${entry.deptB} ➔ ${entry.deptA}`;
                remainingQty = Math.abs(diffQty);
            } else {
                displayFlow = `${entry.deptA} ⇄ ${entry.deptB}`;
                remainingQty = 0;
            }

            const allCombinedItems = [...entry.forwardItems, ...entry.reverseItems];

            if (normalizedFilter !== '全部') {
                const primarySideItems = diffQty >= 0 ? entry.forwardItems : entry.reverseItems;
                const candidateItems = primarySideItems.length ? primarySideItems : allCombinedItems;
                if (!candidateItems.some(it => matchesLossStatusFilter(it, normalizedFilter))) {
                    return;
                }
            }

            if (remainingQty === 0 && !showZeroOffsetItems) {
                return;
            }

            if (flowFilter && flowFilter !== '全部') {
                const matchDisplay = displayFlow === flowFilter;
                const matchAnyItemFlow = allCombinedItems.some(it => getFlowKey(it) === flowFilter);
                if (!matchDisplay && !matchAnyItemFlow) {
                    return;
                }
            }

            results.push({
                ...entry,
                displayFlow,
                forwardSum,
                reverseSum,
                remainingQty,
                isZeroOffset: remainingQty === 0,
                allCombinedItems
            });
        });

        return results;
    }

    function renderLossGroupedView() {
        ensureLossZeroOffsetToggleControl();
        syncLossActionButtonsLabel();
        const container = document.getElementById('lossGroupedContainer');
        const totalBadge = document.getElementById('lossPageTotalBadge');
        if (!container) return;

        const flowFilter = document.getElementById('lossFlowFilter')?.value || '全部';
        const statusFilter = document.getElementById('lossStatusFilter')?.value || '待處理';
        const baseRows = getBaseActiveLossRows();
        const entries = buildOffsetSummaryEntries(baseRows, statusFilter, flowFilter);

        const totalRawCount = entries.reduce((sum, e) => sum + e.allCombinedItems.length, 0);
        if (totalBadge) totalBadge.textContent = `共 ${totalRawCount} 筆（${entries.length} 項抵銷列）`;

        if (!entries.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的虧損清單紀錄</div>';
            updateLossSelectedLabel();
            return;
        }

        const groups = new Map();
        entries.forEach(e => {
            if (!groups.has(e.displayFlow)) groups.set(e.displayFlow, []);
            groups.get(e.displayFlow).push(e);
        });

        let grpIdx = 0;
        let html = '';

        groups.forEach((list, flowTitle) => {
            grpIdx += 1;
            const grpToken = `loss_grp_${grpIdx}`;
            const sortedEntries = [...list].sort(compareDrugCode);
            const flowGroupRawCount = sortedEntries.reduce((s, x) => s + x.allCombinedItems.length, 0);

            const drugRowsHtml = sortedEntries.map((dg, dIdx) => {
                const sortedCombined = [...dg.allCombinedItems].sort((a, b) => {
                    const tCmp = toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at));
                    if (tCmp !== 0) return tCmp;
                    return Number(b.id || 0) - Number(a.id || 0);
                });

                const detailRowId = `lossDrugDetailRow_${grpIdx}_${dIdx}`;
                const drugKey = `${grpToken}__${dg.bucketKey}`;
                const qtyDisplay = dg.isZeroOffset
                    ? `<span class="badge bg-secondary">0（已抵銷）</span>`
                    : `<span class="fw-bold text-primary">${dg.remainingQty}</span>`;

                const offsetNote = (dg.forwardItems.length && dg.reverseItems.length)
                    ? `<div class="small text-muted">${API.escapeHtml(dg.deptA)}➔${API.escapeHtml(dg.deptB)} (${dg.forwardSum}) vs ${API.escapeHtml(dg.deptB)}➔${API.escapeHtml(dg.deptA)} (${dg.reverseSum})</div>`
                    : '';

                return `
                    <tr class="bg-white ${dg.isZeroOffset ? 'table-light text-muted' : ''}">
                        <td><input type="checkbox" class="form-check-input loss-drug-chk" data-drug-key="${API.escapeHtml(drugKey)}"></td>
                        <td><span class="badge bg-light text-dark border">${sortedCombined.length} 筆</span></td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(dg.inv_code)}</td>
                        <td class="text-start">
                            <div class="fw-bold">${API.escapeHtml(dg.drug_name)}</div>
                            ${offsetNote}
                        </td>
                        <td>${qtyDisplay}</td>
                        <td>
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 loss-toggle-detail-btn" data-target-id="${API.escapeHtml(detailRowId)}" data-count="${sortedCombined.length}">
                                展開明細 (${sortedCombined.length})
                            </button>
                        </td>
                    </tr>
                    <tr class="hidden bg-light" id="${API.escapeHtml(detailRowId)}">
                        <td colspan="6" class="p-2">
                            <div class="mb-2 px-2 py-1 bg-white border rounded small d-flex flex-wrap justify-content-between align-items-center gap-2">
                                <div>
                                    <strong>雙向抵銷明細：</strong>
                                    <span class="text-primary fw-bold">${API.escapeHtml(dg.deptA)} ➔ ${API.escapeHtml(dg.deptB)}</span>（${dg.forwardItems.length} 筆，小計 ${dg.forwardSum}）
                                    <span class="mx-1">|</span>
                                    <span class="text-danger fw-bold">${API.escapeHtml(dg.deptB)} ➔ ${API.escapeHtml(dg.deptA)}</span>（${dg.reverseItems.length} 筆，小計 ${dg.reverseSum}）
                                </div>
                                <div>
                                    <strong>抵銷剩餘：</strong>
                                    <span class="badge bg-primary">${API.escapeHtml(dg.displayFlow)}：${dg.remainingQty}</span>
                                </div>
                            </div>
                            <div class="table-responsive">
                                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 bg-white">
                                    <thead class="table-light">
                                        <tr>
                                            <th style="width:36px;">選</th>
                                            <th>時間（台灣）</th>
                                            <th>流向（撥出 ➔ 撥入）</th>
                                            <th>藥品代碼</th>
                                            <th class="text-start">藥品名稱</th>
                                            <th>數量</th>
                                            <th>藥師</th>
                                            <th>覆核狀態/Note</th>
                                            <th>覆核人／時間</th>
                                            <th>SAP狀態/Note</th>
                                            <th>操作人／時間</th>
                                            <th>調撥備註</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${sortedCombined.map(r => `
                                            <tr>
                                                <td><input type="checkbox" class="form-check-input loss-row-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(grpToken)}" data-drug-key="${API.escapeHtml(drugKey)}" ${selectedLossIds.has(Number(r.id)) ? 'checked' : ''}></td>
                                                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                                                <td class="small fw-bold">${API.escapeHtml(getFlowKey(r))}</td>
                                                <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code || '')}</td>
                                                <td class="text-start">${API.escapeHtml(r.drug_name || '')}</td>
                                                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                                                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                                                <td>${formatLossReviewStatusNoteCell(r)}</td>
                                                <td>${formatLossReviewerUserTimeCell(r)}</td>
                                                <td>${formatLossSapStatusNoteCell(r)}</td>
                                                <td>${formatLossSapUserTimeCell(r)}</td>
                                                <td class="text-start small">${API.escapeHtml(r.remark || '-')}</td>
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
                            <span class="small fw-bold">共 ${flowGroupRawCount} 筆原始紀錄（${sortedEntries.length} 項）</span>
                        </div>
                        <div class="d-flex gap-1">
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 loss-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此段</button>
                            <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 loss-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取此段</button>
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
                                    <th style="width:15%;">抵銷後數量</th>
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

        container.querySelectorAll('.loss-toggle-detail-btn').forEach(btn => {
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

        container.querySelectorAll('.loss-drug-chk').forEach(dChk => {
            dChk.addEventListener('change', () => {
                const drugKey = dChk.getAttribute('data-drug-key') || '';
                const rowChks = Array.from(container.querySelectorAll(`.loss-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
                rowChks.forEach(rChk => {
                    rChk.checked = dChk.checked;
                    const id = Number(rChk.getAttribute('data-id'));
                    if (dChk.checked) selectedLossIds.add(id);
                    else selectedLossIds.delete(id);
                });
                syncLossDrugSummaryCheckboxes(container);
                updateLossSelectedLabel();
            });
        });

        container.querySelectorAll('.loss-row-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedLossIds.add(id);
                else selectedLossIds.delete(id);
                syncLossDrugSummaryCheckboxes(container);
                updateLossSelectedLabel();
            });
        });

        container.querySelectorAll('.loss-group-select-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.loss-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = true;
                    selectedLossIds.add(Number(chk.getAttribute('data-id')));
                });
                syncLossDrugSummaryCheckboxes(container);
                updateLossSelectedLabel();
            });
        });

        container.querySelectorAll('.loss-group-deselect-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.loss-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = false;
                    selectedLossIds.delete(Number(chk.getAttribute('data-id')));
                });
                syncLossDrugSummaryCheckboxes(container);
                updateLossSelectedLabel();
            });
        });

        syncLossDrugSummaryCheckboxes(container);
        updateLossSelectedLabel();
    }

    async function fetchLossList({ keepSelection = false } = {}) {
        if (isLossLoading) return;
        const startDate = document.getElementById('lossStartDate')?.value || '';
        const endDate = document.getElementById('lossEndDate')?.value || '';
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        isLossLoading = true;
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '全部'
            });
            const allList = Array.isArray(rows) ? rows : [];
            rebuildSnapshotMap(allList);

            const lossRows = allList.filter(isLossListRecord);
            lossRowsCache = lossRows;

            if (keepSelection) {
                const validIds = new Set(
                    lossRowsCache
                        .filter(r => r.record_status !== '已作廢')
                        .map(r => Number(r.id))
                );
                selectedLossIds = new Set(Array.from(selectedLossIds).filter(id => validIds.has(id)));
            } else {
                selectedLossIds.clear();
            }

            rebuildLossFlowOptions(lossRows.filter(r => r.record_status !== '已作廢'));
            renderLossGroupedView();
        } catch (err) {
            console.warn('查詢虧損清單失敗:', err);
        } finally {
            isLossLoading = false;
        }
    }

    async function batchUpdateLossSapStatus(sapStatus) {
        if (isLossBatchUpdating) return;
        const ids = Array.from(selectedLossIds);
        if (!ids.length) {
            await Swal.fire('請先勾選', '請先勾選要更新 SAP 狀態的明細', 'warning');
            return;
        }
        const reason = sapStatus ? (document.getElementById('lossBatchReasonInput')?.value || '').trim() : '';

        isLossBatchUpdating = true;
        try {
            await API.post('updateTransactionSapStatus', {
                ids,
                sap_status: sapStatus,
                sap_reason: reason,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            selectedLossIds.clear();
            await fetchLossList({ keepSelection: false });
            await Swal.fire({
                icon: 'success',
                title: sapStatus ? `已更新為「${sapStatus}」` : '已退回待處理',
                timer: 1200,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新 SAP 狀態', 'error');
        } finally {
            isLossBatchUpdating = false;
        }
    }

    function downloadLossCsv() {
        const flowFilter = document.getElementById('lossFlowFilter')?.value || '全部';
        const statusFilter = document.getElementById('lossStatusFilter')?.value || '待處理';
        const entries = buildOffsetSummaryEntries(getBaseActiveLossRows(), statusFilter, flowFilter);
        const flatRows = entries.flatMap(e => e.allCombinedItems);
        window.exportSapSummaryCsv?.(flatRows);
    }

    window.initLossListView = async function () {
        syncLossActionButtonsLabel();
        await fetchLossList({ keepSelection: false });
    };

    document.addEventListener('DOMContentLoaded', () => {
        ensureLossZeroOffsetToggleControl();
        syncLossActionButtonsLabel();
        document.getElementById('lossSearchBtn')?.addEventListener('click', () => fetchLossList({ keepSelection: false }));
        document.getElementById('lossTodayBtn')?.addEventListener('click', () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('lossStartDate');
            const eEl = document.getElementById('lossEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            fetchLossList({ keepSelection: false });
        });
        document.getElementById('lossDownloadCsvBtn')?.addEventListener('click', downloadLossCsv);

        document.getElementById('lossDrugKeyword')?.addEventListener('input', renderLossGroupedView);
        ['lossFlowFilter', 'lossStatusFilter'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderLossGroupedView);
        });

        document.getElementById('lossSelectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.loss-row-chk').forEach(c => {
                c.checked = true;
                selectedLossIds.add(Number(c.getAttribute('data-id')));
            });
            const container = document.getElementById('lossGroupedContainer');
            if (container) syncLossDrugSummaryCheckboxes(container);
            updateLossSelectedLabel();
        });
        document.getElementById('lossDeselectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.loss-row-chk').forEach(c => { c.checked = false; });
            selectedLossIds.clear();
            const container = document.getElementById('lossGroupedContainer');
            if (container) syncLossDrugSummaryCheckboxes(container);
            updateLossSelectedLabel();
        });

        document.getElementById('lossBatchMarkDoneBtn')?.addEventListener('click', () => batchUpdateLossSapStatus('已入SAP'));
        document.getElementById('lossBatchMarkSkipBtn')?.addEventListener('click', () => batchUpdateLossSapStatus('未入SAP'));
        document.getElementById('lossBatchClearBtn')?.addEventListener('click', () => batchUpdateLossSapStatus(''));
    });
})();
