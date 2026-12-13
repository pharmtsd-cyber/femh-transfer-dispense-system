// js/storage_lookup.js
(function () {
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

    function updateLastCheckedBadge(ts) {
        const el = document.getElementById('storageLastCheckLabel');
        if (el) {
            el.textContent = ts ? `上次手動檢查：${ts}` : '尚未執行手動檢查';
        }
    }

    async function ensureCatalogLoaded(force = false) {
        if (!force && catalogCache.length > 0) return catalogCache;
        const res = await API.get('getDrugStorageTables');
        const list = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
        catalogCache = list.map(item => ({
            inv_code: String(item.inv_code || '').trim(),
            price_code: String(item.price_code || '').trim(),
            drug_name: String(item.drug_name || '').trim(),
            drug_status: String(item.drug_status || '0').trim(),
            table_count: Number(item.table_count ?? (item.tables || []).length ?? 0),
            tables: Array.isArray(item.tables) ? item.tables : []
        }));
        return catalogCache;
    }

    window.runManualNoStorageCheck = async function () {
        if (isCheckingNoStorage) return;
        isCheckingNoStorage = true;
        const btn = document.getElementById('btnManualNoStorageCheck');
        if (btn) btn.disabled = true;

        try {
            const res = await API.post('runManualNoStorageCheck', {});
            await ensureCatalogLoaded(true);
            renderCatalogTable();
            updateLastCheckedBadge(res?.checkedAt || '');

            if (typeof Swal !== 'undefined') {
                await Swal.fire({
                    icon: 'success',
                    title: '已完成無儲位累計手動檢查',
                    html: `
                        <div class="text-start small">
                            <div>• 檢查時間：<strong>${esc(res?.checkedAt || '-')}</strong></div>
                            <div>• 已有盤點表並清除舊累計：<strong>${Number(res?.resetCount || 0)}</strong> 筆</div>
                            <div>• 目前無儲位累計追蹤中：<strong>${Number(res?.activeNoStorageCount || 0)}</strong> 筆</div>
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

    window.validateTransferWithStorage = async function (payload) {
        const res = await API.post('validateTransferWithStorage', payload || {});
        if (!res || res.allowed === false) {
            const msg = res?.blockReason || '出庫單位沒有該藥品所屬的盤點表／儲位，當下無法完成調撥。';
            if (typeof Swal !== 'undefined') {
                await Swal.fire({
                    icon: 'warning',
                    title: '無法完成調撥',
                    text: msg
                });
            } else {
                alert(msg);
            }
            return false;
        }

        if (res.needConfirm) {
            const drugName = String(payload?.drug_name || payload?.inv_code || '').trim();
            const inDept = String(res.inDept || payload?.in_dept || '').trim();
            const cumulativeQty = Number(res.cumulativeQty || 0);
            const qty = Number(res.qty || payload?.quantity || 0);

            if (typeof Swal !== 'undefined') {
                const ask = await Swal.fire({
                    icon: 'question',
                    title: '返還／退回數量大於無儲位撥入累計',
                    html: `
                        <div class="text-start small">
                            <div>• 藥品：<strong>${esc(drugName)}</strong></div>
                            <div>• 撥入單位：<strong>${esc(inDept)}</strong>（目前無對應盤點表）</div>
                            <div>• 無儲位時期撥入累計：<strong>${cumulativeQty}</strong></div>
                            <div>• 本次調撥數量：<strong class="text-danger">${qty}</strong></div>
                            <div class="mt-2">本次數量已大於過去無儲位撥入累計數量，是否仍要完成建檔？</div>
                        </div>
                    `,
                    showCancelButton: true,
                    confirmButtonText: '確認完成建檔',
                    cancelButtonText: '取消'
                });
                return !!ask.isConfirmed;
            }
            return confirm(`「${drugName}」本次數量 (${qty}) 大於無儲位時期撥入累計 (${cumulativeQty})，確定仍要完成建檔嗎？`);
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
        const kw = String(input?.value || '').trim().toLowerCase();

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

    window.renderCatalogTable = function () {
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
    };

    window.initStorageLookupView = async function () {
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
```[cite: 24]

---

### 2. `js/app.js`（全部取代更新）

```javascript
// js/app.js
window.realUserDB = [];
window.realDrugDB = [];
window.ctrlDrugDB = [];
window.allCtrlDrugsDB = [];
window.allCtrlBarcodesDB = [];
window.sysParamsDB = [];
window.transferUnitsDB = [];
window.currentUser = {};
window.workMode = 'personal';
window.ctrlSystemStatus = 'LOCKED_PRE';
window.keyCustodyLocked = false;

let isLoggingIn = false;
let isFetchingSystemData = false;

document.addEventListener('DOMContentLoaded', async () => {
    bindBaseUIEvents();
    await fetchSystemData();
    focusEmpIdInput();
});

function focusEmpIdInput() {
    setTimeout(() => {
        const empInput = document.getElementById('empIdInput');
        if (empInput && !empInput.disabled) {
            empInput.focus();
        }
    }, 30);
}

function resetLoginInputsAndFocus() {
    const empIdInput = document.getElementById('empIdInput');
    const pwdInput = document.getElementById('pwdInput');
    if (empIdInput) empIdInput.value = '';
    if (pwdInput) pwdInput.value = '';
    focusEmpIdInput();
}

function bindBaseUIEvents() {
    const sidebarToggleBtn = document.getElementById('sidebarToggleBtn');
    const sidebarMenu = document.getElementById('sidebarMenu');
    if (sidebarToggleBtn && sidebarMenu) {
        sidebarToggleBtn.addEventListener('click', () => {
            sidebarMenu.classList.toggle('sidebar-collapsed');
        });
    }

    const stationSelect = document.getElementById('stationSelect');
    if (stationSelect) {
        stationSelect.addEventListener('change', (e) => {
            localStorage.setItem('workStation', e.target.value);
            applyTheme(e.target.value);
            focusEmpIdInput();
        });
    }

    const modeSwitch = document.getElementById('workModeSwitch');
    if (modeSwitch) {
        modeSwitch.addEventListener('change', (e) => {
            window.workMode = e.target.checked ? 'public' : 'personal';
            document.body.classList.toggle('mode-public', e.target.checked);
            const modeLabel = document.getElementById('workModeLabel');
            if (modeLabel) {
                modeLabel.innerText = e.target.checked ? '🌍 公用機台模式' : '🔒 個人鎖定模式';
            }
            window.applyTransWorkModeChange?.();
            window.applyCtrlWorkModeChange?.();
            window.applyCtrlRetWorkModeChange?.();
        });
    }

    const empIdInput = document.getElementById('empIdInput');
    const pwdInput = document.getElementById('pwdInput');

    if (empIdInput) {
        empIdInput.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const val = empIdInput.value.trim().toUpperCase();
            if (!val) {
                focusEmpIdInput();
                return;
            }
            empIdInput.value = val;
            pwdInput?.focus();
        });
    }

    if (pwdInput) {
        pwdInput.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            handleLogin();
        });
    }

    document.getElementById('loginBtn')?.addEventListener('click', handleLogin);
    document.getElementById('logoutBtn')?.addEventListener('click', () => location.reload());
    document.getElementById('navWorkItemSetupTab')?.classList.add('hidden');
    document.getElementById('content-work-item-setup')?.classList.add('hidden');

    document.querySelectorAll('#mainTabs .nav-link').forEach(tab => {
        tab.addEventListener('click', async (e) => {
            e.preventDefault();
            await switchTab(e.currentTarget.dataset.tab);
        });
    });
}

function applyTheme(station) {
    const st = String(station || '');
    document.body.className = window.workMode === 'public' ? 'mode-public' : '';
    if (st.includes('門診')) document.body.classList.add('theme-opd');
    else if (st.includes('急診')) document.body.classList.add('theme-er');
    else if (st.includes('住院')) document.body.classList.add('theme-ipd');
    else if (st.includes('調配')) document.body.classList.add('theme-prep');
    else document.body.classList.add('theme-store');
}

async function fetchSystemData() {
    if (isFetchingSystemData) return;
    isFetchingSystemData = true;

    const loginBtn = document.getElementById('loginBtn');
    if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.innerText = "載入系統主檔中...";
    }

    try {
        const [users, drugs, ctrlDrugs, sysParams, units] = await Promise.all([
            API.get("getUsers"),
            API.get("getDrugs"),
            API.get("getCtrlDrugs"),
            API.get("getSysParams"),
            API.get("getTransferUnits").catch(() => [])
        ]);

        const ctrlPayload = Array.isArray(ctrlDrugs)
            ? { drugs: ctrlDrugs, allBarcodes: [] }
            : (ctrlDrugs || {});

        window.realUserDB = (Array.isArray(users) ? users : []).map(u => ({
            ...u,
            empId: u.user_id,
            isSupervisor: u.mgmt_role === '單位主管' || u.is_admin === '是',
            isSmartMgmt: (u.department || '').includes('管理') || (u.department || '').includes('藥庫')
        }));
        window.realDrugDB = Array.isArray(drugs) ? drugs : [];
        window.allCtrlDrugsDB = Array.isArray(ctrlPayload.drugs) ? ctrlPayload.drugs : [];
        window.allCtrlBarcodesDB = Array.isArray(ctrlPayload.allBarcodes) ? ctrlPayload.allBarcodes : [];
        window.ctrlDrugDB = window.allCtrlDrugsDB.filter(d => d.status === '可用' || d.status === '啟用');
        window.sysParamsDB = Array.isArray(sysParams) ? sysParams : [];
        window.transferUnitsDB = Array.isArray(units) ? units : [];

        populateStationAndTransferSelects();
    } catch (err) {
        populateStationAndTransferSelects();
        alert("系統資料載入失敗：" + (err?.message || '未知錯誤'));
    } finally {
        isFetchingSystemData = false;
        if (loginBtn) {
            loginBtn.disabled = false;
            loginBtn.innerText = "登入驗證";
        }
    }
}

window.populateStationAndTransferSelects = function() {
    const stationSelect = document.getElementById('stationSelect');
    const allUnits = Array.isArray(window.transferUnitsDB) ? window.transferUnitsDB : [];

    let pharmacyUnits = allUnits.filter(u => (u.unit_category || '').trim() === '藥學部');
    if (!pharmacyUnits.length) {
        pharmacyUnits = allUnits.filter(u => (u.unit_name || '').includes('藥局') || (u.unit_name || '').includes('急診'));
    }

    const fallbackStations = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

    if (stationSelect) {
        stationSelect.disabled = false;
        if (pharmacyUnits.length) {
            stationSelect.innerHTML = pharmacyUnits
                .map(u => `<option value="${API.escapeHtml(u.unit_name)}">${API.escapeHtml(u.unit_name)}</option>`)
                .join('');
        } else {
            stationSelect.innerHTML = fallbackStations
                .map(name => `<option value="${API.escapeHtml(name)}">${API.escapeHtml(name)}</option>`)
                .join('');
        }

        const savedStation = localStorage.getItem('workStation');
        if (savedStation && Array.from(stationSelect.options).some(o => o.value === savedStation)) {
            stationSelect.value = savedStation;
        } else if (stationSelect.options.length > 0) {
            stationSelect.value = stationSelect.options[0].value;
        }
        applyTheme(stationSelect.value);
    }

    const catOrder = ['藥學部', '護理部', '其他單位'];
    const dynamicCats = Array.from(new Set(allUnits.map(u => u.unit_category).filter(Boolean)));
    const orderedCats = [
        ...catOrder.filter(c => dynamicCats.includes(c)),
        ...dynamicCats.filter(c => !catOrder.includes(c))
    ];

    const buildOptGroupHtml = (includeAll = false) => {
        let html = includeAll ? '<option value="全部">全部單位</option>' : '';
        orderedCats.forEach(cat => {
            const list = allUnits.filter(u => u.unit_category === cat);
            if (list.length > 0) {
                html += `<optgroup label="── ${API.escapeHtml(cat)} ──">`;
                list.forEach(u => {
                    html += `<option value="${API.escapeHtml(u.unit_name)}">${API.escapeHtml(u.unit_name)}</option>`;
                });
                html += `</optgroup>`;
            }
        });
        return html;
    };

    ['outDept', 'inDept'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = buildOptGroupHtml(false);
    });
    ['transHistOutDept', 'transHistInDept'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = buildOptGroupHtml(true);
    });

    window.applyTransferDefaultDepts?.();
};

window.syncCtrlWorkLockUI = function(
    overlayIds = ['ctrlSystemLockOverlay1', 'ctrlSystemLockOverlay2'],
    messageIds = ['ctrlLockMessage1', 'ctrlLockMessage2']
) {
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    const isExemptStation = station === '急診藥局' || station === '調配藥局';

    if (isExemptStation) {
        window.keyCustodyLocked = false;
        overlayIds.forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.classList.add('hidden');
        });
        return true;
    }

    const isKeyLocked = typeof window.evaluateKeyLockForStation === 'function'
        ? window.evaluateKeyLockForStation(station)
        : false;

    const status = window.ctrlSystemStatus || 'LOCKED_PRE';
    const isLocked = isKeyLocked || (status !== 'OPEN');

    let message = '⚠️ 目前尚未完成「開門班」交接確認，請先完成交接後再作業。';
    if (isKeyLocked) {
        message = '🔒 已完成保管鑰匙交接：調劑作業已鎖定／退藥作業已鎖定，需完成開門班作業才可啟用。';
    } else if (status === 'LOCKED_POST') {
        message = '⛔ 最新一筆交接為「關門班」，需先完成「開門班」交接確認始可作業。';
    }

    overlayIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('hidden', !isLocked);
    });

    messageIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.innerText = message;
    });

    return !isLocked;
};

window.ensureCtrlOperationUnlocked = async function(actionLabel = '管制藥作業') {
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    if (station === '急診藥局' || station === '調配藥局') {
        return true;
    }

    const isUnlocked = window.syncCtrlWorkLockUI();
    if (isUnlocked) return true;

    const isKeyLocked = typeof window.evaluateKeyLockForStation === 'function'
        ? window.evaluateKeyLockForStation(station)
        : false;

    const msg = isKeyLocked
        ? '目前已完成保管鑰匙交接（調劑作業已鎖定／退藥作業已鎖定），需完成開門班作業才能執行' + actionLabel + '。'
        : (window.ctrlSystemStatus === 'LOCKED_POST'
            ? '目前最新一筆交接為「關門班」，需先完成「開門班」交接確認才能執行' + actionLabel + '。'
            : '目前尚未完成「開門班」交接確認，請先完成交接才能執行' + actionLabel + '。');

    if (typeof Swal !== 'undefined') {
        await Swal.fire('作業已鎖定', msg, 'warning');
    } else {
        alert(msg);
    }
    return false;
};

async function handleLogin() {
    if (isLoggingIn) return;

    const empIdEl = document.getElementById('empIdInput');
    const pwdEl = document.getElementById('pwdInput');
    const loginBtn = document.getElementById('loginBtn');

    const empId = (empIdEl?.value || "").trim().toUpperCase();
    const password = (pwdEl?.value || "").trim();
    const station = document.getElementById('stationSelect')?.value || "門診藥局";

    if (!empId || !password) {
        alert("請輸入員工編號與密碼");
        resetLoginInputsAndFocus();
        return;
    }

    isLoggingIn = true;
    if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.innerText = "驗證中...";
    }

    try {
        const res = await API.post("login", { userId: empId, password });
        const user = res.user;
        localStorage.setItem('workStation', station);

        const isAdmin = user.is_admin === '是';
        const isDrugMgmtStation = station === '藥品管理組';
        const isDrugMgmt = isDrugMgmtStation || (user.department || '').includes('藥品管理組');
        const isSpecial = (user.mgmt_role === '單位主管' || isAdmin);
        const canManageSap = isAdmin || isDrugMgmtStation;

        window.currentUser = {
            empId: user.user_id,
            name: user.name,
            dept: user.department || "藥學部",
            station,
            isSpecial,
            isAdmin,
            isDrugMgmt,
            canManageSap
        };

        document.getElementById('userNameDisplay').innerText = window.currentUser.name;
        document.getElementById('userDeptDisplay').innerText = window.currentUser.dept;
        document.getElementById('userRoleBadge').innerText = isSpecial ? "管理員" : "藥師";
        document.getElementById('userStationBadge').innerText = `📍 ${station}`;

        const hideForStoreOnly = isDrugMgmtStation && !isAdmin;
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-handover-history"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-handover"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-history"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-drug"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-return"]')?.classList.toggle('hidden', hideForStoreOnly);

        document.getElementById('navKeyHandoverTab')?.classList.toggle('hidden', station !== '急診藥局');
        document.querySelector('#mainTabs .nav-link[data-tab="sap-summary"]')?.classList.toggle('hidden', !canManageSap);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-store-transfer"]')?.classList.toggle('hidden', !canManageSap);
        document.getElementById('navCtrlListSetupTab')?.classList.toggle('hidden', !isAdmin);
        document.getElementById('navUnitSetupTab')?.classList.toggle('hidden', !isAdmin);
        document.getElementById('navWorkItemSetupTab')?.classList.toggle('hidden', !isAdmin);

        document.getElementById('headerUserInfo').classList.remove('hidden');
        document.getElementById('loginSection').classList.add('hidden');
        document.getElementById('sidebarToggleBtn')?.classList.remove('hidden');

        window.initOperatorAndDept?.();
        window.initTransferModule?.();
        await window.initCtrlHandoverSection?.();
        window.initCtrlDrugSection?.();
        window.initCtrlReturnSection?.();
        window.initCtrlKeyHandoverSection?.();
        window.initExtraModules?.();
        window.refreshCtrlWorkItems?.();

        const wrapper = document.querySelector('.wrapper-container');
        if (wrapper) {
            wrapper.className = 'm-0 p-0 w-100';
            wrapper.style.maxWidth = '100%';
        }

        document.getElementById('mainSection').classList.remove('hidden');
        await switchTab('transfer');
    } catch (err) {
        alert("❌ 登入失敗：" + (err?.message || '驗證失敗'));
        resetLoginInputsAndFocus();
    } finally {
        isLoggingIn = false;
        if (loginBtn) {
            loginBtn.disabled = false;
            loginBtn.innerText = "登入驗證";
        }
    }
}

window.switchTab = async function(tabName) {
    let targetTab = String(tabName || 'transfer').trim() || 'transfer';
    const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    const isAdmin = Boolean(window.currentUser?.isAdmin);
    const isDrugMgmtStation = station === '藥品管理組';
    const canManageSap = isAdmin || isDrugMgmtStation;

    if (isDrugMgmtStation && !isAdmin && ['ctrl-handover-history', 'ctrl-handover', 'ctrl-drug', 'ctrl-return', 'ctrl-history'].includes(targetTab)) {
        targetTab = 'transfer';
    }
    if (targetTab === 'ctrl-key-handover' && station !== '急診藥局') {
        targetTab = 'transfer';
    }
    if ((targetTab === 'sap-summary' || targetTab === 'ctrl-store-transfer') && !canManageSap) {
        targetTab = 'transfer';
    }
    if ((targetTab === 'ctrl-list-setup' || targetTab === 'unit-setup' || targetTab === 'work-item-setup') && !isAdmin) {
        targetTab = 'transfer';
    }

    document.querySelectorAll('#mainTabs .nav-link').forEach(t => t.classList.remove('active'));
    const activeLinkTab = targetTab === 'ctrl-handover' ? 'ctrl-handover-history' : targetTab;
    document.querySelector(`#mainTabs .nav-link[data-tab="${activeLinkTab}"]`)?.classList.add('active');

    document.querySelectorAll('.content-area > div[id^="content-"]').forEach(div => div.classList.add('hidden'));
    document.getElementById(`content-${targetTab}`)?.classList.remove('hidden');

    if (targetTab !== 'transfer') {
        window.resetTransferCtrlBarcodeLock?.();
    }

    if (targetTab === 'ctrl-drug' || targetTab === 'ctrl-return') {
        window.syncCtrlWorkLockUI?.();
        if (targetTab === 'ctrl-drug') {
            await window.loadTodayCtrlList?.();
        } else if (targetTab === 'ctrl-return') {
            await window.loadTodayCtrlRetList?.();
        }
    }

    if (targetTab === 'ctrl-handover-history') {
        await window.fetchHandoverHistoryFromDB?.();
    }

    if (targetTab === 'ctrl-handover') {
        await window.fetchHandoverHistoryFromDB?.();
        await window.refreshHandoverReviewBanner?.();
    }

    if (targetTab === 'ctrl-key-handover') {
        await window.initCtrlKeyHandoverSection?.();
    }

    if (targetTab === 'ctrl-history') {
        await window.fetchCtrlHistoryFromDB?.();
    }

    if (targetTab === 'ctrl-print-report') {
        await window.initCtrlPrintReportView?.();
    }

    if (targetTab === 'work-item-setup') {
        await window.refreshCtrlWorkItems?.();
    }

    if (targetTab === 'sap-summary') {
        await window.initSapSummaryView?.();
    }

    if (targetTab === 'ctrl-store-transfer') {
        await window.initCtrlStoreTransferView?.();
    }

    if (targetTab === 'export-summary') {
        await window.initExportSummaryView?.();
    }

    if (targetTab === 'ctrl-query-only') {
        await window.fetchCtrlQueryOnlyFromDB?.();
    }

    if (targetTab === 'storage-lookup') {
        await window.initStorageLookupView?.();
    }
};
```[cite: 26]

---

### 3. `js/transfer.js`（全部取代更新）

```javascript
// js/transfer.js
(function () {
    let allTwoDaysTransfers = [];
    let selectedTransDayOffset = 0; // 0: 今日, 1: 昨日
    let selectedTransferDrug = null;
    let selectedTransferOperator = null;
    let allowCtrlBarcode = false;
    let isTransferSubmitting = false;
    let isTransferVoiding = false;
    let opActiveIdx = -1;
    let drugActiveIdx = -1;

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getTaipeiDateStr(offsetDays = 0) {
        const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
        return new Date(ms).toISOString().split('T')[0];
    }

    function toTaipeiDateTimeStr(raw) {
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

    function sanitizeBarcodeText(raw) {
        let s = String(raw || '');
        const fullToHalfMap = {
            '；': ';', '：': ':', '－': '-', '＿': '_', '＊': '*', '＋': '+',
            '／': '/', '．': '.', '，': ',', '（': '(', '）': ')', ' ': ' '
        };
        s = s.replace(/[；：－＿＊＋／．，（） ]/g, ch => fullToHalfMap[ch] || ch);
        s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
        s = s.replace(/[\u3105-\u312F\u02CA\u02C7\u02CB\u02D9]/g, '');
        return s.trim();
    }

    function parseBarcodeSegments(rawBarcode) {
        const clean = sanitizeBarcodeText(rawBarcode);
        const parts = clean.split(';').map(p => p.trim()).filter(Boolean);
        return {
            clean,
            parts,
            patientNo: parts[0] || '',
            codeCandidate: parts[1] || clean,
            orderNo: parts[2] || '',
            qtyCandidate: parts[3] || ''
        };
    }

    function findDrugFromAllMaster(rawBarcode) {
        const { clean, parts, codeCandidate } = parseBarcodeSegments(rawBarcode);
        const candidates = Array.from(new Set([
            codeCandidate,
            clean,
            ...parts
        ].map(x => String(x || '').trim().toUpperCase()).filter(Boolean)));

        const masterList = window.realDrugDB || [];

        for (const cand of candidates) {
            const exact = masterList.find(d =>
                String(d.inv_code || '').trim().toUpperCase() === cand ||
                String(d.price_code || '').trim().toUpperCase() === cand
            );
            if (exact) return exact;

            const convertedInv = ('P' + cand.replace(/\*/g, '8').replace(/\+/g, '9')).toUpperCase();
            const byConverted = masterList.find(d =>
                String(d.inv_code || '').trim().toUpperCase() === convertedInv
            );
            if (byConverted) return byConverted;
        }

        return null;
    }

    function isCtrlDrugItem(invCode, priceCode) {
        const inv = String(invCode || '').trim().toUpperCase();
        const pc = String(priceCode || '').trim().toUpperCase();
        const ctrlLists = [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
        ];
        return ctrlLists.some(d =>
            (String(d.inv_code || '').trim().toUpperCase() === inv) ||
            (pc && String(d.price_code || '').trim().toUpperCase() === pc)
        );
    }

    function syncAllowCtrlBarcodeUI(enabled) {
        allowCtrlBarcode = Boolean(enabled);
        const sw = document.getElementById('allowCtrlBarcodeSwitch');
        const lbl = document.getElementById('allowCtrlBarcodeLabel');
        if (sw) sw.checked = allowCtrlBarcode;
        if (lbl) {
            lbl.textContent = allowCtrlBarcode
                ? '✅ 管制藥條碼：已開放刷入（完成 1 筆或切頁後自動關閉）'
                : '🚫 管制藥條碼：預設不可刷入';
            lbl.classList.toggle('text-danger', allowCtrlBarcode);
        }
    }

    window.resetTransferCtrlBarcodeLock = function () {
        syncAllowCtrlBarcodeUI(false);
    };

    function getCurrentStation() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
    }

    function isTransferRelatedToLoginStation(r, station) {
        if (!station) return true;
        const st = String(r.station || '').trim();
        const outD = String(r.out_dept || '').trim();
        const inD = String(r.in_dept || '').trim();
        return outD === station || inD === station || st === station;
    }

    function isEnteredSapRecord(r) {
        const sapSt = String(r?.sap_status || '').trim();
        return sapSt === '已輸入SAP' || sapSt === '已覆核';
    }

    function renderActionCellWithSapGuard(r, voidFnName) {
        if (r.record_status === '已作廢') {
            const voidDt = toTaipeiDateTimeStr(r.updated_at || '');
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(voidDt)}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`;
        }

        if (isEnteredSapRecord(r)) {
            const sapSt = String(r.sap_status || '').trim();
            const sapReason = String(r.sap_reason || '').trim();
            return `
                <div><span class="badge bg-success">${API.escapeHtml(sapSt)}</span></div>
                ${sapReason ? `<div class="small text-secondary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">備註：${API.escapeHtml(sapReason)}</div>` : ''}
            `;
        }

        return `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="${voidFnName}('${escapeJsSingleQuote(r.id)}')">作廢</button>`;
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

    function formatNonTodayPrescribeDateHtml(r) {
        const todayStr = getTaipeiDateStr(0);
        const pDate = String(r.prescribe_date || '').trim();
        if (!pDate || pDate === todayStr) return '';
        return `<div class="mt-1"><span class="badge bg-info text-dark">處方：${API.escapeHtml(pDate)}</span></div>`;
    }

    const DEFAULT_OUT_DEPT = '藥品管理組';

    function getDefaultInDept(station) {
        return (station || getCurrentStation() || '').trim();
    }

    window.applyTransferDefaultDepts = function () {
        const station = getCurrentStation();
        const outEl = document.getElementById('outDept');
        const inEl = document.getElementById('inDept');
        const badge = document.getElementById('transferStationBadge');
        if (badge && station) badge.textContent = station;

        if (outEl) {
            const hasStore = Array.from(outEl.options).some(o => o.value === DEFAULT_OUT_DEPT);
            if (hasStore) {
                outEl.value = DEFAULT_OUT_DEPT;
            } else if (outEl.options.length > 0) {
                const fallbackOut = Array.from(outEl.options).find(o => o.value !== station);
                outEl.value = fallbackOut ? fallbackOut.value : outEl.options[0].value;
            }
        }

        const expectedIn = getDefaultInDept(station);
        if (inEl && expectedIn && Array.from(inEl.options).some(o => o.value === expectedIn)) {
            inEl.value = expectedIn;
        }

        checkTransferDeptAlert();
    };

    function checkTransferDeptAlert() {
        const outVal = document.getElementById('outDept')?.value || '';
        const inVal = document.getElementById('inDept')?.value || '';
        const alertBox = document.getElementById('transferDeptAlertBox');
        if (!alertBox) return;

        const station = getCurrentStation();
        const expectedOut = Array.from(document.getElementById('outDept')?.options || []).some(o => o.value === DEFAULT_OUT_DEPT)
            ? DEFAULT_OUT_DEPT
            : (outVal || '');
        const expectedIn = getDefaultInDept(station);

        const warnings = [];
        if (outVal && inVal && outVal === inVal) {
            warnings.push('撥出單位與撥入單位不可相同');
        }
        if (expectedOut && outVal && outVal !== expectedOut) {
            warnings.push(`撥出單位與預設值「${expectedOut}」不符（目前：${outVal}）`);
        }
        if (expectedIn && inVal && inVal !== expectedIn) {
            warnings.push(`撥入單位與預設值「${expectedIn}」不符（目前：${inVal}）`);
        }

        if (warnings.length) {
            alertBox.textContent = '⚠️ ' + warnings.join('；');
            alertBox.classList.remove('hidden');
        } else {
            alertBox.textContent = '';
            alertBox.classList.add('hidden');
        }
    }

    function syncDefaultOperator() {
        const empId = (window.currentUser?.empId || '').trim();
        const name = (window.currentUser?.name || '').trim();
        const inputEl = document.getElementById('operatorSearchInput');
        const dispEl = document.getElementById('operatorNameDisplay');

        if (window.workMode === 'public') {
            selectedTransferOperator = null;
            if (inputEl) inputEl.value = '';
            if (dispEl) dispEl.textContent = '公用機台模式：請輸入員編或姓名';
        } else {
            selectedTransferOperator = empId ? { empId, name } : null;
            if (inputEl) inputEl.value = empId ? `${name} (${empId})` : '';
            if (dispEl) dispEl.textContent = empId ? `目前操作藥師：${name} (${empId})` : '';
        }
    }

    window.applyTransWorkModeChange = syncDefaultOperator;

    function resetManualTransferFields() {
        selectedTransferDrug = null;
        drugActiveIdx = -1;
        const drugInp = document.getElementById('drugSearchInput');
        const drugList = document.getElementById('autocomplete-list');
        const qtyInp = document.getElementById('manualQtyInput');
        if (drugInp) drugInp.value = '';
        if (drugList) drugList.innerHTML = '';
        if (qtyInp) qtyInp.value = '';
        document.getElementById('manualQtySection')?.classList.add('hidden');
    }

    async function submitTransferRecord({ drug, qty, inputMode, rawBarcode = '', patientNo = '', prescribeNo = '' }) {
        if (isTransferSubmitting) return;
        const station = getCurrentStation();
        const outDept = (document.getElementById('outDept')?.value || '').trim();
        const inDept = (document.getElementById('inDept')?.value || '').trim();
        const remark = (document.getElementById('remarkInput')?.value || '').trim();
        const numQty = parseInt(qty, 10);

        if (!outDept || !inDept || outDept === inDept) {
            await Swal.fire('單位設定錯誤', '請選擇不同的撥出單位與撥入單位', 'warning');
            return;
        }
        if (!selectedTransferOperator?.empId) {
            await Swal.fire('缺少操作藥師', '請先選擇操作藥師', 'warning');
            document.getElementById('operatorSearchInput')?.focus();
            return;
        }
        if (!drug?.inv_code || isNaN(numQty) || numQty <= 0) {
            await Swal.fire('資料不完整', '請選擇藥品並輸入大於 0 的數量', 'warning');
            return;
        }

        if (typeof window.validateTransferWithStorage === 'function') {
            const allowed = await window.validateTransferWithStorage({
                out_dept: outDept,
                in_dept: inDept,
                inv_code: drug.inv_code,
                price_code: drug.price_code || '',
                drug_name: drug.drug_name || '',
                action_type: '一般調撥',
                quantity: numQty,
                input_mode: inputMode
            });
            if (!allowed) return;
        }

        const qtyInp = document.getElementById('manualQtyInput');
        const barInp = document.getElementById('barcodeInput');
        isTransferSubmitting = true;
        if (qtyInp) qtyInp.disabled = true;
        if (barInp) barInp.disabled = true;
        try {
            const isCtrl = isCtrlDrugItem(drug.inv_code, drug.price_code) ? 1 : 0;

            await API.post('createTransaction', {
                record_category: '調撥',
                station: station || outDept,
                action_type: '一般調撥',
                out_dept: outDept,
                in_dept: inDept,
                is_ctrl: isCtrl,
                price_code: drug.price_code || '',
                inv_code: drug.inv_code,
                drug_name: drug.drug_name || '',
                quantity: numQty,
                patient_no: patientNo || '',
                prescribe_no: prescribeNo || '',
                input_mode: inputMode,
                raw_barcode: rawBarcode,
                operator_id: selectedTransferOperator.empId,
                operator_name: selectedTransferOperator.name,
                remark
            });

            syncAllowCtrlBarcodeUI(false);
            window.applyTransferDefaultDepts();
            await window.loadRecentTwoDaysTransfers();
        } finally {
            isTransferSubmitting = false;
            if (qtyInp) qtyInp.disabled = false;
            if (barInp) barInp.disabled = false;
        }
    }

    function renderTransferRowHtml(r) {
        const isVoid = r.record_status === '已作廢';
        const taipeiDt = toTaipeiDateTimeStr(r.created_at);
        const timePart = taipeiDt.split(' ')[1] || taipeiDt;
        const balText = isVoid
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        const orderNo = formatOrderNo(r);
        const patientNo = formatPatientNo(r);
        const nonTodayBadge = formatNonTodayPrescribeDateHtml(r);
        const actionHtml = renderActionCellWithSapGuard(r, 'voidRecentTransferRecord');

        return `
            <tr class="${isVoid ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace" title="${API.escapeHtml(taipeiDt)}">${API.escapeHtml(timePart)}</td>
                <td>${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div>${API.escapeHtml(r.drug_name || '')}</div>
                    ${nonTodayBadge}
                </td>
                <td class="font-monospace small">${API.escapeHtml(orderNo)}</td>
                <td class="font-monospace small">${API.escapeHtml(patientNo)}</td>
                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td>${API.escapeHtml(r.operator_name || '-')}</td>
                <td>
                    <span class="badge ${isVoid ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                </td>
                <td>${actionHtml}</td>
            </tr>
        `;
    }

    function renderRecentTwoDaysTable() {
        const tbody = document.getElementById('recentTwoDaysTransferBody');
        const badge = document.getElementById('transDayDateBadge');
        const countBadge = document.getElementById('transQueueCount');
        if (!tbody) return;

        const station = getCurrentStation();
        const todayStr = getTaipeiDateStr(0);
        const targetDate = getTaipeiDateStr(selectedTransDayOffset);
        if (badge) badge.textContent = targetDate;

        const kw = (document.getElementById('transFilterInput')?.value || '').trim().toUpperCase();

        const dayRows = (allTwoDaysTransfers || []).filter(r => {
            if (!isTransferRelatedToLoginStation(r, station)) return false;
            const dStr = toTaipeiDateTimeStr(r.created_at).substring(0, 10);
            if (dStr !== targetDate) return false;
            if (!kw) return true;
            const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.operator_name || ''} ${r.record_status || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''}`.toUpperCase();
            return hay.includes(kw);
        });

        if (countBadge) countBadge.textContent = `${dayRows.length} 筆`;

        tbody.innerHTML = dayRows.map(r => renderTransferRowHtml(r)).join('')
            || `<tr><td colspan="10" class="text-muted py-3">${targetDate === todayStr ? '今日' : '昨日'}（${targetDate}）尚無與「${API.escapeHtml(station || '本單位')}」相關的調撥紀錄</td></tr>`;
    }

    window.loadRecentTwoDaysTransfers = async function () {
        const startDate = getTaipeiDateStr(1);
        const endDate = getTaipeiDateStr(0);
        try {
            const rows = await API.get('getTransactions', {
                startDate,
                endDate,
                category: '調撥',
                isCtrl: '全部'
            });
            allTwoDaysTransfers = Array.isArray(rows) ? rows : [];
            renderRecentTwoDaysTable();
        } catch (err) {
            console.warn('載入近兩日調撥紀錄失敗:', err);
        }
    };

    window.voidRecentTransferRecord = async function (id) {
        if (isTransferVoiding) return;
        const target = allTwoDaysTransfers.find(r => String(r.id) === String(id));
        if (target && isEnteredSapRecord(target)) {
            await Swal.fire('無法作廢', '此筆紀錄已入 SAP，不可作廢', 'warning');
            return;
        }

        isTransferVoiding = true;
        try {
            if (typeof window.voidTransactionWithAuth === 'function') {
                await window.voidTransactionWithAuth(id, async () => {
                    await window.loadRecentTwoDaysTransfers();
                });
                return;
            }

            const ask = await Swal.fire({
                title: '作廢調撥紀錄',
                input: 'text',
                inputLabel: '作廢理由',
                inputValue: '輸入錯誤',
                showCancelButton: true,
                confirmButtonText: '確認作廢',
                cancelButtonText: '取消',
                confirmButtonColor: '#dc3545'
            });
            if (!ask.isConfirmed) return;

            await API.post('updateTransactionStatus', {
                id,
                mode: 'void',
                reason: (ask.value || '').trim() || '輸入錯誤',
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            await window.loadRecentTwoDaysTransfers();
            await Swal.fire({ icon: 'success', title: '已作廢', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '無法作廢', 'error');
        } finally {
            isTransferVoiding = false;
        }
    };

    function highlightAutocomplete(listEl, activeIdx) {
        if (!listEl) return;
        const items = Array.from(listEl.querySelectorAll('.autocomplete-item'));
        items.forEach((el, idx) => {
            const active = idx === activeIdx;
            el.classList.toggle('active', active);
            el.style.backgroundColor = active ? '#e7f1ff' : '';
            if (active) el.scrollIntoView({ block: 'nearest' });
        });
    }

    function selectTransferDrugItem(d, drugInp, drugList) {
        selectedTransferDrug = d;
        drugActiveIdx = -1;
        if (drugInp) drugInp.value = `${d.inv_code} - ${d.drug_name}`;
        if (drugList) drugList.innerHTML = '';
        const qtySec = document.getElementById('manualQtySection');
        const selLbl = document.getElementById('manualSelectedDrug');
        if (selLbl) selLbl.textContent = `${d.inv_code} - ${d.drug_name}`;
        qtySec?.classList.remove('hidden');
        document.getElementById('manualQtyInput')?.focus();
    }

    window.initTransferModule = function () {
        syncAllowCtrlBarcodeUI(false);
        window.applyTransferDefaultDepts();
        syncDefaultOperator();
        window.loadRecentTwoDaysTransfers();
    };

    document.addEventListener('DOMContentLoaded', () => {
        syncAllowCtrlBarcodeUI(false);

        document.getElementById('allowCtrlBarcodeSwitch')?.addEventListener('change', (e) => {
            syncAllowCtrlBarcodeUI(e.target.checked);
        });

        document.getElementById('outDept')?.addEventListener('change', checkTransferDeptAlert);
        document.getElementById('inDept')?.addEventListener('change', checkTransferDeptAlert);
        document.getElementById('transFilterInput')?.addEventListener('input', renderRecentTwoDaysTable);

        document.getElementById('transDayTodayBtn')?.addEventListener('click', () => {
            selectedTransDayOffset = 0;
            document.getElementById('transDayTodayBtn')?.classList.add('btn-primary', 'active');
            document.getElementById('transDayTodayBtn')?.classList.remove('btn-outline-primary');
            document.getElementById('transDayYesterdayBtn')?.classList.remove('btn-primary', 'active');
            document.getElementById('transDayYesterdayBtn')?.classList.add('btn-outline-primary');
            renderRecentTwoDaysTable();
        });

        document.getElementById('transDayYesterdayBtn')?.addEventListener('click', () => {
            selectedTransDayOffset = 1;
            document.getElementById('transDayYesterdayBtn')?.classList.add('btn-primary', 'active');
            document.getElementById('transDayYesterdayBtn')?.classList.remove('btn-outline-primary');
            document.getElementById('transDayTodayBtn')?.classList.remove('btn-primary', 'active');
            document.getElementById('transDayTodayBtn')?.classList.add('btn-outline-primary');
            renderRecentTwoDaysTable();
        });

        document.getElementById('modeBarcode')?.addEventListener('change', () => {
            document.getElementById('barcodeSection')?.classList.remove('hidden');
            document.getElementById('manualSection')?.classList.add('hidden');
        });

        document.getElementById('modeManual')?.addEventListener('change', () => {
            document.getElementById('barcodeSection')?.classList.add('hidden');
            document.getElementById('manualSection')?.classList.remove('hidden');
        });

        document.getElementById('resetOperatorBtn')?.addEventListener('click', () => {
            selectedTransferOperator = null;
            opActiveIdx = -1;
            const inp = document.getElementById('operatorSearchInput');
            const list = document.getElementById('operator-autocomplete-list');
            const disp = document.getElementById('operatorNameDisplay');
            if (inp) inp.value = '';
            if (list) list.innerHTML = '';
            if (disp) disp.textContent = '已重置，請輸入員編或姓名';
            inp?.focus();
        });

        const opInp = document.getElementById('operatorSearchInput');
        const opList = document.getElementById('operator-autocomplete-list');
        opInp?.addEventListener('input', () => {
            const q = opInp.value.trim().toUpperCase();
            opActiveIdx = -1;
            if (!opList) return;
            opList.innerHTML = '';
            if (!q) return;
            const matches = (window.realUserDB || []).filter(u =>
                (u.user_id || '').toUpperCase().includes(q) || (u.name || '').toUpperCase().includes(q)
            ).slice(0, 12);

            matches.forEach((u, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.user_id)})`;
                div.addEventListener('click', () => {
                    selectedTransferOperator = { empId: u.user_id, name: u.name };
                    opInp.value = `${u.name} (${u.user_id})`;
                    const disp = document.getElementById('operatorNameDisplay');
                    if (disp) disp.textContent = `已選藥師：${u.name} (${u.user_id})`;
                    opList.innerHTML = '';
                    opActiveIdx = -1;
                });
                div.addEventListener('mouseenter', () => {
                    opActiveIdx = idx;
                    highlightAutocomplete(opList, opActiveIdx);
                });
                opList.appendChild(div);
            });

            if (matches.length) {
                opActiveIdx = 0;
                highlightAutocomplete(opList, 0);
            }
        });

        opInp?.addEventListener('keydown', (e) => {
            if (!opList) return;
            const items = Array.from(opList.querySelectorAll('.autocomplete-item'));
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                opActiveIdx = opActiveIdx < 0 ? 0 : (opActiveIdx + 1) % items.length;
                highlightAutocomplete(opList, opActiveIdx);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                opActiveIdx = opActiveIdx <= 0 ? items.length - 1 : opActiveIdx - 1;
                highlightAutocomplete(opList, opActiveIdx);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                items[opActiveIdx >= 0 ? opActiveIdx : 0]?.click();
            }
        });

        const drugInp = document.getElementById('drugSearchInput');
        const drugList = document.getElementById('autocomplete-list');
        drugInp?.addEventListener('input', () => {
            const q = drugInp.value.trim().toUpperCase();
            drugActiveIdx = -1;
            if (!drugList) return;
            drugList.innerHTML = '';
            if (!q) return;
            const matches = (window.realDrugDB || []).filter(d =>
                (d.price_code || '').toUpperCase().includes(q) ||
                (d.inv_code || '').toUpperCase().includes(q) ||
                (d.drug_name || '').toUpperCase().includes(q)
            ).slice(0, 15);

            matches.forEach((d, idx) => {
                const div = document.createElement('div');
                div.className = 'autocomplete-item p-2 border-bottom';
                div.style.cursor = 'pointer';
                div.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong>｜${API.escapeHtml(d.drug_name)}`;
                div.addEventListener('click', () => selectTransferDrugItem(d, drugInp, drugList));
                div.addEventListener('mouseenter', () => {
                    drugActiveIdx = idx;
                    highlightAutocomplete(drugList, drugActiveIdx);
                });
                drugList.appendChild(div);
            });

            if (matches.length) {
                drugActiveIdx = 0;
                highlightAutocomplete(drugList, 0);
            }
        });

        drugInp?.addEventListener('keydown', (e) => {
            if (!drugList) return;
            const items = Array.from(drugList.querySelectorAll('.autocomplete-item'));
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                drugActiveIdx = drugActiveIdx < 0 ? 0 : (drugActiveIdx + 1) % items.length;
                highlightAutocomplete(drugList, drugActiveIdx);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                drugActiveIdx = drugActiveIdx <= 0 ? items.length - 1 : drugActiveIdx - 1;
                highlightAutocomplete(drugList, drugActiveIdx);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                items[drugActiveIdx >= 0 ? drugActiveIdx : 0]?.click();
            }
        });

        document.addEventListener('click', (e) => {
            if (opInp && opList && e.target !== opInp && !opList.contains(e.target)) {
                opList.innerHTML = '';
                opActiveIdx = -1;
            }
            if (drugInp && drugList && e.target !== drugInp && !drugList.contains(e.target)) {
                drugList.innerHTML = '';
                drugActiveIdx = -1;
            }
        });

        document.getElementById('manualQtyInput')?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isTransferSubmitting) return;
            const qty = parseInt(e.target.value, 10);
            if (!selectedTransferDrug || isNaN(qty) || qty <= 0) return;
            try {
                await submitTransferRecord({ drug: selectedTransferDrug, qty, inputMode: '手動' });
                resetManualTransferFields();
                drugInp?.focus();
            } catch (err) {
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            }
        });

        const barInp = document.getElementById('barcodeInput');
        barInp?.addEventListener('input', () => {
            const cleaned = sanitizeBarcodeText(barInp.value);
            if (barInp.value !== cleaned) {
                barInp.value = cleaned;
            }
        });

        barInp?.addEventListener('keydown', async (e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (isTransferSubmitting) return;
            const raw = sanitizeBarcodeText(e.target.value);
            if (!raw) return;

            const found = findDrugFromAllMaster(raw);
            if (!found) {
                await Swal.fire('查無藥品', `找不到條碼或代碼「${API.escapeHtml(raw)}」`, 'warning');
                return;
            }

            if (!allowCtrlBarcode && isCtrlDrugItem(found.inv_code, found.price_code)) {
                await Swal.fire(
                    '管制藥條碼未開放',
                    `此品項為管制藥（${API.escapeHtml(found.inv_code)} - ${API.escapeHtml(found.drug_name || '')}），目前為預設不可刷入狀態；若需調撥請先開啟「開放管制藥」開關。`,
                    'warning'
                );
                return;
            }

            const parsed = parseBarcodeSegments(raw);
            const parsedQty = parseInt(parsed.qtyCandidate, 10);
            const qty = (!isNaN(parsedQty) && parsedQty > 0) ? parsedQty : 1;

            try {
                await submitTransferRecord({
                    drug: found,
                    qty,
                    inputMode: '條碼',
                    rawBarcode: raw,
                    patientNo: parsed.patientNo,
                    prescribeNo: parsed.orderNo
                });
                e.target.value = '';
            } catch (err) {
                await Swal.fire('調撥失敗', err.message || '寫入失敗', 'error');
            }
        });
    });
})();
```[cite: 25]

---

### 4. `index_3.html`（全部取代更新）

```html
<!DOCTYPE html>
<html lang="zh-TW">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>亞東紀念醫院 藥品調劑調撥系統</title>
    <link rel="icon" href="data:,">
    <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css" rel="stylesheet">
    <link rel="stylesheet" href="css/style.css">
</head>
<body>

<header class="academic-header">
    <div class="container-fluid px-3 px-md-4 d-flex justify-content-between align-items-center" style="height: 60px;">
        <div class="d-flex align-items-center">
            <button class="btn btn-outline-light btn-sm me-2 hidden" id="sidebarToggleBtn">☰</button>
            <h5 class="mb-0 fw-bold tracking-wide text-truncate">亞東紀念醫院 藥學部｜藥品調劑調撥系統</h5>
        </div>
        <div id="headerUserInfo" class="hidden d-flex align-items-center gap-2">
            <div class="form-check form-switch d-none d-md-flex align-items-center border border-light rounded px-2 py-1 bg-white bg-opacity-25">
                <input class="form-check-input me-2" type="checkbox" id="workModeSwitch" style="cursor: pointer;">
                <label class="form-check-label text-light fw-bold small" for="workModeSwitch" id="workModeLabel">🔒 個人鎖定模式</label>
            </div>
            <span class="badge bg-warning text-dark border border-dark" id="userStationBadge">📍</span>
            <span class="badge bg-light text-dark d-none d-sm-inline" id="userRoleBadge">藥師</span>
            <strong id="userNameDisplay" class="small">姓名</strong>
            <span class="d-none d-md-inline small">(<span id="userDeptDisplay">單位</span>)</span>
            <button class="btn btn-sm btn-outline-light" id="logoutBtn">登出</button>
        </div>
    </div>
</header>

<div class="wrapper-container">
    <div id="loginSection" class="card academic-card p-4 mx-auto" style="max-width: 450px;">
        <h4 class="text-center mb-4 academic-title">系統登入</h4>
        <div class="mb-3">
            <label class="form-label fw-bold">📍 本機作業單位 (藥學部)</label>
            <select class="form-select form-select-lg bg-light border-secondary" id="stationSelect"></select>
        </div>
        <div class="mb-3">
            <label class="form-label fw-bold">👤 員工編號</label>
            <input type="text" class="form-control form-control-lg" id="empIdInput" name="femh_login_emp_no" placeholder="請輸入員編" autocomplete="off" autocapitalize="off" spellcheck="false">
        </div>
        <div class="mb-4">
            <label class="form-label fw-bold">🔑 密碼</label>
            <input type="password" class="form-control form-control-lg" id="pwdInput" name="femh_login_sec_key" placeholder="請輸入密碼" autocomplete="new-password">
        </div>
        <button class="btn academic-btn-primary btn-lg w-100 fw-bold" id="loginBtn">登入驗證</button>
    </div>

    <div id="mainSection" class="hidden w-100">
        <div class="d-flex flex-column flex-md-row w-100" style="min-height: calc(100vh - 60px);">
            <div class="academic-sidebar bg-white border-end shadow-sm flex-shrink-0" id="sidebarMenu" style="width: 240px;">
                <div class="p-3 border-bottom bg-light text-center"><span class="fw-bold text-secondary">📍 系統選單</span></div>
                <div class="nav flex-column nav-pills p-2" id="mainTabs">
                    <a class="nav-link text-primary" data-tab="transfer" href="#">📦 調撥作業</a>
                    <a class="nav-link text-primary" data-tab="export-summary" href="#">📊 調撥明細</a>
                    <a class="nav-link text-primary" data-tab="sap-summary" href="#">📦 藥庫SAP登帳匯總</a>
                    <a class="nav-link text-danger hidden" id="navCtrlStoreTransferTab" data-tab="ctrl-store-transfer" href="#">🚚 藥庫調撥管制藥</a>
                    <hr class="my-2">
                    <a class="nav-link text-danger" data-tab="ctrl-history" href="#">✅ 覆核管制藥</a>
                    <a class="nav-link text-danger" data-tab="ctrl-handover-history" href="#">🔄 管藥交接班作業</a>
                    <a class="nav-link text-danger hidden" id="navKeyHandoverTab" data-tab="ctrl-key-handover" href="#">🔑 管藥鑰匙交接</a>
                    <a class="nav-link text-danger" data-tab="ctrl-drug" href="#">💊 1-3級管藥/調劑</a>
                    <a class="nav-link text-danger" data-tab="ctrl-return" href="#">🔙 1-3級管藥/退藥</a>
                    <a class="nav-link text-danger" data-tab="ctrl-query-only" href="#">🔎 管制藥紀錄查詢</a>
                    <a class="nav-link text-danger" id="navCtrlPrintReportTab" data-tab="ctrl-print-report" href="#">🖨️ 管制藥報表列印</a>
                    <hr class="my-2">
                    <a class="nav-link" id="navDrugMasterTab" data-tab="drug-master-add" href="#">➕ 藥品主檔臨時維護</a>
                    <a class="nav-link" id="navStorageLookupTab" data-tab="storage-lookup" href="#">📍 查儲位／盤點表</a>
                    <a class="nav-link hidden" id="navCtrlListSetupTab" data-tab="ctrl-list-setup" href="#">🚨 管制藥清單建置</a>
                    <a class="nav-link hidden" id="navUnitSetupTab" data-tab="unit-setup" href="#">🏥 調撥單位維護</a>
                    <a class="nav-link hidden" id="navWorkItemSetupTab" data-tab="work-item-setup" href="#">🛠️ 工作項目維護</a>
                </div>
            </div>

            <div class="content-area flex-grow-1 p-3 p-md-4 bg-light position-relative" style="overflow-y: auto;">
                <!-- 1. 調撥作業分頁 -->
                <div id="content-transfer" class="row g-3">
                    <div class="col-md-5">
                        <div class="card academic-card p-3 p-md-4 border-primary border-2">
                            <div class="d-flex justify-content-between align-items-center border-bottom pb-2 mb-3">
                                <h5 class="text-primary fw-bold mb-0">🔄 藥品調撥作業</h5>
                                <span class="badge bg-primary" id="transferStationBadge">調撥</span>
                            </div>

                            <div class="mb-3">
                                <label for="outDept" class="form-label small fw-bold mb-1">撥出單位</label>
                                <select class="form-select form-select-sm" id="outDept"></select>
                            </div>

                            <div class="mb-3">
                                <label for="inDept" class="form-label small fw-bold mb-1">撥入單位</label>
                                <select class="form-select form-select-sm" id="inDept"></select>
                                <div id="transferDeptAlertBox" class="alert alert-warning py-2 px-3 small mt-2 mb-0 hidden" role="alert"></div>
                            </div>

                            <div class="mb-3 p-2 bg-light border rounded position-relative">
                                <label for="operatorSearchInput" class="form-label small fw-bold mb-1">操作藥師</label>
                                <div class="input-group input-group-sm">
                                    <input type="text" class="form-control" id="operatorSearchInput" placeholder="輸入員工編號或姓名...">
                                    <button class="btn btn-outline-primary" type="button" id="resetOperatorBtn">重置</button>
                                </div>
                                <div id="operator-autocomplete-list" class="autocomplete-items shadow w-100"></div>
                                <div class="small text-primary mt-1" id="operatorNameDisplay"></div>
                            </div>

                            <div class="mb-3">
                                <label for="remarkInput" class="form-label small fw-bold mb-1">備註說明</label>
                                <input type="text" class="form-control form-control-sm" id="remarkInput" placeholder="備註說明...">
                            </div>

                            <div class="mb-3 p-2 bg-light border rounded d-flex justify-content-between align-items-center">
                                <label class="form-check-label small fw-bold mb-0" for="allowCtrlBarcodeSwitch" id="allowCtrlBarcodeLabel">
                                    🚫 管制藥條碼：預設不可刷入
                                </label>
                                <div class="form-check form-switch m-0">
                                    <input class="form-check-input" type="checkbox" id="allowCtrlBarcodeSwitch" style="cursor: pointer;">
                                </div>
                            </div>

                            <div class="btn-group w-100 mb-3" role="group" aria-label="調撥輸入模式">
                                <input type="radio" class="btn-check" name="transferInputMode" id="modeBarcode" checked>
                                <label class="btn btn-outline-primary" for="modeBarcode">條碼刷入</label>
                                <input type="radio" class="btn-check" name="transferInputMode" id="modeManual">
                                <label class="btn btn-outline-primary" for="modeManual">手動搜尋</label>
                            </div>

                            <div id="barcodeSection">
                                <label for="barcodeInput" class="form-label small fw-bold text-primary mb-1">刷入藥品條碼（按 Enter 送出）</label>
                                <input type="text" class="form-control form-control-lg border-primary" id="barcodeInput" inputmode="latin" lang="en" style="ime-mode: disabled;" placeholder="刷入藥品條碼...">
                            </div>

                            <div id="manualSection" class="hidden position-relative">
                                <label for="drugSearchInput" class="form-label small fw-bold text-primary mb-1">搜尋調撥藥品（輸入關鍵字後按 Enter 選取）</label>
                                <input type="text" class="form-control form-control-lg border-primary" id="drugSearchInput" placeholder="輸入批價代碼、藥品代碼或藥名...">
                                <div id="autocomplete-list" class="autocomplete-items shadow w-100"></div>

                                <div id="manualQtySection" class="mt-3 p-3 bg-light border border-primary rounded hidden">
                                    <div class="mb-2"><strong id="manualSelectedDrug" class="text-primary"></strong></div>
                                    <div class="mb-2">
                                        <label for="manualQtyInput" class="form-label small fw-bold text-primary mb-1">調撥數量（輸入後按 Enter 送出）</label>
                                        <input type="number" class="form-control border-primary" id="manualQtyInput" placeholder="輸入數量按 Enter" min="1">
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="col-md-7">
                        <div class="card academic-card p-3 p-md-4 bg-light border-primary h-100">
                            <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                                <div class="d-flex align-items-center gap-2">
                                    <h5 class="text-primary fw-bold mb-0">近兩日調撥紀錄</h5>
                                    <span class="badge bg-primary" id="transDayDateBadge"></span>
                                    <span class="badge bg-info text-dark" id="transQueueCount">0 筆</span>
                                </div>
                                <div class="btn-group btn-group-sm" role="group" aria-label="切換調撥日期">
                                    <button type="button" class="btn btn-primary active" id="transDayTodayBtn">今日</button>
                                    <button type="button" class="btn btn-outline-primary" id="transDayYesterdayBtn">昨日</button>
                                </div>
                            </div>

                            <div class="mb-3">
                                <input type="text" class="form-control form-control-sm" id="transFilterInput" placeholder="模糊篩選：藥品代碼、藥名、單位、藥師、狀態...">
                            </div>

                            <div class="table-responsive" style="max-height: 520px; overflow-y: auto;">
                                <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                                    <thead class="table-primary">
                                        <tr>
                                            <th>時間</th>
                                            <th>撥出 → 撥入</th>
                                            <th>藥品</th>
                                            <th>領藥號/退藥號</th>
                                            <th>病歷號</th>
                                            <th>數量</th>
                                            <th>結存量</th>
                                            <th>藥師</th>
                                            <th>狀態</th>
                                            <th>操作</th>
                                        </tr>
                                    </thead>
                                    <tbody id="recentTwoDaysTransferBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 藥庫調撥管制藥 -->
                <div id="content-ctrl-store-transfer" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white border-danger border-2">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="text-danger fw-bold mb-0">🚚 藥庫調撥管制藥</h5>
                            <div class="d-flex align-items-center gap-2">
                                <button type="button" class="btn btn-sm btn-outline-danger fw-bold" id="storeToggleCreatePanelBtn">➕ 新增藥庫調撥</button>
                                <span class="badge bg-dark" id="stFlowCountBadge">0 個流向</span>
                                <span class="badge bg-danger" id="stPageTotalBadge">共 0 筆</span>
                            </div>
                        </div>

                        <div id="storeCreateBatchPanel" class="p-3 bg-light border border-danger rounded mb-3 hidden">
                            <div class="row g-2 align-items-end mb-3">
                                <div class="col-md-4">
                                    <label for="storeTargetStationSelect" class="form-label small fw-bold text-danger mb-1">選擇調撥目標單位</label>
                                    <select class="form-select form-select-sm border-danger fw-bold" id="storeTargetStationSelect">
                                        <option value="門診藥局">門診藥局</option>
                                        <option value="住院藥局">住院藥局</option>
                                        <option value="急診藥局">急診藥局</option>
                                        <option value="調配藥局">調配藥局</option>
                                    </select>
                                </div>
                                <div class="col-md-5">
                                    <div class="small text-muted">輸入「調撥藥品數量」可即時預覽目標單位結存量；按「調撥」後建立 <code>藥品管理組 ➔ 目標單位</code> 紀錄。</div>
                                </div>
                                <div class="col-md-3 text-md-end">
                                    <button type="button" class="btn btn-danger btn-sm w-100 fw-bold" id="storeSubmitBatchTransferBtn">🚚 調撥</button>
                                </div>
                            </div>

                            <div class="table-responsive" style="max-height: 320px; overflow-y: auto;">
                                <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                                    <thead class="table-danger">
                                        <tr>
                                            <th style="width:12%;">藥品代碼</th>
                                            <th style="width:12%;">批價代碼</th>
                                            <th class="text-start">管制藥品名稱</th>
                                            <th style="width:16%;">目標單位目前結存</th>
                                            <th style="width:17%;">調撥藥品數量</th>
                                            <th style="width:17%;">調撥後目標結存</th>
                                        </tr>
                                    </thead>
                                    <tbody id="storeTransferTableBody"></tbody>
                                </table>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-2">
                                    <label class="small fw-bold">開始日期（留空不限）</label>
                                    <input type="date" class="form-control form-control-sm" id="stStartDate">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">結束日期（留空不限）</label>
                                    <input type="date" class="form-control form-control-sm" id="stEndDate">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">調撥作業類型</label>
                                    <select class="form-select form-select-sm" id="stWorkTypeFilter">
                                        <option value="全部">全部作業</option>
                                        <option value="一般調撥作業">一般調撥作業</option>
                                        <option value="藥庫調撥管制藥作業">藥庫調撥管制藥作業</option>
                                    </select>
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">流向（撥出 ➔ 撥入）</label>
                                    <select class="form-select form-select-sm" id="stFlowFilter">
                                        <option value="全部">全部流向</option>
                                    </select>
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">藥品關鍵字</label>
                                    <input type="text" class="form-control form-control-sm" id="stDrugKeyword" placeholder="代碼或藥名...">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">SAP 狀態</label>
                                    <select class="form-select form-select-sm" id="stStatusFilter">
                                        <option value="待處理">待處理（未標記）</option>
                                        <option value="全部">全部狀態</option>
                                        <option value="已輸入SAP">已輸入SAP</option>
                                        <option value="不輸入SAP">不輸入SAP</option>
                                    </select>
                                </div>
                            </div>
                            <div class="row g-2 mt-2 align-items-center">
                                <div class="col-auto">
                                    <button type="button" class="btn btn-outline-secondary btn-sm" id="stTodayBtn">📅 僅看今日</button>
                                </div>
                                <div class="col-auto ms-auto d-flex gap-2">
                                    <button type="button" class="btn btn-danger btn-sm fw-bold" id="stSearchBtn">🔍 查詢</button>
                                    <button type="button" class="btn btn-success btn-sm fw-bold" id="stDownloadCsvBtn">🖨️ 列印 CSV 檔</button>
                                </div>
                            </div>
                        </div>

                        <div class="d-flex flex-wrap justify-content-between align-items-center p-2 mb-3 bg-white border border-danger rounded gap-2">
                            <div class="d-flex align-items-center gap-2">
                                <button type="button" class="btn btn-sm btn-outline-dark" id="stSelectAllBtn">☑️ 全選</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary" id="stDeselectAllBtn">⬜ 全取</button>
                                <span class="small fw-bold text-danger" id="stSelectedCountLabel">已選 0 筆明細</span>
                            </div>
                            <div class="d-flex flex-wrap align-items-center gap-2">
                                <input type="text" class="form-control form-control-sm" id="stBatchReasonInput" placeholder="原因／備註（非必填）" style="width: 220px;">
                                <button type="button" class="btn btn-sm btn-success fw-bold" id="stBatchMarkDoneBtn">✅ 已輸入SAP</button>
                                <button type="button" class="btn btn-sm btn-warning text-dark fw-bold" id="stBatchMarkSkipBtn">⏭️ 不輸入SAP</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary" id="stBatchClearBtn">↩️ 改回待處理</button>
                            </div>
                        </div>

                        <div id="stGroupedContainer"></div>
                    </div>
                </div>

                <!-- 調撥明細 -->
                <div id="content-export-summary" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <div>
                                <h5 class="text-primary fw-bold mb-0">📊 調撥明細</h5>
                                <small class="text-muted" id="expPerspectiveLabel">目前視角：-</small>
                            </div>
                            <div class="d-flex align-items-center gap-2">
                                <div class="btn-group btn-group-sm" role="group" aria-label="調撥明細顯示模式">
                                    <button type="button" class="btn btn-primary active fw-bold" id="expModeFlowBtn">🚚 流向模式</button>
                                    <button type="button" class="btn btn-outline-primary fw-bold" id="expModeTimeBtn">🕒 時間模式</button>
                                </div>
                                <span class="badge bg-dark" id="expFlowCountBadge">0 個流向</span>
                                <span class="badge bg-primary" id="expPageTotalBadge">共 0 筆</span>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-2">
                                    <label class="small fw-bold">開始日期</label>
                                    <input type="date" class="form-control form-control-sm" id="expStartDate">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">結束日期</label>
                                    <input type="date" class="form-control form-control-sm" id="expEndDate">
                                </div>
                                <div class="col-md-3">
                                    <label class="small fw-bold">藥品關鍵字</label>
                                    <input type="text" class="form-control form-control-sm" id="expDrugKeyword" placeholder="代碼或藥名...">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">管制藥篩選</label>
                                    <select class="form-select form-select-sm" id="expIsCtrl">
                                        <option value="全部">全部</option>
                                        <option value="1">僅管制藥</option>
                                        <option value="0">僅非管制藥</option>
                                    </select>
                                </div>
                                <div class="col-md-3">
                                    <label class="small fw-bold">SAP 狀態</label>
                                    <select class="form-select form-select-sm" id="expSapStatus">
                                        <option value="全部">全部狀態</option>
                                        <option value="待處理">待處理</option>
                                        <option value="已輸入SAP">已輸入SAP</option>
                                        <option value="不輸入SAP">不輸入SAP</option>
                                    </select>
                                </div>
                            </div>

                            <div class="mt-3 pt-2 border-top">
                                <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
                                    <label class="small fw-bold text-dark mb-0">🚚 流向篩選（複選，預設帶出與登入單位相關流向）：</label>
                                    <div class="d-flex gap-1">
                                        <button type="button" class="btn btn-outline-primary py-0 px-2" style="font-size:0.75rem;" id="expFlowDefaultBtn">還原登入單位相關</button>
                                        <button type="button" class="btn btn-outline-dark py-0 px-2" style="font-size:0.75rem;" id="expFlowSelectAllBtn">全選</button>
                                        <button type="button" class="btn btn-outline-secondary py-0 px-2" style="font-size:0.75rem;" id="expFlowClearAllBtn">全取</button>
                                    </div>
                                </div>
                                <div id="expFlowCheckboxContainer" class="d-flex flex-wrap gap-2 p-2 bg-white border rounded" style="max-height: 110px; overflow-y: auto;">
                                    <span class="text-muted small">尚未載入流向</span>
                                </div>
                            </div>

                            <div class="row g-2 mt-2 align-items-center">
                                <div class="col-auto">
                                    <button type="button" class="btn btn-outline-secondary btn-sm" id="expTodayBtn">📅 今天</button>
                                </div>
                                <div class="col-auto ms-auto d-flex gap-2">
                                    <button type="button" class="btn btn-primary btn-sm fw-bold" id="expSearchBtn">🔍 查詢</button>
                                    <button type="button" class="btn btn-success btn-sm fw-bold" id="expDownloadCsvBtn">🖨️ 列印 CSV 檔</button>
                                </div>
                            </div>
                        </div>

                        <div class="d-flex flex-wrap justify-content-between align-items-center p-2 mb-3 bg-white border border-danger rounded gap-2">
                            <div class="d-flex align-items-center gap-2">
                                <span class="small fw-bold text-danger" id="expSelectedCountLabel">已選 0 筆明細</span>
                            </div>
                            <div class="d-flex flex-wrap align-items-center gap-2">
                                <label for="expBatchVoidReasonInput" class="small fw-bold text-dark mb-0">作廢理由：</label>
                                <input type="text" class="form-control form-control-sm" id="expBatchVoidReasonInput" value="輸入錯誤" placeholder="輸入作廢理由（預設輸入錯誤）" style="width: 220px;">
                                <button type="button" class="btn btn-sm btn-danger fw-bold" id="expBatchVoidBtn">🗑️ 批次作廢</button>
                            </div>
                        </div>

                        <div id="expGroupedContainer"></div>
                    </div>
                </div>

                <!-- 藥庫SAP登帳匯總 -->
                <div id="content-sap-summary" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="text-primary fw-bold mb-0">📦 藥庫SAP登帳匯總</h5>
                            <div class="d-flex gap-2">
                                <span class="badge bg-dark" id="sapFlowCountBadge">0 個流向</span>
                                <span class="badge bg-primary" id="sapPageTotalBadge">共 0 筆</span>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-2">
                                    <label class="small fw-bold">開始日期（留空不限）</label>
                                    <input type="date" class="form-control form-control-sm" id="sapStartDate">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">結束日期（留空不限）</label>
                                    <input type="date" class="form-control form-control-sm" id="sapEndDate">
                                </div>
                                <div class="col-md-3">
                                    <label class="small fw-bold">流向（撥出 ➔ 撥入）</label>
                                    <select class="form-select form-select-sm" id="sapFlowFilter">
                                        <option value="全部">全部流向</option>
                                    </select>
                                </div>
                                <div class="col-md-3">
                                    <label class="small fw-bold">藥品關鍵字</label>
                                    <input type="text" class="form-control form-control-sm" id="sapDrugKeyword" placeholder="代碼或藥名...">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">SAP 狀態</label>
                                    <select class="form-select form-select-sm" id="sapStatusFilter">
                                        <option value="待處理">待處理（未標記）</option>
                                        <option value="全部">全部狀態</option>
                                        <option value="已輸入SAP">已輸入SAP</option>
                                        <option value="不輸入SAP">不輸入SAP</option>
                                    </select>
                                </div>
                            </div>
                            <div class="row g-2 mt-2 align-items-center">
                                <div class="col-auto">
                                    <button type="button" class="btn btn-outline-secondary btn-sm" id="sapTodayBtn">📅 僅看今日</button>
                                </div>
                                <div class="col-auto ms-auto d-flex gap-2">
                                    <button type="button" class="btn btn-primary btn-sm fw-bold" id="sapSearchBtn">🔍 查詢</button>
                                    <button type="button" class="btn btn-success btn-sm fw-bold" id="sapDownloadCsvBtn">🖨️ 列印 CSV 檔</button>
                                </div>
                            </div>
                        </div>

                        <div id="sapActionToolbar" class="d-flex flex-wrap justify-content-between align-items-center p-2 mb-3 bg-white border border-primary rounded gap-2">
                            <div class="d-flex align-items-center gap-2">
                                <button type="button" class="btn btn-sm btn-outline-dark" id="sapSelectAllBtn">☑️ 全選</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary" id="sapDeselectAllBtn">⬜ 全取</button>
                                <span class="small fw-bold text-primary" id="sapSelectedCountLabel">已選 0 筆明細</span>
                            </div>
                            <div id="sapManageControls" class="d-flex flex-wrap align-items-center gap-2">
                                <input type="text" class="form-control form-control-sm" id="sapBatchReasonInput" placeholder="原因／備註（非必填）" style="width: 220px;">
                                <button type="button" class="btn btn-sm btn-success fw-bold" id="sapBatchMarkDoneBtn">✅ 已輸入SAP</button>
                                <button type="button" class="btn btn-sm btn-warning text-dark fw-bold" id="sapBatchMarkSkipBtn">⏭️ 不輸入SAP</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary" id="sapBatchClearBtn">↩️ 改回待處理</button>
                            </div>
                        </div>

                        <div id="sapGroupedContainer"></div>
                    </div>
                </div>

                <!-- 管藥交接班作業(詳細) -->
                <div id="content-ctrl-handover" class="hidden">
                    <div class="card academic-card p-3 p-md-4 border-danger border-2">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <div class="d-flex align-items-center gap-2">
                                <h4 class="text-danger fw-bold mb-0">🔄 管藥交接班作業(詳細)</h4>
                                <span class="badge bg-danger" id="handoverStationBadge"></span>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-danger fw-bold" id="backToHandoverListBtn">
                                ↩️ 返回
                            </button>
                        </div>

                        <div class="alert alert-warning py-2 px-3 mb-3" id="handoverCombinedStatusBox">
                            <div class="fw-bold" id="handoverStatusText">載入中...</div>
                            <div class="small mt-1" id="handoverPendingInfo">待接班確認單：無</div>
                            <div class="small fw-bold text-dark mt-1 hidden" id="handoverReadonlyNotice">🔒 目前檢視的不是最新一筆有效交接紀錄，僅供檢視快照與明細（不可修改）。</div>
                        </div>

                        <div id="handoverUnreviewedAlertBox" class="alert alert-danger py-2 px-3 mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2 hidden" role="alert">
                            <div class="small fw-bold mb-0" id="handoverUnreviewedText">⚠️ 統計區間內尚有 0 筆管制藥紀錄尚未「已覆核」，無法執行「鎖定並接班確認封存」。</div>
                            <button type="button" class="btn btn-sm btn-danger fw-bold" id="goReviewUncheckedCtrlBtn">
                                🔍 前往覆核未確認紀錄
                            </button>
                        </div>

                        <div class="row g-3 align-items-start">
                            <div class="col-lg-4">
                                <div class="p-3 bg-light border border-danger rounded mb-3" id="handoverLockCard">
                                    <div class="d-flex justify-content-between align-items-center mb-2">
                                        <div class="fw-bold text-danger">📤 交班作業（交班必填）</div>
                                        <span class="badge bg-info text-dark" id="handoverLockStateBadge">待核對</span>
                                    </div>

                                    <label class="form-label fw-bold small mb-1">選擇交班班別：</label>
                                    <select class="form-select form-select-sm border-danger mb-2" id="handoverShiftSelect">
                                        <option value="開門班">開門班</option>
                                        <option value="交接班">交接班</option>
                                        <option value="關門班">關門班</option>
                                    </select>

                                    <label class="form-label fw-bold small mb-1">交班藥師（必填，選取後需驗證密碼）：</label>
                                    <div class="position-relative mb-1">
                                        <div class="input-group input-group-sm">
                                            <input type="text" class="form-control" id="handoverOpSearchInput" placeholder="姓名或員編..." autocomplete="off">
                                            <button class="btn btn-outline-secondary" type="button" id="handoverResetOpBtn">重置</button>
                                        </div>
                                        <div id="handover-op-autocomplete-list" class="autocomplete-items shadow w-100"></div>
                                    </div>
                                    <div class="small text-danger fw-bold mb-2" id="handoverOpDisplay">尚未驗證</div>

                                    <button type="button" class="btn btn-danger btn-sm w-100 fw-bold mb-2" id="updateToNowHandoverBtn">
                                        🔄 更新至目前時間
                                    </button>

                                    <div class="small text-dark bg-white border rounded p-2 font-monospace" id="handoverPeriodRangeText">
                                        統計區間（台灣時間）：尚未更新
                                    </div>
                                </div>

                                <div class="p-3 bg-light border border-primary rounded" id="receiverConfirmCard">
                                    <div class="d-flex justify-content-between align-items-center mb-2">
                                        <div class="fw-bold text-primary">📥 接班作業（接班確認必填）</div>
                                        <span class="badge bg-secondary" id="receiverLockStateBadge">尚未鎖定</span>
                                    </div>

                                    <label class="form-label fw-bold small text-primary mb-1">接班藥師（接班確認必填，選取後需驗證密碼）：</label>
                                    <div class="position-relative mb-1">
                                        <div class="input-group input-group-sm">
                                            <input type="text" class="form-control" id="receiverOpSearchInput" placeholder="輸入接班人姓名或員編..." autocomplete="off">
                                            <button class="btn btn-outline-secondary" type="button" id="receiverResetOpBtn">重置</button>
                                        </div>
                                        <div id="receiver-op-autocomplete-list" class="autocomplete-items shadow w-100"></div>
                                    </div>
                                    <div class="small text-primary fw-bold mb-2" id="receiverOpDisplay">尚未選擇</div>

                                    <label class="form-label fw-bold small mb-1">備註（交／接班為同一人時必填）：</label>
                                    <textarea class="form-control form-control-sm mb-3" id="handoverRemark" rows="2" placeholder="若交班與接班為同一人，請務必填寫原因備註"></textarea>

                                    <button type="button" class="btn btn-success btn-sm w-100 fw-bold mb-2" id="confirmHandoverBtn">
                                        🔒 鎖定並接班確認封存
                                    </button>
                                    <button type="button" class="btn btn-outline-danger btn-sm w-100 fw-bold hidden" id="unlockRehandoverBtn">
                                        🗑️ 作廢重新交班
                                    </button>
                                </div>
                            </div>

                            <div class="col-lg-8">
                                <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
                                    <div class="fw-bold small text-dark">
                                        📋 管制藥結存與當班異動清單（點「明細」可展開區間內調劑／退藥／調撥紀錄）
                                    </div>
                                    <span class="badge bg-secondary" id="handoverDrugCountBadge">0 項</span>
                                </div>
                                <div class="table-responsive border rounded" style="max-height: 540px; overflow-y: auto;">
                                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 small">
                                        <thead class="table-danger sticky-top">
                                            <tr>
                                                <th style="width:10%;">藥品代碼</th>
                                                <th class="text-start">藥品名稱</th>
                                                <th style="width:10%;">前班結存</th>
                                                <th style="width:15%;">當班異動加總</th>
                                                <th style="width:11%;">當班結存</th>
                                                <th style="width:12%;">實體點交</th>
                                                <th style="width:9%;">明細</th>
                                            </tr>
                                        </thead>
                                        <tbody id="handoverInventoryBody"></tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 管藥交接班作業（主頁：班別選擇、新增與紀錄清單） -->
                <div id="content-ctrl-handover-history" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="text-danger fw-bold mb-0">🔄 管藥交接班作業</h5>
                            <span class="badge bg-danger" id="handoverHistStationBadge"></span>
                        </div>
                        <div class="alert alert-secondary py-2 px-3 mb-3 small fw-bold" id="handoverFlowStepper">
                            流程：載入中...
                        </div>

                        <div class="p-3 bg-light border border-danger rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-4">
                                    <label for="handoverListShiftSelect" class="form-label small fw-bold text-danger mb-1">選擇交班班別：</label>
                                    <select class="form-select form-select-sm border-danger fw-bold" id="handoverListShiftSelect">
                                        <option value="開門班">開門班</option>
                                        <option value="交接班">交接班</option>
                                        <option value="關門班">關門班</option>
                                    </select>
                                </div>
                                <div class="col-md-5">
                                    <div class="small text-muted" id="handoverNextShiftHint">依前次有效交接紀錄自動帶入預設班別</div>
                                </div>
                                <div class="col-md-3 text-md-end">
                                    <button type="button" class="btn btn-danger btn-sm w-100 fw-bold" id="createHandoverFromListBtn">
                                        ➕ 新增交接班並前往詳細
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div class="table-responsive">
                            <table class="table table-bordered table-sm text-center align-middle">
                                <thead class="table-danger">
                                    <tr>
                                        <th>鎖定／建立時間</th>
                                        <th>統計起始時間</th>
                                        <th>統計結束時間</th>
                                        <th>班別</th>
                                        <th>交班人</th>
                                        <th>接班人</th>
                                        <th>備註</th>
                                        <th>作廢理由</th>
                                        <th>更新時間</th>
                                        <th>更新人員</th>
                                        <th>狀態</th>
                                        <th>詳細／操作</th>
                                    </tr>
                                </thead>
                                <tbody id="handoverHistTableBody"></tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <!-- 管藥鑰匙交接（僅急診藥局） -->
                <div id="content-ctrl-key-handover" class="hidden">
                    <div class="card academic-card p-3 p-md-4 border-danger border-2">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h4 class="text-danger fw-bold mb-0">🔑 管藥鑰匙交接</h4>
                            <span class="badge bg-danger" id="keyHandoverStationBadge"></span>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-4">
                                    <label for="keyHandoverStartDate" class="form-label small fw-bold mb-1">起始日期</label>
                                    <input type="date" class="form-control form-control-sm" id="keyHandoverStartDate">
                                </div>
                                <div class="col-md-4">
                                    <label for="keyHandoverEndDate" class="form-label small fw-bold mb-1">結束日期</label>
                                    <input type="date" class="form-control form-control-sm" id="keyHandoverEndDate">
                                </div>
                                <div class="col-md-4 d-flex gap-2">
                                    <button type="button" class="btn btn-danger btn-sm flex-fill fw-bold" id="searchKeyHandoverBtn">查詢</button>
                                    <button type="button" class="btn btn-outline-secondary btn-sm fw-bold" id="resetKeyHandoverTodayBtn">今日</button>
                                </div>
                            </div>
                        </div>

                        <div class="mb-4">
                            <h5 class="text-danger fw-bold border-bottom pb-1 mb-2">門診藥局</h5>
                            <div class="table-responsive">
                                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                                    <thead class="table-danger">
                                        <tr>
                                            <th>日期</th>
                                            <th>開門班藥師</th>
                                            <th>開門班時間</th>
                                            <th>關門班藥師</th>
                                            <th>關門班時間</th>
                                            <th>保管鑰匙藥師</th>
                                            <th>保管鑰匙時間</th>
                                            <th>狀態</th>
                                            <th>操作</th>
                                        </tr>
                                    </thead>
                                    <tbody id="keyHandoverOpdBody"></tbody>
                                </table>
                            </div>
                        </div>

                        <div>
                            <h5 class="text-danger fw-bold border-bottom pb-1 mb-2">住院藥局</h5>
                            <div class="table-responsive">
                                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                                    <thead class="table-danger">
                                        <tr>
                                            <th>日期</th>
                                            <th>開門班藥師</th>
                                            <th>開門班時間</th>
                                            <th>關門班藥師</th>
                                            <th>關門班時間</th>
                                            <th>保管鑰匙藥師</th>
                                            <th>保管鑰匙時間</th>
                                            <th>狀態</th>
                                            <th>操作</th>
                                        </tr>
                                    </thead>
                                    <tbody id="keyHandoverIpdBody"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 2. 1-3級管藥調劑作業分頁 -->
                <div id="content-ctrl-drug" class="row g-3 hidden position-relative">
                    <div id="ctrlSystemLockOverlay1" class="lock-overlay position-absolute top-0 start-0 w-100 h-100 d-flex flex-column justify-content-center align-items-center hidden">
                        <h2 class="text-danger fw-bold">🔒 調劑作業已鎖定</h2>
                        <p class="fw-bold" id="ctrlLockMessage1"></p>
                        <button type="button" class="btn btn-danger" onclick="switchTab('ctrl-handover')">👉 前往交接班作業</button>
                    </div>

                    <div class="col-md-5">
                        <div class="card academic-card p-3 p-md-4 border-danger border-2">
                            <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                                <h5 class="text-danger fw-bold mb-0">💊 1-3級管藥調劑作業</h5>
                                <div class="d-flex align-items-center gap-2">
                                    <button type="button" class="btn btn-sm btn-outline-danger fw-bold" onclick="openCtrlRealtimeBalanceModal('dispense')">📊 查看目前即時結存量</button>
                                    <span class="badge bg-danger" id="ctrlStationDisplay"></span>
                                </div>
                            </div>

                            <div class="mb-3">
                                <label for="ctrlActionType" class="form-label small fw-bold text-danger mb-1">工作項目</label>
                                <select class="form-select form-select-sm border-danger" id="ctrlActionType"></select>
                            </div>

                            <div class="mb-3 p-2 bg-light border rounded position-relative">
                                <label for="ctrlOperatorSearchInput" class="form-label small fw-bold mb-1">操作藥師</label>
                                <div class="input-group input-group-sm">
                                    <input type="text" class="form-control" id="ctrlOperatorSearchInput" placeholder="姓名或員編...">
                                    <button class="btn btn-outline-danger" type="button" id="ctrlResetOperatorBtn">重置</button>
                                </div>
                                <div id="ctrl-operator-autocomplete-list" class="autocomplete-items shadow w-100"></div>
                                <div class="small text-danger fw-bold mt-1" id="ctrlOperatorDisplay"></div>
                            </div>

                            <div class="mb-3">
                                <label for="ctrlRemarkInput" class="form-label small fw-bold mb-1">備註說明</label>
                                <input type="text" class="form-control form-control-sm" id="ctrlRemarkInput" placeholder="備註說明...">
                            </div>

                            <div class="btn-group w-100 mb-3" role="group" aria-label="管藥調劑輸入模式">
                                <input type="radio" class="btn-check" name="ctrlInputMode" id="ctrlModeBarcode" checked>
                                <label class="btn btn-outline-danger" for="ctrlModeBarcode">條碼刷入</label>
                                <input type="radio" class="btn-check" name="ctrlInputMode" id="ctrlModeManual">
                                <label class="btn btn-outline-danger" for="ctrlModeManual">手動搜尋</label>
                            </div>

                            <div id="ctrlBarcodeSection">
                                <label for="ctrlBarcodeInput" class="form-label small fw-bold text-danger mb-1">刷入管藥條碼</label>
                                <input type="text" class="form-control form-control-lg border-danger" id="ctrlBarcodeInput" inputmode="latin" lang="en" style="ime-mode: disabled;" placeholder="刷入管藥條碼...">
                            </div>

                            <div id="ctrlManualSection" class="hidden position-relative">
                                <label for="ctrlDrugSearchInput" class="form-label small fw-bold text-danger mb-1">搜尋調劑藥品（輸入關鍵字後按 Enter 選取）</label>
                                <input type="text" class="form-control form-control-lg border-danger" id="ctrlDrugSearchInput" placeholder="輸入批價代碼、藥品代碼或藥名...">
                                <div id="ctrl-autocomplete-list" class="autocomplete-items shadow w-100"></div>

                                <div id="ctrlManualQtySection" class="mt-3 p-3 bg-light border border-danger rounded hidden">
                                    <div class="mb-2"><strong id="ctrlManualSelectedDrug" class="text-danger"></strong></div>
                                    <div class="mb-2">
                                        <label for="ctrlManualPrescribeDate" class="form-label small fw-bold mb-1">處方日期</label>
                                        <input type="date" class="form-control form-control-sm" id="ctrlManualPrescribeDate">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlManualPatientNo" class="form-label small fw-bold mb-1">病歷號</label>
                                        <input type="text" class="form-control form-control-sm" id="ctrlManualPatientNo" placeholder="輸入病歷號">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlManualPrescribeNo" class="form-label small fw-bold mb-1">領藥號</label>
                                        <input type="text" class="form-control form-control-sm" id="ctrlManualPrescribeNo" placeholder="輸入領藥號">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlManualQtyInput" class="form-label small fw-bold text-danger mb-1">調劑數量（輸入後按 Enter 送出）</label>
                                        <input type="number" class="form-control border-danger" id="ctrlManualQtyInput" placeholder="輸入數量按 Enter" min="1">
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="col-md-7">
                        <div class="card academic-card p-3 p-md-4 bg-light border-danger h-100">
                            <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                                <div class="d-flex align-items-center gap-2">
                                    <h5 class="text-danger fw-bold mb-0">本班管藥調劑紀錄（近兩日）</h5>
                                    <span class="badge bg-secondary" id="ctrlDayDateBadge"></span>
                                    <span class="badge bg-danger" id="ctrlQueueCount">0 筆</span>
                                </div>
                                <div class="btn-group btn-group-sm" role="group" aria-label="切換調劑紀錄日期">
                                    <button type="button" class="btn btn-danger active" id="ctrlDayTodayBtn">今日</button>
                                    <button type="button" class="btn btn-outline-danger" id="ctrlDayYesterdayBtn">昨日</button>
                                </div>
                            </div>

                            <div class="mb-3">
                                <input type="text" class="form-control form-control-sm" id="ctrlFilterInput" placeholder="模糊篩選：藥品代碼、藥名、工作項目、藥師、狀態...">
                            </div>

                            <div class="table-responsive" style="max-height: 520px; overflow-y: auto;">
                                <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                                    <thead class="table-danger">
                                        <tr>
                                            <th>時間</th>
                                            <th>工作項目</th>
                                            <th>藥品</th>
                                            <th>領藥號/退藥號</th>
                                            <th>病歷號</th>
                                            <th>數量</th>
                                            <th>結存量</th>
                                            <th>藥師</th>
                                            <th>狀態</th>
                                            <th>操作</th>
                                        </tr>
                                    </thead>
                                    <tbody id="ctrlRecentList"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 3. 1-3級管藥退藥作業分頁 -->
                <div id="content-ctrl-return" class="row g-3 hidden position-relative">
                    <div id="ctrlSystemLockOverlay2" class="lock-overlay position-absolute top-0 start-0 w-100 h-100 d-flex flex-column justify-content-center align-items-center hidden">
                        <h2 class="text-warning fw-bold">🔒 退藥作業已鎖定</h2>
                        <p class="fw-bold" id="ctrlLockMessage2"></p>
                        <button type="button" class="btn btn-warning text-dark fw-bold" onclick="switchTab('ctrl-handover')">👉 前往交接班作業</button>
                    </div>

                    <div class="col-md-5">
                        <div class="card academic-card p-3 p-md-4 border-warning border-2">
                            <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                                <h5 class="fw-bold mb-0" style="color: #c2410c;">🔙 1-3級管藥退藥作業</h5>
                                <div class="d-flex align-items-center gap-2">
                                    <button type="button" class="btn btn-sm btn-outline-warning text-dark fw-bold" onclick="openCtrlRealtimeBalanceModal('return')">📊 查看目前即時結存量</button>
                                    <span class="badge text-dark" style="background-color: #fdba74;" id="ctrlRetStationDisplay"></span>
                                </div>
                            </div>

                            <div class="mb-3">
                                <label for="ctrlRetActionType" class="form-label small fw-bold mb-1" style="color: #c2410c;">工作項目</label>
                                <select class="form-select form-select-sm" style="border-color: #ea580c;" id="ctrlRetActionType"></select>
                            </div>

                            <div class="mb-3 p-2 bg-light border rounded position-relative">
                                <label for="ctrlRetOperatorSearchInput" class="form-label small fw-bold mb-1">操作藥師</label>
                                <div class="input-group input-group-sm">
                                    <input type="text" class="form-control" id="ctrlRetOperatorSearchInput" placeholder="姓名或員編...">
                                    <button class="btn btn-outline-warning text-dark" type="button" id="ctrlRetResetOperatorBtn">重置</button>
                                </div>
                                <div id="ctrl-ret-operator-autocomplete-list" class="autocomplete-items shadow w-100"></div>
                                <div class="small fw-bold mt-1" style="color: #c2410c;" id="ctrlRetOperatorDisplay"></div>
                            </div>

                            <div class="mb-3">
                                <label for="ctrlRetRemarkInput" class="form-label small fw-bold mb-1">退藥備註</label>
                                <input type="text" class="form-control form-control-sm" id="ctrlRetRemarkInput" placeholder="退藥備註...">
                            </div>

                            <div class="btn-group w-100 mb-3" role="group" aria-label="管藥退藥輸入模式">
                                <input type="radio" class="btn-check" name="ctrlRetInputMode" id="ctrlRetModeBarcode" checked>
                                <label class="btn btn-outline-warning text-dark fw-bold" for="ctrlRetModeBarcode">條碼退藥</label>
                                <input type="radio" class="btn-check" name="ctrlRetInputMode" id="ctrlRetModeManual">
                                <label class="btn btn-outline-warning text-dark fw-bold" for="ctrlRetModeManual">手動退藥</label>
                            </div>

                            <div id="ctrlRetBarcodeSection">
                                <label for="ctrlRetBarcodeInput" class="form-label small fw-bold mb-1" style="color: #c2410c;">刷入原管藥條碼</label>
                                <input type="text" class="form-control form-control-lg" style="border-color: #ea580c; ime-mode: disabled;" id="ctrlRetBarcodeInput" inputmode="latin" lang="en" placeholder="刷入原管藥條碼...">

                                <div id="ctrlRetBarcodeConfirmSection" class="mt-3 p-3 bg-light border rounded hidden" style="border-color: #ea580c !important;">
                                    <div class="d-flex justify-content-between align-items-center mb-2">
                                        <strong id="ctrlRetParsedDrug" style="color: #c2410c;"></strong>
                                        <button type="button" class="btn btn-sm btn-outline-secondary" id="ctrlRetCancelBarcodeBtn">取消</button>
                                    </div>
                                    <div class="small mb-2">
                                        病歷號: <span id="ctrlRetParsedPatient"></span> | 領藥號: <span id="ctrlRetParsedPrescribe"></span> | 日期: <span id="ctrlRetParsedDate"></span>
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlRetBarcodeReturnNo" class="form-label small fw-bold mb-1">退藥單號</label>
                                        <input type="text" class="form-control form-control-sm" id="ctrlRetBarcodeReturnNo" placeholder="退藥單號">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlRetBarcodeQty" class="form-label small fw-bold mb-1" style="color: #c2410c;">退藥數量（預設條碼數量，可修改後按 Enter 送出）</label>
                                        <input type="number" class="form-control" style="border-color: #ea580c;" id="ctrlRetBarcodeQty" placeholder="退藥數量按 Enter" min="1">
                                    </div>
                                </div>
                            </div>

                            <div id="ctrlRetManualSection" class="hidden position-relative">
                                <label for="ctrlRetDrugSearchInput" class="form-label small fw-bold mb-1" style="color: #c2410c;">搜尋退藥品項（輸入關鍵字後按 Enter 選取）</label>
                                <input type="text" class="form-control form-control-lg" style="border-color: #ea580c;" id="ctrlRetDrugSearchInput" placeholder="搜尋退藥品項...">
                                <div id="ctrl-ret-autocomplete-list" class="autocomplete-items shadow w-100"></div>

                                <div id="ctrlRetManualQtySection" class="mt-3 p-3 bg-light border rounded hidden" style="border-color: #ea580c !important;">
                                    <div class="mb-2"><strong id="ctrlRetManualSelectedDrug" style="color: #c2410c;"></strong></div>
                                    <div class="mb-2">
                                        <label for="ctrlRetManualPrescribeDate" class="form-label small fw-bold mb-1">處方日期</label>
                                        <input type="date" class="form-control form-control-sm" id="ctrlRetManualPrescribeDate">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlRetManualPatientNo" class="form-label small fw-bold mb-1">病歷號</label>
                                        <input type="text" class="form-control form-control-sm" id="ctrlRetManualPatientNo" placeholder="病歷號">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlRetManualPrescribeNo" class="form-label small fw-bold mb-1">領藥號</label>
                                        <input type="text" class="form-control form-control-sm" id="ctrlRetManualPrescribeNo" placeholder="領藥號">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlRetManualReturnNo" class="form-label small fw-bold mb-1">退藥單號</label>
                                        <input type="text" class="form-control form-control-sm" id="ctrlRetManualReturnNo" placeholder="退藥單號">
                                    </div>
                                    <div class="mb-2">
                                        <label for="ctrlRetManualQtyInput" class="form-label small fw-bold mb-1" style="color: #c2410c;">退藥數量（輸入後按 Enter 送出）</label>
                                        <input type="number" class="form-control" style="border-color: #ea580c;" id="ctrlRetManualQtyInput" placeholder="退藥數量按 Enter" min="1">
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="col-md-7">
                        <div class="card academic-card p-3 p-md-4 bg-light h-100" style="border-color: #ea580c;">
                            <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                                <div class="d-flex align-items-center gap-2">
                                    <h5 class="fw-bold mb-0" style="color: #c2410c;">本班管藥退藥紀錄（近兩日）</h5>
                                    <span class="badge bg-secondary" id="ctrlRetDayDateBadge"></span>
                                    <span class="badge text-dark" style="background-color: #fdba74;" id="ctrlRetQueueCount">0 筆</span>
                                </div>
                                <div class="btn-group btn-group-sm" role="group" aria-label="切換退藥紀錄日期">
                                    <button type="button" class="btn btn-outline-warning text-dark active" id="ctrlRetDayTodayBtn">今日</button>
                                    <button type="button" class="btn btn-outline-warning text-dark" id="ctrlRetDayYesterdayBtn">昨日</button>
                                </div>
                            </div>

                            <div class="mb-3">
                                <input type="text" class="form-control form-control-sm" id="ctrlRetFilterInput" placeholder="模糊篩選：藥品代碼、藥名、工作項目、藥師、狀態...">
                            </div>

                            <div class="table-responsive" style="max-height: 520px; overflow-y: auto;">
                                <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                                    <thead style="background-color: #ffedd5; color: #9a3412;">
                                        <tr>
                                            <th>時間</th>
                                            <th>工作項目</th>
                                            <th>藥品</th>
                                            <th>領藥號/退藥號</th>
                                            <th>病歷號</th>
                                            <th>數量</th>
                                            <th>結存量</th>
                                            <th>藥師</th>
                                            <th>狀態</th>
                                            <th>操作</th>
                                        </tr>
                                    </thead>
                                    <tbody id="ctrlRetRecentList"></tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 覆核管制藥 -->
                <div id="content-ctrl-history" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <div>
                                <h5 class="text-danger fw-bold mb-1">📊 覆核管制藥</h5>
                                <div class="d-flex flex-wrap align-items-center gap-2 mt-1 small">
                                    <span class="text-muted fw-bold" id="ctrlHistStationText">單位：-</span>
                                    <span class="text-muted">|</span>
                                    <label for="ctrlHistStartDateTime" class="fw-bold text-dark mb-0">統計起：</label>
                                    <input type="datetime-local" step="1" class="form-control form-control-sm font-monospace" id="ctrlHistStartDateTime" style="width: 215px;">
                                    <label for="ctrlHistEndDateTime" class="fw-bold text-dark mb-0">統計迄：</label>
                                    <input type="datetime-local" step="1" class="form-control form-control-sm font-monospace" id="ctrlHistEndDateTime" style="width: 215px;">
                                    <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" id="ctrlHistResetPeriodBtn" title="重設為交接班統計區間">重設交接區間</button>
                                </div>
                            </div>
                            <div class="d-flex align-items-center gap-2">
                                <div class="btn-group btn-group-sm" role="group" aria-label="檢視模式">
                                    <button type="button" class="btn btn-danger active fw-bold" id="ctrlHistModeReviewBtn">🗂️ 作業模式</button>
                                    <button type="button" class="btn btn-outline-danger fw-bold" id="ctrlHistModeListBtn">📋 時間模式</button>
                                </div>
                                <span class="badge bg-dark" id="ctrlHistGroupCountBadge">0 分段</span>
                                <span class="badge bg-danger" id="ctrlHistTotalBadge">共 0 筆</span>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-3">
                                    <label class="small fw-bold">作業類別</label>
                                    <select class="form-select form-select-sm" id="ctrlHistTypeFilter">
                                        <option value="全部">全部作業</option>
                                        <option value="調撥管制藥">僅調撥管制藥</option>
                                        <option value="退藥">僅退藥</option>
                                        <option value="調劑">僅調劑</option>
                                    </select>
                                </div>
                                <div class="col-md-5">
                                    <label class="small fw-bold">藥品關鍵字</label>
                                    <input type="text" class="form-control form-control-sm" id="ctrlHistKeyword" placeholder="代碼或藥名...">
                                </div>
                                <div class="col-md-4">
                                    <label class="small fw-bold">覆核狀態</label>
                                    <select class="form-select form-select-sm" id="ctrlHistReviewStatus">
                                        <option value="全部">全部狀態</option>
                                        <option value="待處理">待處理（未覆核）</option>
                                        <option value="已覆核">已覆核</option>
                                        <option value="異常">異常</option>
                                    </select>
                                </div>
                            </div>
                            <div class="row g-2 mt-2 align-items-center">
                                <div class="col-auto ms-auto d-flex gap-2">
                                    <button type="button" class="btn btn-danger btn-sm fw-bold" id="ctrlHistSearchBtn">🔍 重新整理區間</button>
                                    <button type="button" class="btn btn-success btn-sm fw-bold" id="ctrlHistDownloadCsvBtn">🖨️ 列印 CSV 檔</button>
                                </div>
                            </div>
                        </div>

                        <div class="d-flex flex-wrap justify-content-between align-items-center p-2 mb-3 bg-white border border-danger rounded gap-2">
                            <div class="d-flex align-items-center gap-2">
                                <button type="button" class="btn btn-sm btn-outline-dark" id="ctrlHistSelectAllBtn">☑️ 全選</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary" id="ctrlHistDeselectAllBtn">⬜ 全取</button>
                                <span class="small fw-bold text-danger" id="ctrlHistSelectedCountLabel">已選 0 筆明細</span>
                            </div>
                            <div class="d-flex flex-wrap align-items-center gap-2">
                                <input type="text" class="form-control form-control-sm" id="ctrlHistBatchReasonInput" placeholder="覆核備註（非必填）" style="width: 200px;">
                                <button type="button" class="btn btn-sm btn-success fw-bold" id="ctrlHistBatchApproveBtn">✅ 已覆核</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary" id="ctrlHistBatchClearBtn">↩️ 改回待處理</button>
                            </div>
                        </div>

                        <div id="ctrlHistContainer"></div>
                    </div>
                </div>

                <!-- 管制藥紀錄查詢 -->
                <div id="content-ctrl-query-only" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="text-danger fw-bold mb-0">🔎 管制藥紀錄查詢</h5>
                            <div class="d-flex align-items-center gap-2">
                                <span class="badge bg-dark" id="ctrlQueryGroupCountBadge">0 交接段</span>
                                <span class="badge bg-danger" id="ctrlQueryTotalBadge">共 0 筆</span>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-2">
                                    <label class="small fw-bold">開始日期</label>
                                    <input type="date" class="form-control form-control-sm" id="ctrlQueryStartDate">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">結束日期</label>
                                    <input type="date" class="form-control form-control-sm" id="ctrlQueryEndDate">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">單位</label>
                                    <select class="form-select form-select-sm" id="ctrlQueryStationFilter">
                                        <option value="全部">全部單位</option>
                                        <option value="門診藥局">門診藥局</option>
                                        <option value="住院藥局">住院藥局</option>
                                        <option value="急診藥局">急診藥局</option>
                                        <option value="調配藥局">調配藥局</option>
                                        <option value="藥品管理組">藥品管理組</option>
                                    </select>
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">作業類別</label>
                                    <select class="form-select form-select-sm" id="ctrlQueryTypeFilter">
                                        <option value="全部">全部作業</option>
                                        <option value="調撥管制藥">僅調撥管制藥</option>
                                        <option value="退藥">僅退藥</option>
                                        <option value="調劑">僅調劑</option>
                                    </select>
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">藥品關鍵字</label>
                                    <input type="text" class="form-control form-control-sm" id="ctrlQueryKeyword" placeholder="代碼或藥名...">
                                </div>
                                <div class="col-md-2">
                                    <label class="small fw-bold">覆核狀態</label>
                                    <select class="form-select form-select-sm" id="ctrlQueryReviewStatus">
                                        <option value="全部">全部狀態</option>
                                        <option value="待處理">待處理（未覆核）</option>
                                        <option value="已覆核">已覆核</option>
                                        <option value="異常">異常</option>
                                    </select>
                                </div>
                            </div>
                            <div class="row g-2 mt-2 align-items-center">
                                <div class="col-auto ms-auto d-flex gap-2">
                                    <button type="button" class="btn btn-danger btn-sm fw-bold" id="ctrlQuerySearchBtn">🔍 查詢</button>
                                    <button type="button" class="btn btn-success btn-sm fw-bold" id="ctrlQueryDownloadCsvBtn">🖨️ 列印 CSV 檔</button>
                                </div>
                            </div>
                        </div>

                        <div id="ctrlQueryContainer"></div>
                    </div>
                </div>

                <!-- 管制藥報表列印 -->
                <div id="content-ctrl-print-report" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white border-danger border-2">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <div>
                                <h5 class="text-danger fw-bold mb-0">🖨️ 管制藥報表列印</h5>
                                <small class="text-muted" id="ctrlPrintStationLabel">單位：-</small>
                            </div>
                            <div class="d-flex align-items-center gap-2">
                                <span class="badge bg-info text-dark" id="ctrlPrintDaysBadge">1 天</span>
                                <button type="button" class="btn btn-sm btn-danger fw-bold" id="ctrlPrintOpenPdfBtn">🖨️ 產生列印報表（PDF）</button>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-end">
                                <div class="col-md-3">
                                    <label for="ctrlPrintStartDate" class="small fw-bold">起始日期</label>
                                    <input type="date" class="form-control form-control-sm" id="ctrlPrintStartDate">
                                </div>
                                <div class="col-md-3">
                                    <label for="ctrlPrintEndDate" class="small fw-bold">結束日期（最多 7 天／一週）</label>
                                    <input type="date" class="form-control form-control-sm" id="ctrlPrintEndDate">
                                </div>
                                <div class="col-md-6 d-flex flex-wrap gap-2">
                                    <button type="button" class="btn btn-outline-secondary btn-sm fw-bold" id="ctrlPrintTodayBtn">今日</button>
                                    <button type="button" class="btn btn-outline-primary btn-sm fw-bold" id="ctrlPrintWeekBtn">近一週（7天）</button>
                                    <button type="button" class="btn btn-outline-danger btn-sm fw-bold" id="ctrlPrintPreviewBtn">🔄 預覽報表內容</button>
                                </div>
                            </div>
                            <div class="small text-muted mt-2">
                                💡 提示：版面針對單日至一週（最多 7 天）橫向排版設計；若超過 7 天將跳出提醒，建議縮短天數或分批列印。
                            </div>
                        </div>

                        <div id="ctrlPrintPreviewContainer" class="border rounded p-3 bg-light text-muted small">
                            載入報表預覽中...
                        </div>
                    </div>
                </div>

                <!-- 藥品主檔維護 -->
                <div id="content-drug-master-add" class="hidden">
                    <div class="row g-3">
                        <div class="col-lg-6">
                            <div class="card academic-card p-3 p-md-4 bg-white h-100">
                                <h5 class="fw-bold border-bottom pb-2 mb-3">➕ 藥品主檔臨時新增</h5>
                                <p class="small text-muted">
                                    輸入批價代碼與藥品名稱後，系統將自動生成藥品代碼（前面+P，<code>*</code> 轉 <code>8</code>，<code>+</code> 轉 <code>9</code>），預設狀態為 <code>0</code>。若批價代碼已存在將警示不建檔。
                                </p>
                                <div class="mb-3">
                                    <label class="form-label fw-bold">批價代碼 (price_code)</label>
                                    <input type="text" class="form-control" id="newPriceCode" placeholder="例如：IRE*D1" autocomplete="off">
                                </div>
                                <div class="mb-3">
                                    <label class="form-label fw-bold">藥品名稱 (drug_name)</label>
                                    <input type="text" class="form-control" id="newDrugName" placeholder="輸入完整藥品名稱" autocomplete="off">
                                </div>
                                <button class="btn btn-primary fw-bold" id="addDrugMasterBtn">💾 新增至藥品主檔</button>
                            </div>
                        </div>

                        <div class="col-lg-6">
                            <div class="card academic-card p-3 p-md-4 bg-white h-100">
                                <h5 class="fw-bold border-bottom pb-2 mb-3">✏️ 編輯現有藥品主檔名稱</h5>
                                <p class="small text-muted">
                                    使用模糊篩選呼叫現有主檔品項；因換廠更名時，僅可修改<strong>藥品名稱</strong>，<strong>批價代碼與藥品代碼不可更改</strong>。已存檔之歷史調劑/調撥紀錄會保留當時名稱。
                                </p>

                                <div class="position-relative mb-3">
                                    <label class="form-label fw-bold small">🔍 模糊篩選藥品（批價代碼 / 藥品代碼 / 藥品名稱）</label>
                                    <input type="text" class="form-control" id="editDrugMasterSearch" placeholder="輸入關鍵字篩選..." autocomplete="off">
                                    <div id="edit-drug-master-autocomplete" class="autocomplete-items shadow w-100"></div>
                                </div>

                                <div id="editDrugMasterForm" class="p-3 bg-light border rounded hidden">
                                    <div class="row g-2 mb-2">
                                        <div class="col-sm-6">
                                            <label class="form-label small fw-bold text-secondary mb-1">批價代碼 (不可更改)</label>
                                            <input type="text" class="form-control form-control-sm bg-secondary bg-opacity-10 fw-bold" id="editDrugPriceCode" readonly>
                                        </div>
                                        <div class="col-sm-6">
                                            <label class="form-label small fw-bold text-secondary mb-1">藥品代碼 (不可更改)</label>
                                            <input type="text" class="form-control form-control-sm bg-secondary bg-opacity-10 fw-bold" id="editDrugInvCode" readonly>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label class="form-label small fw-bold text-primary mb-1">藥品名稱 (可修改)</label>
                                        <input type="text" class="form-control" id="editDrugNameInput" placeholder="輸入新的藥品名稱" autocomplete="off">
                                    </div>
                                    <div class="d-flex justify-content-end gap-2">
                                        <button type="button" class="btn btn-sm btn-outline-secondary" id="cancelEditDrugMasterBtn">取消</button>
                                        <button type="button" class="btn btn-sm btn-success fw-bold" id="saveEditDrugMasterBtn">💾 儲存名稱修改</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 查儲位／盤點表 -->
                <div id="content-storage-lookup" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <div>
                                <h5 class="text-primary fw-bold mb-0">📍 查儲位／盤點表</h5>
                                <div class="small text-muted">
                                    點選右側數字可查看各單位所屬盤點表名稱；也可手動執行無儲位累計檢查
                                    <span id="storageLastCheckLabel" class="badge bg-light text-dark border ms-2">尚未執行手動檢查</span>
                                </div>
                            </div>
                            <div class="d-flex flex-wrap gap-2">
                                <button type="button" id="btnManualNoStorageCheck" class="btn btn-sm btn-warning text-dark fw-bold" onclick="runManualNoStorageCheck()">
                                    手動檢查無儲位累計
                                </button>
                                <button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="initStorageLookupView()">
                                    🔄 重新載入
                                </button>
                            </div>
                        </div>

                        <div class="p-3 bg-light border rounded mb-3">
                            <div class="row g-2 align-items-center">
                                <div class="col-md-5 position-relative">
                                    <div class="input-group input-group-sm">
                                        <input type="text" id="storageLookupSearch" class="form-control border-secondary fw-bold" placeholder="搜尋藥名、加P碼或批價碼..." oninput="onStorageLookupSearchInput()" onfocus="onStorageLookupSearchInput()" autocomplete="off">
                                        <button type="button" class="btn btn-outline-secondary" onclick="clearStorageLookupSearch()">清除</button>
                                    </div>
                                    <div id="storageLookupDropdown" class="search-dropdown shadow" style="display:none; max-height:280px; overflow-y:auto; z-index:1080;"></div>
                                </div>
                                <div class="col-md-3">
                                    <select id="storageLookupFilter" class="form-select form-select-sm border-secondary fw-bold" onchange="renderCatalogTable()">
                                        <option value="ALL">全部藥品</option>
                                        <option value="HAS_TABLE">僅顯示：已有盤點表</option>
                                        <option value="NO_TABLE">僅顯示：尚無盤點表</option>
                                    </select>
                                </div>
                                <div class="col-md-4 text-md-end small text-muted">
                                    顯示筆數：<strong id="storageLookupCount">0</strong> / <span id="storageLookupTotal">0</span> 筆
                                </div>
                            </div>
                        </div>

                        <div class="table-responsive bg-white border rounded shadow-sm">
                            <table class="table table-hover table-sm table-bordered align-middle mb-0">
                                <thead class="table-primary">
                                    <tr>
                                        <th class="text-center text-nowrap" style="width:18%;">加P藥品代碼</th>
                                        <th class="text-center text-nowrap" style="width:18%;">批價代碼</th>
                                        <th>藥品學名</th>
                                        <th class="text-center text-nowrap" style="width:18%;">盤點表總數（點擊查看）</th>
                                    </tr>
                                </thead>
                                <tbody id="storageLookupTbody"></tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <!-- 管制藥清單建置 -->
                <div id="content-ctrl-list-setup" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="text-danger fw-bold mb-0">🚨 管制藥清單建置</h5>
                            <div class="d-flex align-items-center gap-2">
                                <small class="text-muted">可拖曳 ☰ 或輸入數字排序（自動往後 +1），排完請按儲存排序</small>
                                <button type="button" class="btn btn-sm btn-success fw-bold" id="saveCtrlDrugOrderBtn">
                                    💾 儲存排序
                                </button>
                            </div>
                        </div>

                        <div class="position-relative mb-3">
                            <input type="text" class="form-control" id="ctrlSetupSearch" placeholder="從藥品主檔搜尋批價代碼、藥品代碼或藥名加入管制藥清單..." autocomplete="off">
                            <div id="ctrl-setup-autocomplete" class="autocomplete-items shadow w-100"></div>
                        </div>

                        <div class="table-responsive">
                            <table class="table table-bordered table-hover table-sm text-center align-middle">
                                <thead class="table-danger">
                                    <tr>
                                        <th style="width: 9%;">藥品代碼</th>
                                        <th style="width: 9%;">批價代碼</th>
                                        <th>目前顯示藥品名稱</th>
                                        <th style="width: 11%;">排序（拖拉／數字）</th>
                                        <th style="width: 9%;">藥檔狀態</th>
                                        <th style="width: 15%;">啟用／關檔時間</th>
                                        <th style="width: 14%;">修改時間／人員</th>
                                        <th style="width: 12%;">已建條碼</th>
                                        <th style="width: 15%;">版本與條碼彈窗</th>
                                    </tr>
                                </thead>
                                <tbody id="ctrlSetupTableBody"></tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <!-- 調撥單位維護 -->
                <div id="content-unit-setup" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="fw-bold mb-0">🏥 調撥單位與類別維護</h5>
                            <div class="d-flex align-items-center gap-2">
                                <label class="small fw-bold text-secondary mb-0">類別篩選：</label>
                                <select class="form-select form-select-sm border-theme fw-bold" id="unitFilterCategory" style="width: 160px;">
                                    <option value="全部">全部類別</option>
                                </select>
                            </div>
                        </div>

                        <div class="mb-4 p-3 bg-light border border-primary border-opacity-50 rounded">
                            <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-1">
                                <h6 class="fw-bold text-primary mb-0">🏷️ 單位類別管理（新增類別／修改名稱／啟用停用，僅留檔不刪除）</h6>
                                <small class="text-muted">修改類別名稱時，所屬單位分類會同步更新</small>
                            </div>
                            <div class="row g-2 mb-3 align-items-end">
                                <div class="col-md-6">
                                    <label class="form-label small fw-bold mb-1">新類別名稱</label>
                                    <input type="text" class="form-control form-control-sm" id="newCategoryName" placeholder="輸入新類別名稱 (如：醫技單位、行政單位)">
                                </div>
                                <div class="col-md-3">
                                    <button class="btn btn-primary btn-sm w-100 fw-bold" id="addCategoryBtn">➕ 新增類別</button>
                                </div>
                            </div>
                            <div class="table-responsive">
                                <table class="table table-bordered table-sm bg-white text-center align-middle mb-0">
                                    <thead class="table-light">
                                        <tr>
                                            <th style="width: 10%;">排序</th>
                                            <th>類別名稱（依類別配色）</th>
                                            <th style="width: 14%;">狀態</th>
                                            <th style="width: 24%;">操作</th>
                                        </tr>
                                    </thead>
                                    <tbody id="categoryManageTableBody"></tbody>
                                </table>
                            </div>
                        </div>

                        <div class="row g-2 mb-4 p-3 bg-light border rounded align-items-end">
                            <div class="col-md-3">
                                <label class="form-label small fw-bold mb-1">所屬類別</label>
                                <select class="form-select form-select-sm" id="newUnitCategory"></select>
                            </div>
                            <div class="col-md-6">
                                <label class="form-label small fw-bold mb-1">單位名稱</label>
                                <input type="text" class="form-control form-control-sm" id="newUnitName" placeholder="輸入單位名稱 (如：7A病房、手術室)">
                            </div>
                            <div class="col-md-3">
                                <button class="btn btn-success btn-sm w-100 fw-bold" id="addUnitBtn">➕ 新增單位</button>
                            </div>
                        </div>

                        <div class="mb-4">
                            <div class="d-flex justify-content-between align-items-center mb-2">
                                <h6 class="fw-bold text-secondary mb-0">🚫 停用單位清單（僅留檔，不參與調撥選單）</h6>
                                <span class="badge bg-secondary" id="inactiveUnitCount">0 筆</span>
                            </div>
                            <div id="unitInactiveGroupsContainer"></div>
                        </div>

                        <div>
                            <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 gap-2">
                                <div>
                                    <h6 class="fw-bold text-success mb-0">✅ 啟用單位清單（依類別分組，拖拉列即可調整順序，排完請按存檔）</h6>
                                    <small class="text-muted">提示：可在同類別或各分組表格中拖曳 ☰ 把手調整順序，完成後按「儲存排序」。</small>
                                </div>
                                <div class="d-flex align-items-center gap-2">
                                    <span class="badge bg-success" id="activeUnitCount">0 筆</span>
                                    <button class="btn btn-success btn-sm fw-bold shadow-sm" id="saveUnitOrderBtn">💾 儲存排序</button>
                                </div>
                            </div>
                            <div id="unitActiveGroupsContainer"></div>
                        </div>
                    </div>
                </div>

                <!-- 工作項目維護 -->
                <div id="content-work-item-setup" class="hidden">
                    <div class="card academic-card p-3 p-md-4 bg-white" id="ctrlWorkItemsSetupCard">
                        <div class="d-flex flex-wrap justify-content-between align-items-center border-bottom pb-2 mb-3 gap-2">
                            <h5 class="text-danger fw-bold mb-0">🛠️ 1-3級管藥工作項目維護（調劑／退藥下拉選項）</h5>
                            <span class="badge bg-secondary" id="ctrlWorkItemCountBadge">0 項</span>
                        </div>

                        <div class="row g-2 mb-3 p-3 bg-light border rounded align-items-end">
                            <div class="col-md-3">
                                <label for="workItemStationSelect" class="form-label small fw-bold mb-1">作業單位</label>
                                <select class="form-select form-select-sm" id="workItemStationSelect">
                                    <option value="全部">全部單位</option>
                                    <option value="門診藥局">門診藥局</option>
                                    <option value="住院藥局">住院藥局</option>
                                    <option value="急診藥局">急診藥局</option>
                                    <option value="調配藥局">調配藥局</option>
                                </select>
                            </div>
                            <div class="col-md-2">
                                <label for="workItemTabSelect" class="form-label small fw-bold mb-1">分頁類別</label>
                                <select class="form-select form-select-sm" id="workItemTabSelect">
                                    <option value="全部">全部</option>
                                    <option value="調劑">調劑</option>
                                    <option value="退藥">退藥</option>
                                </select>
                            </div>
                            <div class="col-md-4">
                                <label for="newCtrlWorkItemInput" class="form-label small fw-bold mb-1">工作項目名稱</label>
                                <input type="text" class="form-control form-control-sm" id="newCtrlWorkItemInput" placeholder="例如：線上調劑、化療調劑、病房退藥" autocomplete="off">
                            </div>
                            <div class="col-md-3">
                                <button type="button" class="btn btn-danger btn-sm w-100 fw-bold" id="addCtrlWorkItemBtn">➕ 新增工作項目</button>
                            </div>
                        </div>

                        <div class="table-responsive">
                            <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                                <thead class="table-danger">
                                    <tr>
                                        <th style="width: 10%;">排序</th>
                                        <th style="width: 18%;">單位</th>
                                        <th style="width: 14%;">分頁類別</th>
                                        <th>工作項目名稱</th>
                                        <th style="width: 14%;">狀態</th>
                                        <th style="width: 24%;">操作</th>
                                    </tr>
                                </thead>
                                <tbody id="ctrlWorkItemsTableBody"></tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</div>

<!-- 盤點表名稱明細 Modal -->
<div class="modal fade" id="storageTablesModal" tabindex="-1" aria-hidden="true">
    <div class="modal-dialog modal-lg modal-dialog-scrollable">
        <div class="modal-content border-0 shadow-lg">
            <div class="modal-header bg-primary text-white">
                <div>
                    <h6 class="modal-title fw-bold mb-0" id="storageTablesModalTitle">藥品所屬盤點表明細</h6>
                    <div class="small opacity-75" id="storageTablesModalSubtitle"></div>
                </div>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
            </div>
            <div class="modal-body p-3" id="storageTablesModalBody"></div>
            <div class="modal-footer bg-light">
                <button type="button" class="btn btn-secondary fw-bold" data-bs-dismiss="modal">關閉</button>
            </div>
        </div>
    </div>
</div>

<script src="https://cdn.jsdelivr.net/npm/sweetalert2@11"></script>
<script src="js/api.js"></script>
<script src="js/app.js"></script>
<script src="js/storage_lookup.js"></script>
<script src="js/transfer.js"></script>
<script src="js/transfer_history.js"></script>
<script src="js/ctrl_drug.js"></script>
<script src="js/ctrl_return.js"></script>
<script src="js/ctrl_store_transfer.js"></script>
<script src="js/void_tx_modal.js"></script>
<script src="js/ctrl_work_items.js"></script>
<script src="js/ctrl_history.js"></script>
<script src="js/ctrl_query_only.js"></script>
<script src="js/handover_review_guard.js"></script>
<script src="js/ctrl_handover.js"></script>
<script src="js/ctrl_key_handover.js"></script>
<script src="js/unit_setup.js"></script>
<script src="js/drug_master_setup.js"></script>
<script src="js/ctrl_list_setup.js"></script>
<script src="js/sap_summary.js"></script>
<script src="js/export_summary.js"></script>
<script src="js/modules_extra.js"></script>
<script src="js/print_reports.js"></script>
<script src="js/ctrl_realtime_balance.js"></script>

</body>
</html>
```[cite: 27]

這 4 個檔案全部更新完畢後，搭配前面那份串接 `INV_DB`、`DRUG_DB`、`APP_DB` 的 Worker，就能完整運作了。測試時若有任何細節需要微調，隨時告訴我！
