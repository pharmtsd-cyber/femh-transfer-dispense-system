// js/transfer_stats.js
(function () {
    const WEEKDAY_ITEMS = [
        { day: 1, label: '週一', short: '一' },
        { day: 2, label: '週二', short: '二' },
        { day: 3, label: '週三', short: '三' },
        { day: 4, label: '週四', short: '四' },
        { day: 5, label: '週五', short: '五' },
        { day: 6, label: '週六', short: '六' },
        { day: 0, label: '週日', short: '日' }
    ];

    let rawTransferRows = [];
    let selectedDrugMap = new Map(); // drugKey -> { key, inv_code, price_code, drug_name }
    let selectedFlows = new Set();
    let selectedWeekdays = new Set(); // 空集合代表週一～週日全納入
    let activeWeekdayDrill = null; // 0~6 或 null，點選星期圖表可交叉篩選
    let isStatsLoading = false;
    let drugRankChartInstance = null;
    let weekdayChartInstance = null;
    let flowChartInstance = null;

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

    function getTaipeiWeekday(raw) {
        const tp = toTaipeiTimeStr(raw);
        const m = tp.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!m) return null;
        const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        return dt.getUTCDay(); // 0=日, 1=一 ... 6=六
    }

    function getWeekdayLabel(dayNum) {
        const found = WEEKDAY_ITEMS.find(w => w.day === Number(dayNum));
        return found ? found.label : '-';
    }

    function isCtrlDrugRecord(r) {
        if (Number(r?.is_ctrl || 0) === 1) return true;
        const inv = String(r?.inv_code || '').trim().toUpperCase();
        const pc = String(r?.price_code || '').trim().toUpperCase();
        const ctrlLists = [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
        ];
        return ctrlLists.some(d =>
            (inv && String(d?.inv_code || '').trim().toUpperCase() === inv) ||
            (pc && String(d?.price_code || '').trim().toUpperCase() === pc)
        );
    }

    function isExcludedTransferRecord(r) {
        if (!r) return true;
        if (String(r.record_status || '').trim() === '已作廢') return true;
        if (String(r.action_type || '').trim() === '管針調還') return true;
        return false;
    }

    function matchesCtrlMode(r) {
        const mode = document.getElementById('tstatsCtrlMode')?.value || 'non_ctrl';
        const isCtrl = isCtrlDrugRecord(r);
        if (mode === 'non_ctrl') return !isCtrl;
        if (mode === 'ctrl_only') return isCtrl;
        return true;
    }

    function isNursingStationName(name) {
        const s = String(name || '').trim();
        if (!s || s === '-') return false;
        if (s === '護理部') return true;

        const units = Array.isArray(window.transferUnitsDB) ? window.transferUnitsDB : [];
        const matched = units.find(u =>
            String(u?.unit_name || u?.name || '').trim() === s
        );
        if (matched) {
            const cat = String(matched.unit_category || matched.category || '').trim();
            if (cat === '護理部' || cat.includes('護理')) return true;
        }

        if (s.includes('護理站') || s.includes('病房')) return true;
        if (/^\d{1,2}[A-Z]$/i.test(s)) return true;
        return false;
    }

    function mapDeptNameForScope(deptRaw) {
        const name = String(deptRaw || '').trim() || '-';
        const scope = document.getElementById('tstatsDeptScope')?.value || 'nursing_rollup';
        if (scope === 'nursing_rollup' && isNursingStationName(name)) {
            return '護理部';
        }
        return name;
    }

    function getDeptOrderWeight(deptName) {
        const s = String(deptName || '').trim();
        if (s === '藥品管理組' || s === '藥庫') return 1;
        if (s === '門診藥局') return 2;
        if (s === '住院藥局') return 3;
        if (s === '急診藥局') return 4;
        if (s === '調配藥局') return 5;
        if (s === '護理部') return 6;
        if (isNursingStationName(s)) return 7;
        return 8;
    }

    function compareDeptName(a, b) {
        const wA = getDeptOrderWeight(a);
        const wB = getDeptOrderWeight(b);
        if (wA !== wB) return wA - wB;
        return String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
    }

    function getFlowKey(r) {
        const outD = mapDeptNameForScope(r?.out_dept);
        const inD = mapDeptNameForScope(r?.in_dept);
        return `${outD} ➔ ${inD}`;
    }

    function compareFlowKey(flowA, flowB) {
        const [outA, inA] = String(flowA || '').split(' ➔ ');
        const [outB, inB] = String(flowB || '').split(' ➔ ');
        const cOut = compareDeptName(outA, outB);
        if (cOut !== 0) return cOut;
        return compareDeptName(inA, inB);
    }

    function getDrugKey(r) {
        const inv = String(r?.inv_code || '').trim().toUpperCase();
        const pc = String(r?.price_code || '').trim().toUpperCase();
        const name = String(r?.drug_name || '').trim().toUpperCase();
        return inv || pc || name || '(無藥品代碼)';
    }

    function getDrugPoolForAutocomplete() {
        const map = new Map();
        const baseRows = (rawTransferRows || []).filter(r => !isExcludedTransferRecord(r) && matchesCtrlMode(r));
        const sources = [
            ...baseRows,
            ...(Array.isArray(window.realDrugDB) ? window.realDrugDB : [])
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

    function renderWeekdayCheckboxes() {
        const groupEl = document.getElementById('tstatsWeekdayGroup');
        if (!groupEl) return;

        groupEl.innerHTML = WEEKDAY_ITEMS.map(w => {
            const checked = selectedWeekdays.has(w.day);
            return `
                <div class="form-check form-check-inline m-0 bg-white border rounded px-2 py-0">
                    <input class="form-check-input tstats-weekday-chk" type="checkbox" id="tstats_wd_${w.day}" value="${w.day}" ${checked ? 'checked' : ''}>
                    <label class="form-check-label small fw-bold" for="tstats_wd_${w.day}" style="cursor:pointer;">${w.short}</label>
                </div>
            `;
        }).join('');

        groupEl.querySelectorAll('.tstats-weekday-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const dNum = Number(chk.value);
                if (chk.checked) selectedWeekdays.add(dNum);
                else selectedWeekdays.delete(dNum);
                if (activeWeekdayDrill !== null && selectedWeekdays.size && !selectedWeekdays.has(activeWeekdayDrill)) {
                    activeWeekdayDrill = null;
                }
                renderTransferStatsView();
            });
        });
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

    function rebuildFlowCheckboxes() {
        const container = document.getElementById('tstatsFlowCheckboxContainer');
        const badge = document.getElementById('tstatsFlowCountBadge');
        if (!container) return;

        const scopedRows = (rawTransferRows || []).filter(r => !isExcludedTransferRecord(r) && matchesCtrlMode(r));
        const allFlows = Array.from(new Set(scopedRows.map(getFlowKey))).sort(compareFlowKey);
        if (badge) badge.textContent = `${allFlows.length} 個流向`;

        const prevSelected = Array.from(selectedFlows).filter(f => allFlows.includes(f));
        selectedFlows = new Set(prevSelected);

        if (!allFlows.length) {
            container.innerHTML = '<span class="text-muted small">此條件下尚無調撥流向</span>';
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

    function getFilteredStatsRows({ ignoreWeekdayDrill = false } = {}) {
        const hasDrugFilter = selectedDrugMap.size > 0;
        const hasFlowFilter = selectedFlows.size > 0;
        const hasWeekdayFilter = selectedWeekdays.size > 0;

        return (rawTransferRows || []).filter(r => {
            if (isExcludedTransferRecord(r)) return false;
            if (!matchesCtrlMode(r)) return false;
            if (hasDrugFilter && !selectedDrugMap.has(getDrugKey(r))) return false;
            if (hasFlowFilter && !selectedFlows.has(getFlowKey(r))) return false;

            const wd = getTaipeiWeekday(r.created_at);
            if (hasWeekdayFilter && (wd === null || !selectedWeekdays.has(wd))) return false;
            if (!ignoreWeekdayDrill && activeWeekdayDrill !== null && wd !== activeWeekdayDrill) return false;

            return true;
        });
    }

    function computeStatistics(rows) {
        const sortBy = document.getElementById('tstatsSortBy')?.value || 'count';
        const drugRankMap = new Map();
        const flowStatMap = new Map();
        const weekdayMap = new Map();

        WEEKDAY_ITEMS.forEach(w => {
            weekdayMap.set(w.day, {
                day: w.day,
                label: w.label,
                totalCount: 0,
                totalQty: 0,
                topDrugsMap: new Map()
            });
        });

        (rows || []).forEach(r => {
            const dKey = getDrugKey(r);
            const flow = getFlowKey(r);
            const rawOut = String(r?.out_dept || '').trim() || '-';
            const rawIn = String(r?.in_dept || '').trim() || '-';
            const rawFlow = `${rawOut} ➔ ${rawIn}`;
            const absQty = Math.abs(Number(r.quantity || 0));
            const wd = getTaipeiWeekday(r.created_at);

            if (!drugRankMap.has(dKey)) {
                drugRankMap.set(dKey, {
                    key: dKey,
                    inv_code: String(r.inv_code || '').trim() || '-',
                    price_code: String(r.price_code || '').trim() || '',
                    drug_name: String(r.drug_name || '').trim() || '',
                    transferCount: 0,
                    totalQty: 0,
                    flowsSet: new Set(),
                    weekdaysSet: new Set()
                });
            }
            const dRec = drugRankMap.get(dKey);
            dRec.transferCount += 1;
            dRec.totalQty += absQty;
            dRec.flowsSet.add(flow);
            if (wd !== null) dRec.weekdaysSet.add(wd);

            if (!flowStatMap.has(flow)) {
                flowStatMap.set(flow, {
                    flow,
                    totalCount: 0,
                    totalQty: 0,
                    drugsMap: new Map(),
                    rawStationsMap: new Map()
                });
            }
            const fRec = flowStatMap.get(flow);
            fRec.totalCount += 1;
            fRec.totalQty += absQty;

            if (flow.includes('護理部')) {
                if (!fRec.rawStationsMap.has(rawFlow)) {
                    fRec.rawStationsMap.set(rawFlow, { rawFlow, count: 0, qty: 0 });
                }
                const stRec = fRec.rawStationsMap.get(rawFlow);
                stRec.count += 1;
                stRec.qty += absQty;
            }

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

            if (wd !== null && weekdayMap.has(wd)) {
                const wRec = weekdayMap.get(wd);
                wRec.totalCount += 1;
                wRec.totalQty += absQty;
                if (!wRec.topDrugsMap.has(dKey)) {
                    wRec.topDrugsMap.set(dKey, {
                        key: dKey,
                        inv_code: String(r.inv_code || '').trim() || '-',
                        drug_name: String(r.drug_name || '').trim() || '',
                        transferCount: 0,
                        totalQty: 0
                    });
                }
                const wdDrug = wRec.topDrugsMap.get(dKey);
                wdDrug.transferCount += 1;
                wdDrug.totalQty += absQty;
            }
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
                drugs: Array.from(fg.drugsMap.values()).sort(sortComparator),
                rawStations: Array.from(fg.rawStationsMap.values()).sort((a, b) =>
                    sortBy === 'qty' ? b.qty - a.qty : b.count - a.count
                )
            }));

        const weekdayStats = WEEKDAY_ITEMS.map(w => {
            const rec = weekdayMap.get(w.day);
            return {
                ...rec,
                topDrugs: Array.from(rec.topDrugsMap.values()).sort(sortComparator)
            };
        });

        return { rankedDrugs, flowGroups, weekdayStats };
    }

    function destroyCharts() {
        [drugRankChartInstance, weekdayChartInstance, flowChartInstance].forEach(inst => {
            if (inst && typeof inst.destroy === 'function') inst.destroy();
        });
        drugRankChartInstance = null;
        weekdayChartInstance = null;
        flowChartInstance = null;
    }

    function renderBiCharts(rankedDrugs, weekdayStatsForChart, flowGroups) {
        destroyCharts();
        if (typeof Chart === 'undefined') return;

        const sortBy = document.getElementById('tstatsSortBy')?.value || 'count';
        const metricField = sortBy === 'qty' ? 'totalQty' : 'transferCount';
        const metricTitle = sortBy === 'qty' ? '調撥總量' : '調撥次數';

        // 1. 藥品 Top 10 排行圖
        const top10Drugs = rankedDrugs.slice(0, 10);
        const drugCtx = document.getElementById('tstatsDrugRankChart')?.getContext('2d');
        if (drugCtx && top10Drugs.length) {
            drugRankChartInstance = new Chart(drugCtx, {
                type: 'bar',
                data: {
                    labels: top10Drugs.map(d => `${d.inv_code} ${d.drug_name}`.slice(0, 18)),
                    datasets: [{
                        label: metricTitle,
                        data: top10Drugs.map(d => d[metricField]),
                        backgroundColor: 'rgba(13, 110, 253, 0.75)',
                        borderColor: 'rgba(13, 110, 253, 1)',
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: { y: { beginAtZero: true } }
                }
            });
        }

        // 2. 週一～週日分布圖（可點選交叉篩選）
        const wdCtx = document.getElementById('tstatsWeekdayChart')?.getContext('2d');
        if (wdCtx) {
            weekdayChartInstance = new Chart(wdCtx, {
                type: 'bar',
                data: {
                    labels: weekdayStatsForChart.map(w => w.label),
                    datasets: [{
                        label: metricTitle,
                        data: weekdayStatsForChart.map(w => w[metricField]),
                        backgroundColor: weekdayStatsForChart.map(w =>
                            activeWeekdayDrill === w.day ? 'rgba(220, 53, 69, 0.85)' : 'rgba(25, 135, 84, 0.72)'
                        ),
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: (_evt, elements) => {
                        if (!elements || !elements.length) return;
                        const idx = elements[0].index;
                        const clickedDay = weekdayStatsForChart[idx]?.day;
                        if (clickedDay === undefined) return;
                        activeWeekdayDrill = activeWeekdayDrill === clickedDay ? null : clickedDay;
                        renderTransferStatsView();
                    },
                    plugins: { legend: { display: false } },
                    scales: { y: { beginAtZero: true } }
                }
            });
        }

        // 3. 各單位流向 Top 8 對比圖
        const topFlows = flowGroups.slice(0, 8);
        const flowCtx = document.getElementById('tstatsFlowChart')?.getContext('2d');
        if (flowCtx && topFlows.length) {
            flowChartInstance = new Chart(flowCtx, {
                type: 'bar',
                data: {
                    labels: topFlows.map(f => f.flow),
                    datasets: [
                        {
                            label: '調撥次數',
                            data: topFlows.map(f => f.totalCount),
                            backgroundColor: 'rgba(13, 110, 253, 0.7)',
                            yAxisID: 'y'
                        },
                        {
                            label: '調撥總量',
                            data: topFlows.map(f => f.totalQty),
                            backgroundColor: 'rgba(255, 193, 7, 0.75)',
                            yAxisID: 'y1'
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                        y: { type: 'linear', position: 'left', beginAtZero: true },
                        y1: { type: 'linear', position: 'right', beginAtZero: true, grid: { drawOnChartArea: false } }
                    }
                }
            });
        }
    }

    function renderTransferStatsView() {
        const container = document.getElementById('tstatsResultContainer');
        const drugBadge = document.getElementById('tstatsDrugCountBadge');
        const txBadge = document.getElementById('tstatsTxCountBadge');
        if (!container) return;

        const filteredRows = getFilteredStatsRows({ ignoreWeekdayDrill: false });
        const chartBaseRows = getFilteredStatsRows({ ignoreWeekdayDrill: true });
        const { rankedDrugs, flowGroups } = computeStatistics(filteredRows);
        const { weekdayStats: weekdayStatsForChart } = computeStatistics(chartBaseRows);

        if (drugBadge) drugBadge.textContent = `${rankedDrugs.length} 項藥品`;
        if (txBadge) txBadge.textContent = `${filteredRows.length} 筆紀錄`;

        if (!filteredRows.length) {
            destroyCharts();
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的調撥統計資料（已排除已作廢與管針調還）</div>';
            return;
        }

        const totalCountSum = rankedDrugs.reduce((s, d) => s + d.transferCount, 0);
        const totalQtySum = rankedDrugs.reduce((s, d) => s + d.totalQty, 0);
        const topFlowText = flowGroups[0] ? `${flowGroups[0].flow}（${flowGroups[0].totalCount}次 / ${flowGroups[0].totalQty}）` : '-';

        const drillBannerHtml = activeWeekdayDrill !== null
            ? `<div class="alert alert-danger py-2 px-3 d-flex justify-content-between align-items-center mb-3 small">
                <div>目前正依圖表交叉篩選：<strong>${API.escapeHtml(getWeekdayLabel(activeWeekdayDrill))}</strong></div>
                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" id="tstatsClearDrillBtn">取消星期交叉篩選</button>
               </div>`
            : '';

        const weekdaySummaryHtml = weekdayStatsForChart.map(w => {
            const top3Text = w.topDrugs.slice(0, 3).map(td => `${td.inv_code} ${td.drug_name} (${td.transferCount}次/${td.totalQty})`).join('、');
            const isSelected = activeWeekdayDrill === w.day;
            return `
                <tr class="${isSelected ? 'table-danger fw-bold' : ''}" style="cursor:pointer;" data-weekday="${w.day}">
                    <td>${API.escapeHtml(w.label)}</td>
                    <td class="text-primary fw-bold">${w.totalCount} 次</td>
                    <td class="text-success fw-bold">${w.totalQty}</td>
                    <td class="text-start small">${API.escapeHtml(top3Text || '-')}</td>
                </tr>
            `;
        }).join('');

        const rankRowsHtml = rankedDrugs.map((d, idx) => {
            const wdNames = Array.from(d.weekdaysSet)
                .sort((a, b) => (a === 0 ? 7 : a) - (b === 0 ? 7 : b))
                .map(getWeekdayLabel)
                .join('、');
            return `
                <tr>
                    <td class="fw-bold">${idx + 1}</td>
                    <td class="font-monospace fw-bold">${API.escapeHtml(d.inv_code)}</td>
                    <td class="text-start fw-bold">${API.escapeHtml(d.drug_name)}</td>
                    <td class="fw-bold text-primary">${d.transferCount} 次</td>
                    <td class="fw-bold text-success">${d.totalQty}</td>
                    <td><span class="badge bg-light text-dark border">${d.flowsSet.size} 個流向</span></td>
                    <td class="text-start small text-muted">${API.escapeHtml(wdNames || '-')}</td>
                </tr>
            `;
        }).join('');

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

            const nursingSubBadges = fg.rawStations.length > 0
                ? `<div class="mb-2 p-2 bg-light border rounded small">
                    <strong class="text-info-emphasis me-2">🏥 各細項護理站／病房明細：</strong>
                    ${fg.rawStations.map(st => `<span class="badge bg-info text-dark me-1 mb-1">${API.escapeHtml(st.rawFlow)}：${st.count}次 / ${st.qty}</span>`).join('')}
                   </div>`
                : '';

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
                        ${nursingSubBadges}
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
            ${drillBannerHtml}

            <!-- KPI 摘要列 -->
            <div class="row g-2 mb-3 text-center">
                <div class="col-6 col-md-3">
                    <div class="p-2 border rounded bg-primary bg-opacity-10">
                        <div class="small text-muted">總調撥次數</div>
                        <div class="fs-5 fw-bold text-primary">${totalCountSum} 次</div>
                    </div>
                </div>
                <div class="col-6 col-md-3">
                    <div class="p-2 border rounded bg-success bg-opacity-10">
                        <div class="small text-muted">總調撥數量</div>
                        <div class="fs-5 fw-bold text-success">${totalQtySum}</div>
                    </div>
                </div>
                <div class="col-6 col-md-3">
                    <div class="p-2 border rounded bg-info bg-opacity-10">
                        <div class="small text-muted">涉及品項數</div>
                        <div class="fs-5 fw-bold text-dark">${rankedDrugs.length} 項</div>
                    </div>
                </div>
                <div class="col-6 col-md-3">
                    <div class="p-2 border rounded bg-warning bg-opacity-10">
                        <div class="small text-muted">最高頻流向</div>
                        <div class="small fw-bold text-dark mt-1">${API.escapeHtml(topFlowText)}</div>
                    </div>
                </div>
            </div>

            <!-- 互動式 BI 圖表區 -->
            <div class="row g-3 mb-4">
                <div class="col-lg-5">
                    <div class="card border-primary h-100">
                        <div class="card-header bg-light fw-bold small text-primary">🏆 藥品調撥 Top 10 排行圖</div>
                        <div class="card-body" style="height: 250px;">
                            <canvas id="tstatsDrugRankChart"></canvas>
                        </div>
                    </div>
                </div>
                <div class="col-lg-4">
                    <div class="card border-success h-100">
                        <div class="card-header bg-light fw-bold small text-success">📅 週一～週日分布圖（點選柱狀交叉篩選）</div>
                        <div class="card-body" style="height: 250px;">
                            <canvas id="tstatsWeekdayChart"></canvas>
                        </div>
                    </div>
                </div>
                <div class="col-lg-3">
                    <div class="card border-warning h-100">
                        <div class="card-header bg-light fw-bold small text-dark">🚚 流向次數／總量對比</div>
                        <div class="card-body" style="height: 250px;">
                            <canvas id="tstatsFlowChart"></canvas>
                        </div>
                    </div>
                </div>
            </div>

            <!-- 週一～週日固定調撥藥品分析表 -->
            <div class="card mb-4 border-success">
                <div class="card-header bg-success bg-opacity-10 d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                    <strong class="text-success">📅 週一～週日調撥習慣與常調藥品（點列可交叉篩選）</strong>
                    <span class="small text-muted">顯示各星期前 3 名常調藥品</span>
                </div>
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        <thead class="table-success">
                            <tr>
                                <th style="width:10%;">星期</th>
                                <th style="width:13%;">調撥次數</th>
                                <th style="width:13%;">調撥總量</th>
                                <th class="text-start">常調藥品 Top 3</th>
                            </tr>
                        </thead>
                        <tbody>${weekdaySummaryHtml}</tbody>
                    </table>
                </div>
            </div>

            <!-- 藥品調撥總排名表 -->
            <div class="card mb-4 border-primary">
                <div class="card-header bg-primary bg-opacity-10 d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                    <strong class="text-primary">🏆 藥品調撥總排名</strong>
                    <span class="small fw-bold">合計調撥次數：${totalCountSum} 次｜合計調撥總量：${totalQtySum}</span>
                </div>
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        <thead class="table-primary">
                            <tr>
                                <th style="width:7%;">排名</th>
                                <th style="width:14%;">藥品代碼</th>
                                <th class="text-start">藥品名稱</th>
                                <th style="width:12%;">調撥次數</th>
                                <th style="width:12%;">調撥總量</th>
                                <th style="width:12%;">涉及流向</th>
                                <th style="width:23%;" class="text-start">出沒星期</th>
                            </tr>
                        </thead>
                        <tbody>${rankRowsHtml}</tbody>
                    </table>
                </div>
            </div>

            <!-- 各單位流向藥品統計 -->
            <div>
                <h6 class="fw-bold text-secondary mb-2">🚚 各單位流向藥品統計</h6>
                ${flowCardsHtml}
            </div>
        `;

        renderBiCharts(rankedDrugs, weekdayStatsForChart, flowGroups);

        document.getElementById('tstatsClearDrillBtn')?.addEventListener('click', () => {
            activeWeekdayDrill = null;
            renderTransferStatsView();
        });

        container.querySelectorAll('tbody tr[data-weekday]').forEach(tr => {
            tr.addEventListener('click', () => {
                const dNum = Number(tr.getAttribute('data-weekday'));
                if (Number.isNaN(dNum)) return;
                activeWeekdayDrill = activeWeekdayDrill === dNum ? null : dNum;
                renderTransferStatsView();
            });
        });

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
        const filteredRows = getFilteredStatsRows({ ignoreWeekdayDrill: false });
        if (!filteredRows.length) {
            Swal.fire('無資料可匯出', '目前條件下沒有可匯出的調撥統計資料', 'info');
            return;
        }

        const { rankedDrugs, flowGroups, weekdayStats } = computeStatistics(filteredRows);
        const startDate = document.getElementById('tstatsStartDate')?.value || '';
        const endDate = document.getElementById('tstatsEndDate')?.value || '';
        const ctrlMode = document.getElementById('tstatsCtrlMode')?.value || 'non_ctrl';
        const lines = [];

        lines.push(['【藥品調撥總排名】', `區間：${startDate || '不限'} ~ ${endDate || '不限'}`, `類別：${ctrlMode}`].map(v => `"${String(v).replace(/"/g, '""')}"`).join(','));
        lines.push(['排名', '藥品代碼', '藥品名稱', '調撥次數', '調撥總量', '涉及流向數', '出沒星期'].map(v => `"${v}"`).join(','));
        rankedDrugs.forEach((d, idx) => {
            const wdNames = Array.from(d.weekdaysSet)
                .sort((a, b) => (a === 0 ? 7 : a) - (b === 0 ? 7 : b))
                .map(getWeekdayLabel)
                .join('、');
            lines.push([
                idx + 1,
                d.inv_code,
                d.drug_name,
                d.transferCount,
                d.totalQty,
                d.flowsSet.size,
                wdNames
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
        });

        lines.push('');
        lines.push(['【週一～週日統計】'].map(v => `"${v}"`).join(','));
        lines.push(['星期', '調撥次數', '調撥總量', '常調藥品 Top 3'].map(v => `"${v}"`).join(','));
        weekdayStats.forEach(w => {
            const top3Text = w.topDrugs.slice(0, 3).map(td => `${td.inv_code} ${td.drug_name} (${td.transferCount}次/${td.totalQty})`).join('、');
            lines.push([w.label, w.totalCount, w.totalQty, top3Text].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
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
            rebuildFlowCheckboxes();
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
        if (sEl && !sEl.value) sEl.value = getTaipeiDateStr(29);
        if (eEl && !eEl.value) eEl.value = today;
        renderWeekdayCheckboxes();
        renderSelectedDrugTags();
        await fetchAndRenderTransferStats();
    };

    document.addEventListener('DOMContentLoaded', () => {
        renderWeekdayCheckboxes();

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

        document.getElementById('tstatsWeekdayAllBtn')?.addEventListener('click', () => {
            selectedWeekdays = new Set(WEEKDAY_ITEMS.map(w => w.day));
            renderWeekdayCheckboxes();
            renderTransferStatsView();
        });

        document.getElementById('tstatsWeekdayClearBtn')?.addEventListener('click', () => {
            selectedWeekdays.clear();
            activeWeekdayDrill = null;
            renderWeekdayCheckboxes();
            renderTransferStatsView();
        });

        ['tstatsCtrlMode', 'tstatsDeptScope'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', () => {
                activeWeekdayDrill = null;
                rebuildFlowCheckboxes();
                renderTransferStatsView();
            });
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
