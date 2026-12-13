// js/storage_lookup.js
(function () {
    const INVENTORY_API_URL = 'https://femh-inventory-api.femhpwise.com';
    const STORAGE_TRACKER_KEY = 'femh_no_storage_tracker_v1';

    const UNIT_CODE_TO_DEPT = {
        BA: '門診藥局',
        BF: '住院藥局',
        BE: '急診藥局',
        BG: '調配藥局'
    };

    const DEPT_TO_UNIT_CODES = {
        '門診藥局': ['BA'],
        '住院藥局': ['BF'],
        '急診藥局': ['BE'],
        '調配藥局': ['BG']
    };

    let catalogCache = [];
    let selectedDrugKey = '';
    let isCheckingNoStorage = false;

    function esc(v) {
        if (window.API && typeof window.API.escapeHtml === 'function') {
            return window.API.escapeHtml(v);
        }
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeCode(v) {
        return String(v || '').trim().toUpperCase();
    }

    function fuzzyMatch(text, rawQuery) {
        const q = String(rawQuery || '').trim().toLowerCase();
        if (!q) return true;
        const tokens = q.split(/\s+/).filter(Boolean);
        const target = String(text || '').toLowerCase();
        return tokens.every(tok => target.includes(tok));
    }

    function loadTrackerState() {
        try {
            return JSON.parse(localStorage.getItem(STORAGE_TRACKER_KEY)) || { entries: {}, lastCheckedAt: '' };
        } catch (_) {
            return { entries: {}, lastCheckedAt: '' };
        }
    }

    function saveTrackerState(state) {
        localStorage.setItem(STORAGE_TRACKER_KEY, JSON.stringify(state));
        updateLastCheckedBadge(state.lastCheckedAt);
    }

    function updateLastCheckedBadge(ts) {
        const el = document.getElementById('storageLastCheckLabel');
        if (el) {
            el.textContent = ts ? `上次手動檢查：${ts}` : '尚未執行手動檢查';
        }
    }

    async function fetchInventoryCatalogFromWorker() {
        const res = await fetch(INVENTORY_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'getDrugMasterWithLocations' })
        });
        if (!res.ok) throw new Error(`盤點系統連線失敗 (${res.status})`);
        const data = await res.json();
        if (!data || !data.success || !Array.isArray(data.data)) {
            throw new Error(data?.message || '無法取得盤點表資料');
        }
        return data.data;
    }

    async function ensureCatalogLoaded(force = false) {
        if (!force && catalogCache.length > 0) return catalogCache;
        const rawList = await fetchInventoryCatalogFromWorker();

        catalogCache = rawList.map(item => {
            const rawLocs = Array.isArray(item.locations) ? item.locations : [];
            const tableMap = new Map();

            rawLocs.forEach(loc => {
                const deptName = UNIT_CODE_TO_DEPT[normalizeCode(loc.unitCode)] || String(loc.unitName || loc.unitCode || '其他').trim();
                const tName = String(loc.tableName || loc.tableId || '').trim();
                if (!tName) return;
                const key = `${deptName}__${tName}`;
                if (!tableMap.has(key)) {
                    tableMap.set(key, {
                        deptName,
                        unitCode: normalizeCode(loc.unitCode),
                        tableId: String(loc.tableId || '').trim(),
                        tableName: tName,
                        slotCount: 0
                    });
                }
                tableMap.get(key).slotCount += 1;
            });

            const tables = Array.from(tableMap.values());
            return {
                inv_code: String(item.inv_code || '').trim(),
                price_code: String(item.price_code || '').trim(),
                drug_name: String(item.drug_name || '').trim(),
                drug_status: String(item.drug_status || '0').trim(),
                table_count: tables.length,
                tables
            };
        });

        return catalogCache;
    }

    function findDrugEntry(drugCode, priceCode = '') {
        const targetInv = normalizeCode(drugCode);
        const targetPrice = normalizeCode(priceCode);
        return catalogCache.find(d => {
            const inv = normalizeCode(d.inv_code);
            const pri = normalizeCode(d.price_code);
            return (targetInv && inv === targetInv) ||
                   (targetInv && pri === targetInv) ||
                   (targetPrice && pri === targetPrice) ||
                   (targetPrice && inv === targetPrice);
        }) || null;
    }

    function getDeptTableNames(deptName, drugCode, priceCode = '') {
        const cleanDept = String(deptName || '').trim();
        if (!cleanDept || cleanDept === '藥品管理組') return [];
        const drug = findDrugEntry(drugCode, priceCode);
        if (!drug) return [];
        return drug.tables
            .filter(t => t.deptName === cleanDept)
            .map(t => t.tableName);
    }

    async function fetchAllNonVoidTransfers() {
        if (typeof API?.get === 'function') {
            const rows = await API.get('getTransactions', { category: '調撥' }).catch(() => null);
            if (Array.isArray(rows)) {
                return rows.filter(r => String(r.record_status || '').trim() !== '已作廢');
            }
        }
        return Array.isArray(window.transferList)
            ? window.transferList.filter(r => String(r.record_status || '').trim() !== '已作廢')
            : [];
    }

    /**
     * 手動檢查「無儲位累計」按鈕觸發：
     * - 僅針對非「藥品管理組」調撥計算撥入單位過去所有來源撥入累計
     * - 若某日檢查時該藥品在該單位已有盤點表，移除過去無儲位累計
     * - 直到盤點表消失後，才重新開始累計後續無儲位時期的撥入數量
     */
    window.runManualNoStorageCheck = async function () {
        if (isCheckingNoStorage) return;
        isCheckingNoStorage = true;
        const btn = document.getElementById('btnManualNoStorageCheck');
        if (btn) btn.disabled = true;

        try {
            await ensureCatalogLoaded(true);
            const transfers = await fetchAllNonVoidTransfers();
            const state = loadTrackerState();
            const entries = state.entries || {};

            const nonMgmtTransfers = transfers
                .filter(t => {
                    const outD = String(t.out_dept || '').trim();
                    const inD = String(t.in_dept || '').trim();
                    return outD !== '藥品管理組' && inD !== '藥品管理組' && inD !== '';
                })
                .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));

            const inSumMap = new Map();
            nonMgmtTransfers.forEach(t => {
                const inD = String(t.in_dept || '').trim();
                const code = normalizeCode(t.inv_code || t.price_code);
                if (!inD || !code) return;
                const qty = Math.abs(Number(t.quantity || 0));
                const key = `${inD}__${code}`;
                inSumMap.set(key, (inSumMap.get(key) || 0) + qty);
            });

            const allKeys = new Set([...Object.keys(entries), ...inSumMap.keys()]);
            let resetCount = 0;
            let activeNoStorageCount = 0;

            allKeys.forEach(key => {
                const [deptName, code] = key.split('__');
                const currentTables = getDeptTableNames(deptName, code);
                const hasStorageNow = currentTables.length > 0;
                const prevEntry = entries[key] || {
                    deptName,
                    drugCode: code,
                    hasStorage: false,
                    baselineTotal: 0,
                    noStorageCumulative: 0
                };

                const currentTotalIn = inSumMap.get(key) || 0;

                if (hasStorageNow) {
                    // 已有儲位／盤點表：移除過去所有無儲位累計，並記錄目前累計為基準
                    if (prevEntry.noStorageCumulative > 0 || !prevEntry.hasStorage) {
                        resetCount += 1;
                    }
                    entries[key] = {
                        deptName,
                        drugCode: code,
                        hasStorage: true,
                        baselineTotal: currentTotalIn,
                        noStorageCumulative: 0
                    };
                } else {
                    // 目前無儲位／盤點表
                    if (prevEntry.hasStorage) {
                        // 剛從「有儲位」變成「儲位消失」：以當下累計作為新基準，重新起算無儲位累計
                        entries[key] = {
                            deptName,
                            drugCode: code,
                            hasStorage: false,
                            baselineTotal: currentTotalIn,
                            noStorageCumulative: 0
                        };
                    } else {
                        const base = Number(prevEntry.baselineTotal || 0);
                        const delta = Math.max(0, currentTotalIn - base);
                        entries[key] = {
                            deptName,
                            drugCode: code,
                            hasStorage: false,
                            baselineTotal: base,
                            noStorageCumulative: delta
                        };
                    }
                    activeNoStorageCount += 1;
                }
            });

            const nowStr = new Date().toLocaleString('zh-TW', { hour12: false }).replace(/\//g, '-');
            state.entries = entries;
            state.lastCheckedAt = nowStr;
            saveTrackerState(state);

            renderCatalogTable();

            if (typeof Swal !== 'undefined') {
                await Swal.fire({
                    icon: 'success',
                    title: '已完成無儲位累計手動檢查',
                    html: `
                        <div class="text-start small">
                            <div>• 檢查時間：<strong>${esc(nowStr)}</strong></div>
                            <div>• 已有儲位並清除舊累計：<strong>${resetCount}</strong> 筆</div>
                            <div>• 目前無儲位累計追蹤中：<strong>${activeNoStorageCount}</strong> 筆</div>
                        </div>
                    `
                });
            }
        } catch (err) {
            if (typeof Swal !== 'undefined') {
                await Swal.fire('檢查失敗', err.message || '無法完成無儲位累計檢查', 'error');
            }
        } finally {
            isCheckingNoStorage = false;
            if (btn) btn.disabled = false;
        }
    };

    /**
     * 調撥刷條碼／建檔前驗證：
     * 1. 出庫方非「藥品管理組」且無對應盤點表 -> 提示並阻擋當下調撥
     * 2. 撥入方無對應盤點表，且為返還原單位或返還「藥品管理組」時，若本次數量大於無儲位累計 -> 跳提示確認
     */
    window.validateTransferWithStorage = async function (payload) {
        await ensureCatalogLoaded(false);

        const outDept = String(payload?.out_dept || '').trim();
        const inDept = String(payload?.in_dept || '').trim();
        const drugCode = String(payload?.inv_code || '').trim();
        const priceCode = String(payload?.price_code || '').trim();
        const drugName = String(payload?.drug_name || drugCode).trim();
        const actionType = String(payload?.action_type || '').trim();
        const qty = Math.abs(Number(payload?.quantity || 0));

        // 1. 出庫方檢查（只有藥品管理組可無視儲位規定）
        if (outDept && outDept !== '藥品管理組') {
            const outTables = getDeptTableNames(outDept, drugCode, priceCode);
            if (!outTables.length) {
                if (typeof Swal !== 'undefined') {
                    await Swal.fire({
                        icon: 'warning',
                        title: '出庫單位無該藥品儲位',
                        text: `「${outDept}」目前沒有「${drugName}」所屬的盤點表／儲位，當下無法完成調撥。`
                    });
                } else {
                    alert(`「${outDept}」沒有「${drugName}」的儲位，無法完成調撥。`);
                }
                return false;
            }
        }

        // 2. 撥入方無儲位且屬於返回原單位或返還藥品管理組的數量防呆
        if (inDept) {
            const inTables = getDeptTableNames(inDept, drugCode, priceCode);
            const isReturnToMgmt = inDept === '藥品管理組';
            const isReturnAction = actionType.includes('返還') || actionType.includes('退回') || actionType.includes('返回');

            let isReturnToOrigin = false;
            if (!isReturnToMgmt && inTables.length === 0 && Array.isArray(window.transferList)) {
                const normDrug = normalizeCode(drugCode || priceCode);
                isReturnToOrigin = window.transferList.some(r =>
                    String(r.record_status || '').trim() !== '已作廢' &&
                    String(r.in_dept || '').trim() === inDept &&
                    String(r.out_dept || '').trim() === outDept &&
                    normalizeCode(r.inv_code || r.price_code) === normDrug
                );
            }

            if (inTables.length === 0 && (isReturnToMgmt || isReturnToOrigin || isReturnAction)) {
                const state = loadTrackerState();
                const normDrug = normalizeCode(drugCode || priceCode);
                const trackerEntry = state.entries?.[`${inDept}__${normDrug}`];
                const cumulativeNoStorageQty = Number(trackerEntry?.noStorageCumulative || 0);

                if (qty > cumulativeNoStorageQty) {
                    if (typeof Swal !== 'undefined') {
                        const res = await Swal.fire({
                            icon: 'question',
                            title: '返還／退回數量大於無儲位撥入累計',
                            html: `
                                <div class="text-start small">
                                    <div>• 藥品：<strong>${esc(drugName)}</strong></div>
                                    <div>• 撥入單位：<strong>${esc(inDept)}</strong>（目前無對應盤點表）</div>
                                    <div>• 無儲位時期撥入累計：<strong>${cumulativeNoStorageQty}</strong></div>
                                    <div>• 本次調撥數量：<strong class="text-danger">${qty}</strong></div>
                                    <div class="mt-2">本次數量已大於過去無儲位撥入累計數量，是否仍要完成建檔？</div>
                                </div>
                            `,
                            showCancelButton: true,
                            confirmButtonText: '確認完成建檔',
                            cancelButtonText: '取消'
                        });
                        return !!res.isConfirmed;
                    }
                    return confirm(`「${drugName}」本次數量 (${qty}) 大於無儲位時期撥入累計 (${cumulativeNoStorageQty})，確定仍要完成建檔嗎？`);
                }
            }
        }

        return true;
    };

    function hideDropdown() {
        const dd = document.getElementById('storageLookupDropdown');
        if (dd) dd.style.display = 'none';
    }

    window.onStorageLookupSearchInput = function () {
        const input = document.getElementById('storageLookupSearch');
        const dd = document.getElementById('storageLookupDropdown');
        const rawVal = String(input?.value || '');
        const kw = rawVal.trim().toLowerCase();

        if (selectedDrugKey) selectedDrugKey = '';
        renderCatalogTable();

        if (!dd) return;
        if (!kw) {
            dd.style.display = 'none';
            return;
        }

        const matches = catalogCache
            .filter(item => fuzzyMatch(`${item.inv_code} ${item.price_code} ${item.drug_name}`, kw))
            .slice(0, 25);

        if (!matches.length) {
            dd.innerHTML = '<div class="p-2 small text-muted">查無相符藥品</div>';
            dd.style.display = 'block';
            return;
        }

        window.__storageLookupItems = matches;
        dd.innerHTML = matches.map((item, idx) => `
            <div class="search-dropdown-item p-2 border-bottom" style="cursor:pointer;" onclick="selectStorageLookupItem(${idx})">
                <div class="fw-bold text-primary small">${esc(item.drug_name)}</div>
                <div class="small text-muted">
                    加P：<strong>${esc(item.inv_code || '-')}</strong>｜批價：${esc(item.price_code || '-')}｜
                    <span class="badge ${item.table_count > 0 ? 'bg-success' : 'bg-secondary'}">盤點表 ${item.table_count}</span>
                </div>
            </div>
        `).join('');
        dd.style.display = 'block';
    };

    window.selectStorageLookupItem = function (idx) {
        const item = (window.__storageLookupItems || [])[idx];
        if (!item) return;
        const key = normalizeCode(item.inv_code || item.price_code);
        selectedDrugKey = key;
        const input = document.getElementById('storageLookupSearch');
        if (input) input.value = `${item.drug_name} (${key})`;
        hideDropdown();
        renderCatalogTable();
    };

    window.clearStorageLookupSearch = function () {
        selectedDrugKey = '';
        const input = document.getElementById('storageLookupSearch');
        const filterSel = document.getElementById('storageLookupFilter');
        if (input) input.value = '';
        if (filterSel) filterSel.value = 'ALL';
        hideDropdown();
        renderCatalogTable();
    };

    window.openStorageTablesModal = function (idx) {
        const item = catalogCache[idx];
        if (!item) return;

        const titleEl = document.getElementById('storageTablesModalTitle');
        const subEl = document.getElementById('storageTablesModalSubtitle');
        const bodyEl = document.getElementById('storageTablesModalBody');
        if (!bodyEl) return;

        if (titleEl) titleEl.textContent = item.drug_name || '藥品所屬盤點表明細';
        if (subEl) subEl.textContent = `加P代碼：${item.inv_code || '-'}｜批價代碼：${item.price_code || '-'}｜盤點表總數：${item.table_count}`;

        if (!item.tables.length) {
            bodyEl.innerHTML = '<div class="alert alert-secondary text-center mb-0">此藥品目前在各調劑單位皆尚無設定盤點表</div>';
        } else {
            const grouped = new Map();
            item.tables.forEach(t => {
                if (!grouped.has(t.deptName)) grouped.set(t.deptName, []);
                grouped.get(t.deptName).push(t);
            });

            bodyEl.innerHTML = Array.from(grouped.entries()).map(([deptName, list]) => `
                <div class="card border mb-3">
                    <div class="card-header bg-dark text-white py-2 px-3 d-flex justify-content-between align-items-center">
                        <span class="fw-bold">${esc(deptName)}</span>
                        <span class="badge bg-light text-dark">${list.length} 個盤點表</span>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-sm table-hover align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th>盤點表名稱</th>
                                    <th class="text-center" style="width:120px;">位置數</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${list.map(t => `
                                    <tr>
                                        <td class="fw-bold text-primary">${esc(t.tableName)}</td>
                                        <td class="text-center">${esc(String(t.slotCount))}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `).join('');
        }

        const modalEl = document.getElementById('storageTablesModal');
        if (modalEl && window.bootstrap?.Modal) {
            window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
        }
    };

    function renderCatalogTable() {
        const tbody = document.getElementById('storageLookupTbody');
        const countEl = document.getElementById('storageLookupCount');
        const totalEl = document.getElementById('storageLookupTotal');
        if (!tbody) return;

        const kw = document.getElementById('storageLookupSearch')?.value || '';
        const filterVal = document.getElementById('storageLookupFilter')?.value || 'ALL';

        const filtered = catalogCache.filter((item, origIdx) => {
            item.__origIdx = origIdx;
            if (filterVal === 'HAS_TABLE' && item.table_count === 0) return false;
            if (filterVal === 'NO_TABLE' && item.table_count > 0) return false;

            if (selectedDrugKey) {
                return normalizeCode(item.inv_code) === selectedDrugKey || normalizeCode(item.price_code) === selectedDrugKey;
            }
            return fuzzyMatch(`${item.inv_code} ${item.price_code} ${item.drug_name}`, kw);
        });

        if (countEl) countEl.textContent = String(filtered.length);
        if (totalEl) totalEl.textContent = String(catalogCache.length);

        if (!filtered.length) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">查無符合條件的藥品資料</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map(item => `
            <tr>
                <td class="text-center fw-bold text-nowrap">${esc(item.inv_code || '-')}</td>
                <td class="text-center text-nowrap">${esc(item.price_code || '-')}</td>
                <td class="fw-bold">${esc(item.drug_name || '-')}</td>
                <td class="text-center text-nowrap">
                    <button type="button" class="btn btn-sm ${item.table_count > 0 ? 'btn-success' : 'btn-outline-secondary'} fw-bold px-3 rounded-pill" onclick="openStorageTablesModal(${item.__origIdx})">
                        ${item.table_count}
                    </button>
                </td>
            </tr>
        `).join('');
    }

    window.initStorageLookupView = async function () {
        const state = loadTrackerState();
        updateLastCheckedBadge(state.lastCheckedAt);

        const tbody = document.getElementById('storageLookupTbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">載入藥品與盤點表資料中...</td></tr>';

        try {
            await ensureCatalogLoaded(false);
            renderCatalogTable();
        } catch (err) {
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4 text-danger fw-bold">載入失敗：${esc(err.message)}</td></tr>`;
            }
        }
    };

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#storageLookupSearch') && !e.target.closest('#storageLookupDropdown')) {
            hideDropdown();
        }
    });
})();
