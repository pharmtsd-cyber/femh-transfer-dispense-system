// js/transfer_stats.js
(function () {
    let rawTransferRows = [];
    let selectedDrugMap = new Map(); // drugKey -> { key, inv_code, price_code, drug_name }
    let selectedFlows = new Set();
    let isStatsLoading = false;

    function getTaipeiDateStr(offsetDays = 0) {
        const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
        return new Date(ms).toISOString().split('T')[0];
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

    function getDrugKey(r) {
        const inv = String(r?.inv_code || '').trim().toUpperCase();
        const pc = String(r?.price_code || '').trim().toUpperCase();
        const name = String(r?.drug_name || '').trim().toUpperCase();
        return inv || pc || name || '(無藥品代碼)';
    }

    function getFlowKey(r) {
        const outD = String(r?.out_dept || '').trim() || '-';
        const inD = String(r?.in_dept || '').trim() || '-';
        return `${outD} ➔ ${inD}`;
    }

    function isExcludedTransferRecord(r) {
        if (!r) return true;
        if (String(r.record_status || '').trim() === '已作廢') return true;
        if (String(r.action_type || '').trim() === '管針調還') return true;
        return false;
    }

    function getDrugPoolForAutocomplete() {
        const map = new Map();
        const sources = [
            ...(Array.isArray(window.realDrugDB) ? window.realDrugDB : []),
            ...rawTransferRows
        ];
        sources.forEach(item => {
            if (!item) return;
            const key = getDrugKey(item);
            if (!key || key === '(無藥品代碼)') return;
            if (!map.has(key)) {
                map.set(key, {
                    key,
                    inv_code: String(item.inv_code || '').trim() || key,
                    price_code: String(item.price_code || '').trim(),
                    drug_name: String(item.drug_name || '').trim()
                });
            }
        });
        return Array.from(map.values());
    }

    function getMatchedCandidateDrugs(keywordRaw) {
        const q = String(keywordRaw || '').trim().toUpperCase();
        const pool = getDrugPoolForAutocomplete();
        if (!q) return pool.slice(0, 30);
        return pool.filter(d =>
            String(d.inv_code || '').toUpperCase().includes(q) ||
            String(d.price_code || '').toUpperCase().includes(q) ||
            String(d.drug_name || '').toUpperCase().includes(q)
        ).slice(0, 30);
    }

    function renderSelectedDrugTags() {
        const box = document.getElementById('tstatsSelectedDrugTags');
        if (!box) return;

        if (!selectedDrugMap.size) {
            box.innerHTML = '<span class="text-muted small">尚未指定特定藥品（目前統計全部符合條件之藥品）</span>';
            return;
        }

        box.innerHTML = Array.from(selectedDrugMap.values()).map(d => `
            <span class="badge bg-primary d-inline-flex align-items-center gap-1 py-2 px-2" style="font-size: 0.8rem;">
                <span>${API.escapeHtml(d.inv_code)}${d.drug_name ? ` - ${API.escapeHtml(d.drug_name)}` : ''}</span>
                <button type="button" class="btn-close btn-close-white ms-1 tstats-remove-drug-tag" data-key="${API.escapeHtml(d.key)}" aria-label="移除" style="width:0.55rem;height:0.55rem;"></button>
            </span>
        `).join('');

        box.querySelectorAll('.tstats-remove-drug-tag').forEach(btn => {
            btn.addEventListener('click', () => {
                const k = btn.getAttribute('data-key') || '';
                selectedDrugMap.delete(k);
                renderSelectedDrugTags();
                renderTransferStatsView();
            });
        });
    }

    function hideDrugSuggestDropdown() {
        const listEl = document.getElementById('tstatsDrugSuggestList');
        if (listEl) {
            listEl.style.display = 'none';
            listEl.innerHTML = '';
        }
    }

    function renderDrugSuggestDropdown() {
        const inp = document.getElementById('tstatsDrugSearchInput');
        const listEl = document.getElementById('tstatsDrugSuggestList');
        if (!inp || !listEl) return;

        const matches = getMatchedCandidateDrugs(inp.value);
        if (!matches.length) {
            listEl.innerHTML = '<div class="list-group-item small text-muted py-2">查無符合藥品</div>';
            listEl.style.display = 'block';
            return;
        }

        listEl.innerHTML = matches.map(d => {
            const checked = selectedDrugMap.has(d.key);
            return `
                <button type="button" class="list-group-item list-group-item-action small py-2 d-flex justify-content-between align-items-center ${checked ? 'list-group-item-primary' : ''}" data-key="${API.escapeHtml(d.key)}">
                    <div>
                        <span class="font-monospace fw-bold">${API.escapeHtml(d.inv_code)}</span>
                        ${d.price_code ? `<span class="text-muted ms-1">(${API.escapeHtml(d.price_code)})</span>` : ''}
                        <span class="ms-2">${API.escapeHtml(d.drug_name)}</span>
                    </div>
                    <span class="badge ${checked ? 'bg-primary' : 'bg-light text-dark border'}">${checked ? '已加入' : '+ 加入'}</span>
                </button>
            `;
        }).join('');

        listEl.style.display = 'block';
        listEl.querySelectorAll('button[data-key]').forEach(btn => {
            btn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                const key = btn.getAttribute('data-key') || '';
                const hit = matches.find(x => x.key === key);
                if (!hit) return;
                if (selectedDrugMap.has(key)) selectedDrugMap.delete(key);
                else selectedDrugMap.set(key, hit);
                renderSelectedDrugTags();
                renderDrugSuggestDropdown();
                renderTransferStatsView();
            });
        });
    }

    function rebuildFlowCheckboxes(rows) {
        const container = document.getElementById('tstatsFlowCheckboxContainer');
        const badge = document.getElementById('tstatsFlowCountBadge');
        if (!container) return;

        const allFlows = Array.from(new Set((rows || []).map(getFlowKey))).sort((a, b) => a.localeCompare(b, 'zh-Hant'));
        if (badge) badge.textContent = `${allFlows.length} 個流向`;

        const prevSelected = Array.from(selectedFlows).filter(f => allFlows.includes(f));
        selectedFlows = new Set(prevSelected);

        if (!allFlows.length) {
            container.innerHTML = '<span class="text-muted small">此時間區間尚無調撥流向</span>';
            return;
        }

        container.innerHTML = allFlows.map((flow, idx) => {
            const chkId = `tstats_flow_chk_${idx}`;
            const isChecked = selectedFlows.has(flow);
            return `
                <div class="form-check form-check-inline m-0 bg-light border rounded px-2 py-1">
                    <input class="form-check-input tstats-flow-chk" type="checkbox" id="${chkId}" value="${API.escapeHtml(flow)}" ${isChecked ? 'checked' : ''}>
                    <label class="form-check-label small fw-bold" for="${chkId}" style="cursor:pointer;">${API.escapeHtml(flow)}</label>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.tstats-flow-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const val = chk.value;
                if (chk.checked) selectedFlows.add(val);
                else selectedFlows.delete(val);
                renderTransferStatsView();
            });
        });
    }

    function getFilteredStatsRows() {
        const hasDrugFilter = selectedDrugMap.size > 0;
        const hasFlowFilter = selectedFlows.size > 0;

        return (rawTransferRows || []).filter(r => {
            if (isExcludedTransferRecord(r)) return false;
            if (hasDrugFilter && !selectedDrugMap.has(getDrugKey(r))) return false;
            if (hasFlowFilter && !selectedFlows.has(getFlowKey(r))) return false;
            return true;
        });
    }

    function computeStatistics(rows) {
        const sortBy = document.getElementById('tstatsSortBy')?.value || 'count';
        const drugRankMap = new Map();
        const flowStatMap = new Map();

        (rows || []).forEach(r => {
            const dKey = getDrugKey(r);
            const flow = getFlowKey(r);
            const absQty = Math.abs(Number(r.quantity || 0));

            if (!drugRankMap.has(dKey)) {
                drugRankMap.set(dKey, {
                    key: dKey,
                    inv_code: String(r.inv_code || '').trim() || '-',
                    price_code: String(r.price_code || '').trim() || '',
                    drug_name: String(r.drug_name || '').trim() || '',
                    transferCount: 0,
                    totalQty: 0,
                    flowsSet: new Set()
                });
            }
            const dRec = drugRankMap.get(dKey);
            dRec.transferCount += 1;
            dRec.totalQty += absQty;
            dRec.flowsSet.add(flow);

            if (!flowStatMap.has(flow)) {
                flowStatMap.set(flow, {
                    flow,
                    totalCount: 0,
                    totalQty: 0,
                    drugsMap: new Map()
                });
            }
            const fRec = flowStatMap.get(flow);
            fRec.totalCount += 1;
            fRec.totalQty += absQty;

            if (!fRec.drugsMap.has(dKey)) {
                fRec.drugsMap.set(dKey, {
                    key: dKey,
                    inv_code: String(r.inv_code || '').trim() || '-',
                    drug_name: String(r.drug_name || '').trim() || '',
                    transferCount: 0,
                    totalQty: 0
                });
            }
            const fdRec = fRec.drugsMap.get(dKey);
            fdRec.transferCount += 1;
            fdRec.totalQty += absQty;
        });

        const sortComparator = (a, b) => {
            if (sortBy === 'qty') {
                if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
                if (b.transferCount !== a.transferCount) return b.transferCount - a.transferCount;
            } else {
                if (b.transferCount !== a.transferCount) return b.transferCount - a.transferCount;
                if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
            }
            return String(a.inv_code || '').localeCompare(String(b.inv_code || ''), undefined, { numeric: true, sensitivity: 'base' });
        };

        const rankedDrugs = Array.from(drugRankMap.values()).sort(sortComparator);
        const flowGroups = Array.from(flowStatMap.values())
            .sort((a, b) => {
                if (sortBy === 'qty') return b.totalQty - a.totalQty;
                return b.totalCount - a.totalCount;
            })
            .map(fg => ({
                ...fg,
                drugs: Array.from(fg.drugsMap.values()).sort(sortComparator)
            }));

        return { rankedDrugs, flowGroups };
    }

    function renderTransferStatsView() {
        const container = document.getElementById('tstatsResultContainer');
        const drugBadge = document.getElementById('tstatsDrugCountBadge');
        const txBadge = document.getElementById('tstatsTxCountBadge');
        if (!container) return;

        const filteredRows = getFilteredStatsRows();
        const { rankedDrugs, flowGroups } = computeStatistics(filteredRows);

        if (drugBadge) drugBadge.textContent = `${rankedDrugs.length} 項藥品`;
        if (txBadge) txBadge.textContent = `${filteredRows.length} 筆紀錄`;

        if (!filteredRows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的調撥統計資料（已排除已作廢與管針調還）</div>';
            return;
        }

        const totalCountSum = rankedDrugs.reduce((s, d) => s + d.transferCount, 0);
        const totalQtySum = rankedDrugs.reduce((s, d) => s + d.totalQty, 0);

        const rankRowsHtml = rankedDrugs.map((d, idx) => `
            <tr>
                <td class="fw-bold">${idx + 1}</td>
                <td class="font-monospace fw-bold">${API.escapeHtml(d.inv_code)}</td>
                <td class="text-start fw-bold">${API.escapeHtml(d.drug_name)}</td>
                <td class="fw-bold text-primary">${d.transferCount} 次</td>
                <td class="fw-bold text-success">${d.totalQty}</td>
                <td><span class="badge bg-light text-dark border">${d.flowsSet.size} 個流向</span></td>
            </tr>
        `).join('');

        const flowCardsHtml = flowGroups.map((fg, gIdx) => {
            const detailId = `tstatsFlowDetail_${gIdx}`;
            const subRows = fg.drugs.map((fd, dIdx) => `
                <tr>
                    <td>${dIdx + 1}</td>
                    <td class="font-monospace fw-bold">${API.escapeHtml(fd.inv_code)}</td>
                    <td class="text-start">${API.escapeHtml(fd.drug_name)}</td>
                    <td class="fw-bold text-primary">${fd.transferCount} 次</td>
                    <td class="fw-bold text-success">${fd.totalQty}</td>
                </tr>
            `).join('');

            return `
                <div class="card mb-2 border-secondary">
                    <div class="card-header bg-light d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                        <div>
                            <strong class="text-dark me-2">${API.escapeHtml(fg.flow)}</strong>
                            <span class="badge bg-primary me-1">調撥 ${fg.totalCount} 次</span>
                            <span class="badge bg-success">總量 ${fg.totalQty}</span>
                        </div>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 tstats-toggle-flow-btn" data-target="${API.escapeHtml(detailId)}">
                            展開藥品明細 (${fg.drugs.length})
                        </button>
                    </div>
                    <div class="card-body p-2 hidden" id="${API.escapeHtml(detailId)}">
                        <div class="table-responsive">
                            <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 bg-white">
                                <thead class="table-light">
                                    <tr>
                                        <th style="width:8%;">名次</th>
                                        <th style="width:18%;">藥品代碼</th>
                                        <th class="text-start">藥品名稱</th>
                                        <th style="width:16%;">調撥次數</th>
                                        <th style="width:16%;">調撥總量</th>
                                    </tr>
                                </thead>
                                <tbody>${subRows}</tbody>
                            </table>
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        container.innerHTML = `
            <div class="card mb-4 border-primary">
                <div class="card-header bg-primary bg-opacity-10 d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                    <strong class="text-primary">🏆 藥品調撥總排名</strong>
                    <span class="small fw-bold">合計調撥次數：${totalCountSum} 次｜合計調撥總量：${totalQtySum}</span>
                </div>
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        <thead class="table-primary">
                            <tr>
                                <th style="width:8%;">排名</th>
                                <th style="width:16%;">藥品代碼</th>
                                <th class="text-start">藥品名稱</th>
                                <th style="width:15%;">調撥次數</th>
                                <th style="width:15%;">調撥總量</th>
                                <th style="width:14%;">涉及流向</th>
                            </tr>
                        </thead>
                        <tbody>${rankRowsHtml}</tbody>
                    </table>
                </div>
            </div>

            <div>
                <h6 class="fw-bold text-secondary mb-2">🚚 各單位流向藥品統計</h6>
                ${flowCardsHtml}
            </div>
        `;

        container.querySelectorAll('.tstats-toggle-flow-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const targetId = btn.getAttribute('data-target');
                const el = targetId ? document.getElementById(targetId) : null;
                if (!el) return;
                const isHidden = el.classList.contains('hidden');
                el.classList.toggle('hidden', !isHidden);
                btn.textContent = isHidden ? '收合藥品明細' : `展開藥品明細 (${el.querySelectorAll('tbody tr').length})`;
            });
        });
    }

    function exportTransferStatsCsv() {
        const filteredRows = getFilteredStatsRows();
        if (!filteredRows.length) {
            Swal.fire('無資料可匯出', '目前條件下沒有可匯出的調撥統計資料', 'info');
            return;
        }

        const { rankedDrugs, flowGroups } = computeStatistics(filteredRows);
        const startDate = document.getElementById('tstatsStartDate')?.value || '';
        const endDate = document.getElementById('tstatsEndDate')?.value || '';
        const lines = [];

        lines.push(['【藥品調撥總排名】', `區間：${startDate || '不限'} ~ ${endDate || '不限'}`].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
        lines.push(['排名', '藥品代碼', '藥品名稱', '調撥次數', '調撥總量', '涉及流向數'].map(v => `"${v}"`).join(','));
        rankedDrugs.forEach((d, idx) => {
            lines.push([
                idx + 1,
                d.inv_code,
                d.drug_name,
                d.transferCount,
                d.totalQty,
                d.flowsSet.size
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
        });

        lines.push('');
        lines.push(['【各單位流向藥品統計】'].map(v => `"${v}"`).join(','));
        lines.push(['單位流向', '流向內名次', '藥品代碼', '藥品名稱', '調撥次數', '調撥總量'].map(v => `"${v}"`).join(','));
        flowGroups.forEach(fg => {
            fg.drugs.forEach((fd, idx) => {
                lines.push([
                    fg.flow,
                    idx + 1,
                    fd.inv_code,
                    fd.drug_name,
                    fd.transferCount,
                    fd.totalQty
                ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
            });
        });

        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `調撥統計排行_${startDate || '全部'}_${endDate || '全部'}.csv`;
        a.click();
    }

    async function fetchAndRenderTransferStats() {
        if (isStatsLoading) return;
        const startDate = document.getElementById('tstatsStartDate')?.value || '';
        const endDate = document.getElementById('tstatsEndDate')?.value || '';
        if (startDate && endDate && endDate < startDate) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return;
        }

        isStatsLoading = true;
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '全部'
            });
            const list = Array.isArray(rows) ? rows : [];
            rawTransferRows = list.filter(r => !isExcludedTransferRecord(r));
            rebuildFlowCheckboxes(rawTransferRows);
            renderTransferStatsView();
        } catch (err) {
            await Swal.fire('查詢失敗', err.message || '無法載入調撥統計資料', 'error');
        } finally {
            isStatsLoading = false;
        }
    }

    window.initTransferStatsView = async function () {
        const sEl = document.getElementById('tstatsStartDate');
        const eEl = document.getElementById('tstatsEndDate');
        const today = getTaipeiDateStr(0);
        if (sEl && !sEl.value) sEl.value = getTaipeiDateStr(6);
        if (eEl && !eEl.value) eEl.value = today;
        renderSelectedDrugTags();
        await fetchAndRenderTransferStats();
    };

    document.addEventListener('DOMContentLoaded', () => {
        const drugInp = document.getElementById('tstatsDrugSearchInput');
        const suggestEl = document.getElementById('tstatsDrugSuggestList');

        drugInp?.addEventListener('focus', renderDrugSuggestDropdown);
        drugInp?.addEventListener('input', renderDrugSuggestDropdown);
        document.addEventListener('click', (e) => {
            if (drugInp && suggestEl && e.target !== drugInp && !suggestEl.contains(e.target)) {
                hideDrugSuggestDropdown();
            }
        });

        document.getElementById('tstatsDrugSelectMatchesBtn')?.addEventListener('click', () => {
            const matches = getMatchedCandidateDrugs(drugInp?.value || '');
            matches.forEach(d => selectedDrugMap.set(d.key, d));
            renderSelectedDrugTags();
            renderDrugSuggestDropdown();
            renderTransferStatsView();
        });

        document.getElementById('tstatsDrugClearBtn')?.addEventListener('click', () => {
            selectedDrugMap.clear();
            renderSelectedDrugTags();
            renderDrugSuggestDropdown();
            renderTransferStatsView();
        });

        document.getElementById('tstatsFlowSelectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#tstatsFlowCheckboxContainer .tstats-flow-chk').forEach(chk => {
                chk.checked = true;
                selectedFlows.add(chk.value);
            });
            renderTransferStatsView();
        });

        document.getElementById('tstatsFlowClearAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#tstatsFlowCheckboxContainer .tstats-flow-chk').forEach(chk => {
                chk.checked = false;
            });
            selectedFlows.clear();
            renderTransferStatsView();
        });

        document.getElementById('tstatsTodayBtn')?.addEventListener('click', () => {
            const today = getTaipeiDateStr(0);
            const sEl = document.getElementById('tstatsStartDate');
            const eEl = document.getElementById('tstatsEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            fetchAndRenderTransferStats();
        });

        document.getElementById('tstatsWeekBtn')?.addEventListener('click', () => {
            const sEl = document.getElementById('tstatsStartDate');
            const eEl = document.getElementById('tstatsEndDate');
            if (sEl) sEl.value = getTaipeiDateStr(6);
            if (eEl) eEl.value = getTaipeiDateStr(0);
            fetchAndRenderTransferStats();
        });

        document.getElementById('tstatsMonthBtn')?.addEventListener('click', () => {
            const sEl = document.getElementById('tstatsStartDate');
            const eEl = document.getElementById('tstatsEndDate');
            if (sEl) sEl.value = getTaipeiDateStr(29);
            if (eEl) eEl.value = getTaipeiDateStr(0);
            fetchAndRenderTransferStats();
        });

        document.getElementById('tstatsSortBy')?.addEventListener('change', renderTransferStatsView);
        document.getElementById('tstatsSearchBtn')?.addEventListener('click', fetchAndRenderTransferStats);
        document.getElementById('tstatsExportCsvBtn')?.addEventListener('click', exportTransferStatsCsv);
    });
})();
