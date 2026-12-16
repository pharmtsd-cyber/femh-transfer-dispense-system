// js/sap_summary.js
(function () {
    let sapRowsCache = [];
    let sapSnapshotMap = new Map();
    let selectedSapIds = new Set();
    let showZeroOffsetItems = false;
    let isSapLoading = false;
    let isSapBatchUpdating = false;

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

    function formatSapAuditHtml(r) {
        const st = getSapStatusNormalized(r);
        if (st === '待處理' || st === '已作廢') return '<span class="text-muted">-</span>';
        const opName = String(r?.sap_updated_by_name || r?.sap_updated_by_id || '').trim();
        const opTime = toTaipeiTimeStr(r?.sap_updated_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function isCtrlTransferRecord(r) {
        if (Number(r?.is_ctrl || 0) === 1) return true;
        const act = String(r?.action_type || '').trim();
        return act.includes('藥庫批次調撥') || act.includes('藥庫調撥');
    }

    function getSapStatusNormalized(r) {
        if (r && r.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status || '').trim();
        if (!raw || raw === '待處理') return '待處理';
        return raw;
    }

    function buildSnapshotEntry(r) {
        return {
            record_status: String(r?.record_status || '正常').trim(),
            quantity: Number(r?.quantity ?? 0),
            sap_status: getSapStatusNormalized(r)
        };
    }

    function rebuildSnapshotMap(rows) {
        const nextMap = new Map();
        (rows || []).forEach(r => {
            if (r && r.id !== undefined && r.id !== null) {
                nextMap.set(Number(r.id), buildSnapshotEntry(r));
            }
        });
        sapSnapshotMap = nextMap;
    }

    function matchesSapStatusFilter(r, filterVal) {
        const selected = String(filterVal || '全部').trim();
        if (selected === '全部') return true;
        const cur = getSapStatusNormalized(r);
        if (selected === '待處理') return cur === '待處理';
        return cur === selected;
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

    function updateSapSelectedLabel() {
        const el = document.getElementById('sapSelectedCountLabel');
        if (el) el.textContent = `已選 ${selectedSapIds.size} 筆明細`;
    }

    function ensureZeroOffsetToggleControl() {
        let toggleBtn = document.getElementById('sapToggleZeroOffsetBtn');
        if (!toggleBtn) {
            const manageControls = document.getElementById('sapManageControls');
            if (manageControls) {
                toggleBtn = document.createElement('button');
                toggleBtn.type = 'button';
                toggleBtn.id = 'sapToggleZeroOffsetBtn';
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
                    renderSapGroupedView();
                });
            }
        }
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

    function getBaseActiveNonCtrlRows() {
        const kw = (document.getElementById('sapDrugKeyword')?.value || '').trim().toUpperCase();
        return (sapRowsCache || []).filter(r => {
            if (!r || r.record_status === '已作廢') return false;
            if (isCtrlTransferRecord(r)) return false;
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
            const statusScope = normalizedFilter === '全部' ? 'ALL' : getSapStatusNormalized(r);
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
                if (!candidateItems.some(it => matchesSapStatusFilter(it, normalizedFilter))) {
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
        ensureZeroOffsetToggleControl();
        const container = document.getElementById('sapGroupedContainer');
        const totalBadge = document.getElementById('sapPageTotalBadge');
        if (!container) return;

        const flowFilter = document.getElementById('sapFlowFilter')?.value || '全部';
        const statusFilter = document.getElementById('sapStatusFilter')?.value || '待處理';
        const baseRows = getBaseActiveNonCtrlRows();
        const entries = buildOffsetSummaryEntries(baseRows, statusFilter, flowFilter);

        const totalRawCount = entries.reduce((sum, e) => sum + e.allCombinedItems.length, 0);
        if (totalBadge) totalBadge.textContent = `共 ${totalRawCount} 筆（${entries.length} 項抵銷列）`;

        if (!entries.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的非管制藥調撥紀錄</div>';
            updateSapSelectedLabel();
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
            const grpToken = `sap_grp_${grpIdx}`;
            const sortedEntries = [...list].sort(compareDrugCode);
            const flowGroupRawCount = sortedEntries.reduce((s, x) => s + x.allCombinedItems.length, 0);

            const drugRowsHtml = sortedEntries.map((dg, dIdx) => {
                const sortedCombined = [...dg.allCombinedItems].sort((a, b) => {
                    const tCmp = toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at));
                    if (tCmp !== 0) return tCmp;
                    return Number(b.id || 0) - Number(a.id || 0);
                });

                const detailRowId = `sapDrugDetailRow_${grpIdx}_${dIdx}`;
                const drugKey = `${grpToken}__${dg.bucketKey}`;
                const qtyDisplay = dg.isZeroOffset
                    ? `<span class="badge bg-secondary">0（已抵銷）</span>`
                    : `<span class="fw-bold text-primary">${dg.remainingQty}</span>`;

                const offsetNote = (dg.forwardItems.length && dg.reverseItems.length)
                    ? `<div class="small text-muted">${API.escapeHtml(dg.deptA)}➔${API.escapeHtml(dg.deptB)} (${dg.forwardSum}) vs ${API.escapeHtml(dg.deptB)}➔${API.escapeHtml(dg.deptA)} (${dg.reverseSum})</div>`
                    : '';

                return `
                    <tr class="bg-white ${dg.isZeroOffset ? 'table-light text-muted' : ''}">
                        <td><input type="checkbox" class="form-check-input sap-drug-chk" data-drug-key="${API.escapeHtml(drugKey)}"></td>
                        <td><span class="badge bg-light text-dark border">${sortedCombined.length} 筆</span></td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(dg.inv_code)}</td>
                        <td class="text-start">
                            <div class="fw-bold">${API.escapeHtml(dg.drug_name)}</div>
                            ${offsetNote}
                        </td>
                        <td>${qtyDisplay}</td>
                        <td>
                            <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 sap-toggle-detail-btn" data-target-id="${API.escapeHtml(detailRowId)}" data-count="${sortedCombined.length}">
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
                                            <th>SAP 狀態</th>
                                            <th>SAP 操作人／時間</th>
                                            <th>備註／原因</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${sortedCombined.map(r => `
                                            <tr>
                                                <td><input type="checkbox" class="form-check-input sap-row-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(grpToken)}" data-drug-key="${API.escapeHtml(drugKey)}" ${selectedSapIds.has(Number(r.id)) ? 'checked' : ''}></td>
                                                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                                                <td class="small fw-bold">${API.escapeHtml(getFlowKey(r))}</td>
                                                <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code || '')}</td>
                                                <td class="text-start">${API.escapeHtml(r.drug_name || '')}</td>
                                                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                                                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                                                <td>${renderSapBadgeHtml(r)}</td>
                                                <td>${formatSapAuditHtml(r)}</td>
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
                            <span class="small fw-bold">共 ${flowGroupRawCount} 筆原始紀錄（${sortedEntries.length} 項）</span>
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

    async function fetchSapSummary({ keepSelection = false } = {}) {
        if (isSapLoading) return;
        const startDate = document.getElementById('sapStartDate')?.value || '';
        const endDate = document.getElementById('sapEndDate')?.value || '';
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        isSapLoading = true;
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '0'
            });
            const allList = Array.isArray(rows) ? rows : [];
            rebuildSnapshotMap(allList);

            const nonCtrlRows = allList.filter(r => !isCtrlTransferRecord(r));
            sapRowsCache = nonCtrlRows;

            if (keepSelection) {
                const validIds = new Set(
                    sapRowsCache
                        .filter(r => r.record_status !== '已作廢')
                        .map(r => Number(r.id))
                );
                selectedSapIds = new Set(Array.from(selectedSapIds).filter(id => validIds.has(id)));
            } else {
                selectedSapIds.clear();
            }

            rebuildSapFlowOptions(nonCtrlRows.filter(r => r.record_status !== '已作廢'));
            renderSapGroupedView();
            return allList;
        } catch (err) {
            console.warn('查詢藥庫SAP登帳匯總失敗:', err);
            return null;
        } finally {
            isSapLoading = false;
        }
    }

    async function checkSelectionConflictsBeforeBatch(ids) {
        const startDate = document.getElementById('sapStartDate')?.value || '';
        const endDate = document.getElementById('sapEndDate')?.value || '';
        const freshRows = await API.get('getTransactions', {
            startDate,
            endDate,
            category: '調撥',
            isCtrl: '0'
        });
        const freshList = Array.isArray(freshRows) ? freshRows : [];
        const freshById = new Map();
        freshList.forEach(r => {
            if (r && r.id !== undefined && r.id !== null) {
                freshById.set(Number(r.id), r);
            }
        });

        const conflicts = [];
        ids.forEach(id => {
            const numId = Number(id);
            const prev = sapSnapshotMap.get(numId);
            const cur = freshById.get(numId);
            const cachedRow = sapRowsCache.find(x => Number(x.id) === numId);
            const codeLabel = `${cur?.inv_code || cachedRow?.inv_code || ''} ${cur?.drug_name || cachedRow?.drug_name || ''}`.trim() || `ID ${numId}`;

            if (!cur) {
                conflicts.push(`${codeLabel}：紀錄已不存在或已移除`);
                return;
            }
            if (String(cur.record_status || '').trim() === '已作廢') {
                conflicts.push(`${codeLabel}：線上已作廢`);
                return;
            }
            const curQty = Number(cur.quantity ?? 0);
            const curSap = getSapStatusNormalized(cur);
            if (prev && (prev.quantity !== curQty || prev.sap_status !== curSap || prev.record_status !== String(cur.record_status || '正常').trim())) {
                conflicts.push(`${codeLabel}：資料已異動（數量 ${prev.quantity} ➔ ${curQty}，狀態 ${prev.sap_status} ➔ ${curSap}）`);
            }
        });

        return { conflicts, freshList };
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
            const { conflicts } = await checkSelectionConflictsBeforeBatch(ids);
            if (conflicts.length > 0) {
                selectedSapIds.clear();
                await fetchSapSummary({ keepSelection: false });
                const detailHtml = conflicts
                    .slice(0, 10)
                    .map(msg => `<div class="mb-1">• ${API.escapeHtml(msg)}</div>`)
                    .join('');
                const extraNote = conflicts.length > 10
                    ? `<div class="text-muted small">另有 ${conflicts.length - 10} 筆異動...</div>`
                    : '';
                await Swal.fire({
                    icon: 'warning',
                    title: '偵測到作廢或資料異動，已中斷更新',
                    html: `
                        <div class="text-start small mb-2">
                            勾選的項目中有紀錄於線上已作廢或發生異動，已自動為您重新整理最新清單與展開數字，請確認後再按一次：
                        </div>
                        <div class="text-start small bg-light border rounded p-2" style="max-height:200px;overflow-y:auto;">
                            ${detailHtml}${extraNote}
                        </div>
                    `
                });
                return;
            }

            await API.post('updateTransactionSapStatus', {
                ids,
                sap_status: sapStatus,
                sap_reason: reason,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            selectedSapIds.clear();
            await fetchSapSummary({ keepSelection: false });
            await Swal.fire({ icon: 'success', title: '已更新 SAP 狀態', timer: 1200, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新 SAP 狀態', 'error');
        } finally {
            isSapBatchUpdating = false;
        }
    }

    function downloadSapCsv() {
        const flowFilter = document.getElementById('sapFlowFilter')?.value || '全部';
        const statusFilter = document.getElementById('sapStatusFilter')?.value || '待處理';
        const entries = buildOffsetSummaryEntries(getBaseActiveNonCtrlRows(), statusFilter, flowFilter);
        const flatRows = entries.flatMap(e => e.allCombinedItems);
        window.exportSapSummaryCsv?.(flatRows);
    }

    window.initSapSummaryView = async function () {
        await fetchSapSummary({ keepSelection: false });
    };

    document.addEventListener('DOMContentLoaded', () => {
        ensureZeroOffsetToggleControl();
        document.getElementById('sapSearchBtn')?.addEventListener('click', () => fetchSapSummary({ keepSelection: false }));
        document.getElementById('sapTodayBtn')?.addEventListener('click', () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('sapStartDate');
            const eEl = document.getElementById('sapEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            fetchSapSummary({ keepSelection: false });
        });
        document.getElementById('sapDownloadCsvBtn')?.addEventListener('click', downloadSapCsv);

        document.getElementById('sapDrugKeyword')?.addEventListener('input', renderSapGroupedView);
        ['sapFlowFilter', 'sapStatusFilter'].forEach(id => {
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
```[cite: 10]

---

### 2. `js/ctrl_store_transfer.js`（已加入 SAP 操作人與時間欄位）

```javascript
// js/ctrl_store_transfer.js
(function () {
    let storeTransferQtyMap = {};
    let targetBalanceMap = {};
    let stRowsCache = [];
    let selectedStIds = new Set();
    let isBatchSubmitting = false;
    let isLoadingBalances = false;
    let isStLoading = false;
    let isStBatchUpdating = false;
    let activePanelSnapshotTime = '';

    function compareDrugCode(a, b) {
        const codeA = String(a?.inv_code || a?.drug_code || a?.price_code || '').trim().toUpperCase();
        const codeB = String(b?.inv_code || b?.drug_code || b?.price_code || '').trim().toUpperCase();
        return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    }

    function getTaipeiTodayStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function getTaipeiNowStr() {
        return new Date(Date.now() + 8 * 3600 * 1000)
            .toISOString()
            .replace('T', ' ')
            .substring(0, 19);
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

    function formatStSapAuditHtml(r) {
        const st = getStStatusNormalized(r);
        if (st === '待處理' || st === '已作廢') return '<span class="text-muted">-</span>';
        const opName = String(r?.sap_updated_by_name || r?.sap_updated_by_id || '').trim();
        const opTime = toTaipeiTimeStr(r?.sap_updated_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function isStoreBatchCtrlTransferRecord(r) {
        const act = String(r?.action_type || '').trim();
        return act.includes('藥庫批次調撥') || act.includes('藥庫調撥');
    }

    function getShortTransferTypeLabel(r) {
        return isStoreBatchCtrlTransferRecord(r) ? '藥庫調撥' : '一般調撥';
    }

    function classifyStWorkType(r) {
        return isStoreBatchCtrlTransferRecord(r) ? '藥庫調撥管制藥作業' : '一般調撥作業';
    }

    function getStStatusNormalized(r) {
        if (r && r.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status || '').trim();
        if (!raw || raw === '待處理') return '待處理';
        return raw;
    }

    function isStDoneStatus(r) {
        if (!r || r.record_status === '已作廢') return false;
        return getStStatusNormalized(r) !== '待處理';
    }

    function matchesStStatusFilter(r, filterVal) {
        const selected = String(filterVal || '全部').trim();
        if (selected === '全部') return true;
        const cur = getStStatusNormalized(r);
        if (selected === '待處理') return cur === '待處理';
        if (selected === '已處理' || selected === '已完成') return isStDoneStatus(r);
        return cur === selected;
    }

    function getFlowKey(r) {
        return `${r.out_dept || '-'} ➔ ${r.in_dept || '-'}`;
    }

    function getSegmentKey(r) {
        return `${getFlowKey(r)}（${getShortTransferTypeLabel(r)}）`;
    }

    function getTargetStation() {
        return (document.getElementById('storeTargetStationSelect')?.value || '門診藥局').trim();
    }

    function getCurrentOperator() {
        return {
            empId: (window.currentUser?.empId || '').trim(),
            name: (window.currentUser?.name || '').trim()
        };
    }

    function getTxDeltaForStation(tx, station) {
        const st = String(station || '').trim();
        const cat = String(tx.record_category || '').trim();
        const qty = Number(tx.quantity || 0);
        if (!st) return 0;

        if (cat === '調劑') {
            return String(tx.station || '').trim() === st ? qty : 0;
        }
        if (cat === '調撥') {
            const absQty = Math.abs(qty);
            const outDept = String(tx.out_dept || '').trim();
            const inDept = String(tx.in_dept || '').trim();
            if (inDept === st && outDept !== st) return absQty;
            if (outDept === st && inDept !== st) return -absQty;
        }
        return 0;
    }

    async function loadTargetStationBalances(snapshotTimeStr = '') {
        if (isLoadingBalances) return;
        const targetSt = getTargetStation();
        const cutoffTime = toTaipeiTimeStr(snapshotTimeStr) || activePanelSnapshotTime || getTaipeiNowStr();
        activePanelSnapshotTime = cutoffTime;
        const endDate = cutoffTime.substring(0, 10);

        storeTransferQtyMap = {};
        targetBalanceMap = {};

        isLoadingBalances = true;
        try {
            const rows = await API.get('getTransactions', {
                endDate,
                category: '全部',
                isCtrl: '1'
            }).catch(() => []);

            const validRows = (Array.isArray(rows) ? rows : [])
                .filter(r => {
                    if (!r || r.record_status === '已作廢') return false;
                    const ts = toTaipeiTimeStr(r.created_at);
                    return ts && ts <= cutoffTime;
                })
                .sort((a, b) => {
                    const ta = toTaipeiTimeStr(a.created_at);
                    const tb = toTaipeiTimeStr(b.created_at);
                    if (ta !== tb) return ta.localeCompare(tb);
                    return Number(a.id || 0) - Number(b.id || 0);
                });

            const computed = {};
            for (const tx of validRows) {
                const invUpper = String(tx.inv_code || '').trim().toUpperCase();
                if (!invUpper) continue;
                const delta = getTxDeltaForStation(tx, targetSt);
                if (delta !== 0) {
                    computed[invUpper] = Number(computed[invUpper] ?? 0) + delta;
                }
            }
            targetBalanceMap = computed;
        } finally {
            isLoadingBalances = false;
        }
    }

    function renderStoreTransferTable() {
        const tbody = document.getElementById('storeTransferTableBody');
        if (!tbody) return;

        const container = tbody.closest('.table-responsive');
        if (container) {
            container.style.maxHeight = 'none';
            container.style.overflowY = 'visible';
        }

        const drugs = (window.ctrlDrugDB || [])
            .filter(d => d.status === '可用' || d.status === '啟用')
            .sort(compareDrugCode);

        if (!drugs.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-muted py-4">尚無啟用之管制藥品項</td></tr>';
            return;
        }

        tbody.innerHTML = drugs.map(d => {
            const inv = String(d.inv_code || '').trim();
            const invUpper = inv.toUpperCase();
            const curTargetBal = Number(targetBalanceMap[invUpper] ?? 0);
            const inputQty = Math.max(0, parseInt(storeTransferQtyMap[invUpper] ?? 0, 10) || 0);
            const afterTargetBal = curTargetBal + inputQty;

            return `
                <tr>
                    <td class="font-monospace fw-bold">${API.escapeHtml(inv)}</td>
                    <td class="font-monospace">${API.escapeHtml(d.price_code || '-')}</td>
                    <td class="text-start fw-bold">${API.escapeHtml(d.drug_name || '')}</td>
                    <td class="fw-bold text-primary">${curTargetBal}</td>
                    <td>
                        <input type="number" min="0" class="form-control form-control-sm text-center store-transfer-qty-input"
                            style="width:92px;margin:0 auto;"
                            data-inv="${API.escapeHtml(invUpper)}"
                            value="${inputQty || ''}"
                            placeholder="0">
                    </td>
                    <td class="fw-bold ${inputQty > 0 ? 'text-success' : 'text-dark'}" id="storeAfterBal_${API.escapeHtml(invUpper)}">
                        ${afterTargetBal}
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.store-transfer-qty-input').forEach(inp => {
            inp.addEventListener('input', () => {
                const invKey = (inp.getAttribute('data-inv') || '').toUpperCase();
                const parsed = parseInt(inp.value, 10);
                const val = Number.isNaN(parsed) || parsed <= 0 ? 0 : parsed;
                if (inp.value !== '' && (Number.isNaN(parsed) || parsed < 0)) {
                    inp.value = val > 0 ? String(val) : '';
                }
                storeTransferQtyMap[invKey] = val;
                const curTargetBal = Number(targetBalanceMap[invKey] ?? 0);
                const cell = document.getElementById(`storeAfterBal_${invKey}`);
                if (cell) {
                    cell.textContent = String(curTargetBal + val);
                    cell.className = `fw-bold ${val > 0 ? 'text-success' : 'text-dark'}`;
                }
            });
        });
    }

    function updateStSelectedLabel() {
        const el = document.getElementById('stSelectedCountLabel');
        if (el) el.textContent = `已選 ${selectedStIds.size} 筆明細`;
    }

    function syncStDrugSummaryCheckboxes(container) {
        container.querySelectorAll('.st-drug-chk').forEach(dChk => {
            const drugKey = dChk.getAttribute('data-drug-key') || '';
            const rowChks = Array.from(container.querySelectorAll(`.st-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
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

    function rebuildStFlowOptions(rows) {
        const sel = document.getElementById('stFlowFilter');
        const badge = document.getElementById('stFlowCountBadge');
        if (!sel) return;

        const prevVal = sel.value || '全部';
        const flows = Array.from(new Set((rows || []).map(getFlowKey))).sort();
        if (badge) badge.textContent = `${flows.length} 個流向`;

        sel.innerHTML = '<option value="全部">全部流向</option>' +
            flows.map(f => `<option value="${API.escapeHtml(f)}">${API.escapeHtml(f)}</option>`).join('');

        if (flows.includes(prevVal)) sel.value = prevVal;
    }

    function getFilteredStRows() {
        const workTypeFilter = document.getElementById('stWorkTypeFilter')?.value || '全部';
        const flowFilter = document.getElementById('stFlowFilter')?.value || '全部';
        const kw = (document.getElementById('stDrugKeyword')?.value || '').trim().toUpperCase();
        const statusFilter = document.getElementById('stStatusFilter')?.value || '待處理';

        return (stRowsCache || []).filter(r => {
            if (r.record_status === '已作廢') return false;
            if (workTypeFilter !== '全部' && classifyStWorkType(r) !== workTypeFilter) return false;
            if (flowFilter !== '全部' && getFlowKey(r) !== flowFilter) return false;
            if (!matchesStStatusFilter(r, statusFilter)) return false;

            if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }
            return true;
        });
    }

    function renderStBadgeHtml(r) {
        const st = getStStatusNormalized(r);
        if (st === '已輸入SAP' || st === '已覆核') {
            return `<span class="badge bg-success">${API.escapeHtml(st)}</span>`;
        }
        if (st === '不輸入SAP' || st === '異常') {
            return `<span class="badge bg-warning text-dark">${API.escapeHtml(st)}</span>`;
        }
        return `<span class="badge bg-secondary">${API.escapeHtml(st)}</span>`;
    }

    function renderStGroupedView() {
        const container = document.getElementById('stGroupedContainer');
        const totalBadge = document.getElementById('stPageTotalBadge');
        if (!container) return;

        const rows = getFilteredStRows();
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        if (!rows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的管制藥調撥紀錄</div>';
            updateStSelectedLabel();
            return;
        }

        const groups = new Map();
        rows.forEach(r => {
            const k = getSegmentKey(r);
            if (!groups.has(k)) groups.set(k, []);
            groups.get(k).push(r);
        });

        const sortedSegments = Array.from(groups.entries()).sort((a, b) => {
            const flowCmp = getFlowKey(a[1][0]).localeCompare(getFlowKey(b[1][0]), 'zh-Hant');
            if (flowCmp !== 0) return flowCmp;
            const aIsBatch = isStoreBatchCtrlTransferRecord(a[1][0]) ? 0 : 1;
            const bIsBatch = isStoreBatchCtrlTransferRecord(b[1][0]) ? 0 : 1;
            return aIsBatch - bIsBatch;
        });

        let grpIdx = 0;
        let html = '';

        sortedSegments.forEach(([segTitle, list]) => {
            grpIdx += 1;
            const grpToken = `st_grp_${grpIdx}`;
            const isBatchSeg = isStoreBatchCtrlTransferRecord(list[0]);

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

            const sortedDrugs = Array.from(drugMap.values()).sort(compareDrugCode);

            const drugRowsHtml = sortedDrugs.map((dg, dIdx) => {
                const sortedItems = [...dg.items].sort((a, b) =>
                    toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at))
                );
                const drugQtySum = sortedItems.reduce((acc, x) => acc + Number(x.quantity || 0), 0);
                const detailRowId = `stDrugDetailRow_${grpIdx}_${dIdx}`;
                const drugKey = `${grpToken}__${dg.inv_code}`;

                return `
                    <tr class="bg-white">
                        <td><input type="checkbox" class="form-check-input st-drug-chk" data-drug-key="${API.escapeHtml(drugKey)}"></td>
                        <td><span class="badge bg-light text-dark border">${sortedItems.length} 筆</span></td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(dg.inv_code)}</td>
                        <td class="text-start fw-bold">${API.escapeHtml(dg.drug_name)}</td>
                        <td class="fw-bold text-primary">${drugQtySum}</td>
                        <td>
                            <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 st-toggle-detail-btn" data-target-id="${API.escapeHtml(detailRowId)}" data-count="${sortedItems.length}">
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
                                            <th>作業類型</th>
                                            <th>藥品代碼</th>
                                            <th class="text-start">藥品名稱</th>
                                            <th>數量</th>
                                            <th>藥師</th>
                                            <th>SAP 狀態</th>
                                            <th>SAP 操作人／時間</th>
                                            <th>備註／原因</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        ${sortedItems.map(r => `
                                            <tr>
                                                <td><input type="checkbox" class="form-check-input st-row-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(grpToken)}" data-drug-key="${API.escapeHtml(drugKey)}" ${selectedStIds.has(Number(r.id)) ? 'checked' : ''}></td>
                                                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                                                <td class="small"><span class="badge ${isStoreBatchCtrlTransferRecord(r) ? 'bg-danger' : 'bg-primary'}">${API.escapeHtml(classifyStWorkType(r))}</span></td>
                                                <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code || '')}</td>
                                                <td class="text-start">${API.escapeHtml(r.drug_name || '')}</td>
                                                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                                                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                                                <td>${renderStBadgeHtml(r)}</td>
                                                <td>${formatStSapAuditHtml(r)}</td>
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
                <div class="card mb-3 ${isBatchSeg ? 'border-danger' : 'border-primary'}">
                    <div class="card-header ${isBatchSeg ? 'bg-danger bg-opacity-10' : 'bg-primary bg-opacity-10'} d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                        <div>
                            <strong class="${isBatchSeg ? 'text-danger' : 'text-primary'} me-2">${API.escapeHtml(segTitle)}</strong>
                            <span class="small fw-bold">共 ${list.length} 筆（${sortedDrugs.length} 種藥品）</span>
                        </div>
                        <div class="d-flex gap-1">
                            <button type="button" class="btn btn-sm ${isBatchSeg ? 'btn-outline-danger' : 'btn-outline-primary'} py-0 px-2 st-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此段</button>
                            <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 st-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取此段</button>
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

        container.querySelectorAll('.st-toggle-detail-btn').forEach(btn => {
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

        container.querySelectorAll('.st-drug-chk').forEach(dChk => {
            dChk.addEventListener('change', () => {
                const drugKey = dChk.getAttribute('data-drug-key') || '';
                const rowChks = Array.from(container.querySelectorAll(`.st-row-chk[data-drug-key="${CSS.escape(drugKey)}"]`));
                rowChks.forEach(rChk => {
                    rChk.checked = dChk.checked;
                    const id = Number(rChk.getAttribute('data-id'));
                    if (dChk.checked) selectedStIds.add(id);
                    else selectedStIds.delete(id);
                });
                syncStDrugSummaryCheckboxes(container);
                updateStSelectedLabel();
            });
        });

        container.querySelectorAll('.st-row-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedStIds.add(id);
                else selectedStIds.delete(id);
                syncStDrugSummaryCheckboxes(container);
                updateStSelectedLabel();
            });
        });

        container.querySelectorAll('.st-group-select-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.st-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = true;
                    selectedStIds.add(Number(chk.getAttribute('data-id')));
                });
                syncStDrugSummaryCheckboxes(container);
                updateStSelectedLabel();
            });
        });

        container.querySelectorAll('.st-group-deselect-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                container.querySelectorAll(`.st-row-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = false;
                    selectedStIds.delete(Number(chk.getAttribute('data-id')));
                });
                syncStDrugSummaryCheckboxes(container);
                updateStSelectedLabel();
            });
        });

        syncStDrugSummaryCheckboxes(container);
        updateStSelectedLabel();
    }

    async function fetchStoreCtrlTransfers() {
        if (isStLoading) return;
        const startDate = document.getElementById('stStartDate')?.value || '';
        const endDate = document.getElementById('stEndDate')?.value || '';
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        isStLoading = true;
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '1'
            });
            const ctrlTransfers = Array.isArray(rows) ? rows : [];
            stRowsCache = ctrlTransfers;
            const validIds = new Set(
                stRowsCache
                    .filter(r => r.record_status !== '已作廢')
                    .map(r => Number(r.id))
            );
            selectedStIds = new Set(Array.from(selectedStIds).filter(id => validIds.has(id)));
            rebuildStFlowOptions(ctrlTransfers.filter(r => r.record_status !== '已作廢'));
            renderStGroupedView();
        } catch (err) {
            console.warn('查詢藥庫調撥管制藥紀錄失敗:', err);
        } finally {
            isStLoading = false;
        }
    }

    function getStSnapshotEntry(r) {
        return {
            record_status: String(r?.record_status || '正常').trim(),
            quantity: Number(r?.quantity ?? 0),
            sap_status: getStStatusNormalized(r)
        };
    }

    async function batchUpdateStSapStatus(sapStatus) {
        if (isStBatchUpdating) return;
        const ids = Array.from(selectedStIds);
        if (!ids.length) {
            await Swal.fire('請先勾選', '請先勾選要更新 SAP 狀態的明細', 'warning');
            return;
        }
        const reason = (document.getElementById('stBatchReasonInput')?.value || '').trim();
        const startDate = document.getElementById('stStartDate')?.value || '';
        const endDate = document.getElementById('stEndDate')?.value || '';

        const prevSnapById = new Map();
        (stRowsCache || []).forEach(r => {
            if (r && r.id !== undefined && r.id !== null) {
                prevSnapById.set(Number(r.id), getStSnapshotEntry(r));
            }
        });

        isStBatchUpdating = true;
        try {
            const freshRows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '1'
            });
            const freshById = new Map();
            (Array.isArray(freshRows) ? freshRows : []).forEach(r => {
                if (r && r.id !== undefined && r.id !== null) {
                    freshById.set(Number(r.id), r);
                }
            });

            const conflicts = [];
            ids.forEach(id => {
                const numId = Number(id);
                const prev = prevSnapById.get(numId);
                const cur = freshById.get(numId);
                const cachedRow = stRowsCache.find(x => Number(x.id) === numId);
                const codeLabel = `${cur?.inv_code || cachedRow?.inv_code || ''} ${cur?.drug_name || cachedRow?.drug_name || ''}`.trim() || `ID ${numId}`;

                if (!cur) {
                    conflicts.push(`${codeLabel}：紀錄已不存在或已移除`);
                    return;
                }
                if (String(cur.record_status || '').trim() === '已作廢') {
                    conflicts.push(`${codeLabel}：線上已作廢`);
                    return;
                }
                const curQty = Number(cur.quantity ?? 0);
                const curSap = getStStatusNormalized(cur);
                if (prev && (prev.quantity !== curQty || prev.sap_status !== curSap || prev.record_status !== String(cur.record_status || '正常').trim())) {
                    conflicts.push(`${codeLabel}：資料已異動（數量 ${prev.quantity} ➔ ${curQty}，狀態 ${prev.sap_status} ➔ ${curSap}）`);
                }
            });

            if (conflicts.length > 0) {
                selectedStIds.clear();
                await fetchStoreCtrlTransfers();
                const detailHtml = conflicts
                    .slice(0, 10)
                    .map(msg => `<div class="mb-1">• ${API.escapeHtml(msg)}</div>`)
                    .join('');
                const extraNote = conflicts.length > 10
                    ? `<div class="text-muted small">另有 ${conflicts.length - 10} 筆異動...</div>`
                    : '';
                await Swal.fire({
                    icon: 'warning',
                    title: '偵測到作廢或資料異動，已中斷更新',
                    html: `
                        <div class="text-start small mb-2">
                            勾選的項目中有紀錄於線上已作廢或發生異動，已自動為您重新整理最新清單與展開數字，請確認後再按一次：
                        </div>
                        <div class="text-start small bg-light border rounded p-2" style="max-height:200px;overflow-y:auto;">
                            ${detailHtml}${extraNote}
                        </div>
                    `
                });
                return;
            }

            await API.post('updateTransactionSapStatus', {
                ids,
                sap_status: sapStatus,
                sap_reason: reason,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            selectedStIds.clear();
            await fetchStoreCtrlTransfers();
            await Swal.fire({ icon: 'success', title: '已更新 SAP 狀態', timer: 1200, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新 SAP 狀態', 'error');
        } finally {
            isStBatchUpdating = false;
        }
    }

    function downloadStCsv() {
        window.exportSapSummaryCsv?.(getFilteredStRows());
    }

    async function submitBatchTransfer() {
        if (isBatchSubmitting) return;
        const targetStation = getTargetStation();
        const op = getCurrentOperator();
        const drugs = (window.ctrlDrugDB || []).filter(d => d.status === '可用' || d.status === '啟用');

        const items = drugs
            .map(d => {
                const invUpper = String(d.inv_code || '').trim().toUpperCase();
                const qty = Math.max(0, parseInt(storeTransferQtyMap[invUpper] ?? 0, 10) || 0);
                return {
                    inv_code: d.inv_code,
                    price_code: d.price_code || '',
                    drug_name: d.drug_name || '',
                    quantity: qty,
                    remark: `藥庫調撥至${targetStation}`
                };
            })
            .filter(it => it.inv_code && it.quantity > 0);

        if (!items.length) {
            await Swal.fire('尚未輸入數量', '請至少輸入一項管制藥的調撥數量', 'warning');
            return;
        }

        const submitBtn = document.getElementById('storeSubmitBatchTransferBtn');
        isBatchSubmitting = true;
        if (submitBtn) submitBtn.disabled = true;

        Swal.fire({
            title: '批次調撥寫入中...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            await API.post('batchTransferCtrlFromStore', {
                target_station: targetStation,
                operator_id: op.empId,
                operator_name: op.name,
                items
            });
            await loadTargetStationBalances(getTaipeiNowStr());
            renderStoreTransferTable();
            await fetchStoreCtrlTransfers();
            await Swal.fire({
                icon: 'success',
                title: `已完成調撥至${targetStation}`,
                timer: 1400,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('調撥失敗', err.message || '批次調撥失敗', 'error');
        } finally {
            isBatchSubmitting = false;
            if (submitBtn) submitBtn.disabled = false;
        }
    }

    window.initCtrlStoreTransferView = async function () {
        await fetchStoreCtrlTransfers();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('storeToggleCreatePanelBtn')?.addEventListener('click', async () => {
            const panel = document.getElementById('storeCreateBatchPanel');
            if (!panel) return;
            panel.classList.toggle('hidden');
            if (!panel.classList.contains('hidden')) {
                const clickNow = getTaipeiNowStr();
                await loadTargetStationBalances(clickNow);
                renderStoreTransferTable();
            } else {
                activePanelSnapshotTime = '';
            }
        });

        document.getElementById('storeTargetStationSelect')?.addEventListener('change', async () => {
            const panel = document.getElementById('storeCreateBatchPanel');
            if (panel && !panel.classList.contains('hidden')) {
                await loadTargetStationBalances(activePanelSnapshotTime || getTaipeiNowStr());
                renderStoreTransferTable();
            }
        });
        document.getElementById('storeSubmitBatchTransferBtn')?.addEventListener('click', submitBatchTransfer);

        document.getElementById('stSearchBtn')?.addEventListener('click', fetchStoreCtrlTransfers);
        document.getElementById('stTodayBtn')?.addEventListener('click', () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('stStartDate');
            const eEl = document.getElementById('stEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            fetchStoreCtrlTransfers();
        });
        document.getElementById('stDownloadCsvBtn')?.addEventListener('click', downloadStCsv);

        document.getElementById('stDrugKeyword')?.addEventListener('input', renderStGroupedView);
        ['stWorkTypeFilter', 'stFlowFilter', 'stStatusFilter'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderStGroupedView);
        });

        document.getElementById('stSelectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.st-row-chk').forEach(c => {
                c.checked = true;
                selectedStIds.add(Number(c.getAttribute('data-id')));
            });
            const container = document.getElementById('stGroupedContainer');
            if (container) syncStDrugSummaryCheckboxes(container);
            updateStSelectedLabel();
        });
        document.getElementById('stDeselectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.st-row-chk').forEach(c => { c.checked = false; });
            selectedStIds.clear();
            const container = document.getElementById('stGroupedContainer');
            if (container) syncStDrugSummaryCheckboxes(container);
            updateStSelectedLabel();
        });

        document.getElementById('stBatchMarkDoneBtn')?.addEventListener('click', () => batchUpdateStSapStatus('已輸入SAP'));
        document.getElementById('stBatchMarkSkipBtn')?.addEventListener('click', () => batchUpdateStSapStatus('不輸入SAP'));
        document.getElementById('stBatchClearBtn')?.addEventListener('click', () => batchUpdateStSapStatus(''));
    });
})();
```[cite: 14]

---

### 驗證方式
1. 在「藥庫SAP登帳匯總」或「藥庫調撥管制藥」展開明細後，勾選一筆紀錄並點選「已輸入SAP」或「不輸入SAP」[cite: 10, 14]。
2. 重新整理清單後，確認展開明細列的「SAP 操作人／時間」欄位顯示操作人員名稱／員編與操作時間，未操作過或已作廢的紀錄則顯示 `-`[cite: 10, 14]。

<ElicitationsGroup message="這兩個頁面加上操作人與時間後，接下來想怎麼繼續？">
  <Elicitation label="CSV 匯出也一起加" query="這兩個頁面的 CSV 匯出，也幫我把 SAP 操作人跟時間一起帶進去吧！"/>
  <Elicitation label="接續刷條碼優化" query="這部分沒問題了，我們接著來處理刷條碼卡頓與連續刷入的問題吧！"/>
  <Elicitation label="先測試看看" query="我先更新這兩支 JS 測試看看，有狀況再跟你回報。"/>
</ElicitationsGroup>

<FollowUp label="Want me to also include the SAP operator name and timestamp in the CSV exports for these pages?" query="Yes, include the SAP operator name and timestamp in the CSV exports too."/>
