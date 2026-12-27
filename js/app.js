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

window.getUnitThemeClass = function (unitName) {
    const u = String(unitName || '').trim();
    if (!u) return '';
    if (u.includes('門診')) return 'unit-badge-opd';
    if (u.includes('急診')) return 'unit-badge-er';
    if (u.includes('住院')) return 'unit-badge-ipd';
    if (u.includes('調配')) return 'unit-badge-prep';
    if (u.includes('藥品管理組') || u.includes('藥庫')) return 'unit-badge-store';
    return '';
};

window.renderUnitBadgeHtml = function (unitName) {
    const u = String(unitName || '').trim();
    if (!u || u === '-') return '-';
    const themeCls = window.getUnitThemeClass(u);
    return `<span class="unit-badge ${themeCls}" data-unit="${API.escapeHtml(u)}">${API.escapeHtml(u)}</span>`;
};

function applyStationAccentToBadges(station) {
    const cls = window.getUnitThemeClass(station);
    ['userStationBadge', 'transferStationBadge', 'ctrlStationDisplay', 'ctrlRetStationDisplay'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.classList.remove('unit-badge-opd', 'unit-badge-er', 'unit-badge-ipd', 'unit-badge-prep', 'unit-badge-store');
        if (cls) el.classList.add(cls);
    });
}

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
            if (!document.getElementById('content-transfer')?.classList.contains('hidden')) {
                window.focusTransferInitialInput?.();
            }
        });
    }

    const empIdInput = document.getElementById('empIdInput');
    const loginForm = document.getElementById('loginForm');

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
            document.getElementById('pwdInput')?.focus();
        });
    }

    if (loginForm) {
        loginForm.addEventListener('submit', (e) => {
            e.preventDefault();
            handleLogin();
        });
    } else {
        const pwdInput = document.getElementById('pwdInput');
        if (pwdInput) {
            pwdInput.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                handleLogin();
            });
        }
        document.getElementById('loginBtn')?.addEventListener('click', handleLogin);
    }

    document.getElementById('logoutBtn')?.addEventListener('click', () => {
        document.getElementById('headerRealtimeBalanceBtn')?.classList.add('hidden');
        location.reload();
    });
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
    applyStationAccentToBadges(st);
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

        const isAdmin = user.is_admin === '是';
        const isDrugMgmtDept = String(user.department || '').includes('藥品管理組');
        if (station === '藥品管理組' && !isDrugMgmtDept && !isAdmin) {
            alert("❌ 權限不足：僅限「藥品管理組」人員或系統管理員可選擇「藥品管理組」登入");
            resetLoginInputsAndFocus();
            return;
        }

        localStorage.setItem('workStation', station);

        const isDrugMgmtStation = station === '藥品管理組';
        const isDrugMgmt = isDrugMgmtStation || isDrugMgmtDept;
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
        applyStationAccentToBadges(station);

        const hideForStoreOnly = isDrugMgmtStation && !isAdmin;
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-handover-history"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-handover"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-history"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-drug"]')?.classList.toggle('hidden', hideForStoreOnly);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-return"]')?.classList.toggle('hidden', hideForStoreOnly);

        document.getElementById('navKeyHandoverTab')?.classList.toggle('hidden', station !== '急診藥局');
        document.getElementById('navCtrlAmpPreSapTab')?.classList.toggle('hidden', station !== '住院藥局' && !isAdmin);
        document.querySelector('#mainTabs .nav-link[data-tab="sap-summary"]')?.classList.toggle('hidden', !canManageSap);
        document.querySelector('#mainTabs .nav-link[data-tab="ctrl-store-transfer"]')?.classList.toggle('hidden', !canManageSap);
        document.getElementById('navCtrlListSetupTab')?.classList.toggle('hidden', !isAdmin);
        document.getElementById('navUnitSetupTab')?.classList.toggle('hidden', !isAdmin);
        document.getElementById('navWorkItemSetupTab')?.classList.toggle('hidden', !isAdmin);

        document.getElementById('headerUserInfo').classList.remove('hidden');
        document.getElementById('headerRealtimeBalanceBtn')?.classList.remove('hidden');
        document.getElementById('loginSection').classList.add('hidden');
        document.getElementById('sidebarToggleBtn')?.classList.remove('hidden');

        window.initOperatorAndDept?.();
        window.initTransferModule?.();
        await window.initCtrlHandoverSection?.();
        window.syncHandoverShiftOptionsForStation?.();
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
        window.onUserAuthenticatedForMode?.();
    } catch (err) {
        window.resetMobileLoginModePending?.();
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
    if (targetTab === 'ctrl-amp-pre-sap' && station !== '住院藥局' && !isAdmin) {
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

    if (targetTab === 'transfer') {
        window.focusTransferInitialInput?.();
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
        window.syncHandoverShiftOptionsForStation?.();
        await window.fetchHandoverHistoryFromDB?.();
    }

    if (targetTab === 'ctrl-handover') {
        window.syncHandoverShiftOptionsForStation?.();
        await window.fetchHandoverHistoryFromDB?.();
        await window.refreshHandoverReviewBanner?.();
    }

    if (targetTab === 'ctrl-key-handover') {
        await window.initCtrlKeyHandoverSection?.();
    }

    if (targetTab === 'ctrl-amp-pre-sap') {
        await window.initCtrlAmpPreSapView?.();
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

    if (targetTab === 'loss-list') {
        await window.initLossListView?.();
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

    if (targetTab === 'transfer-stats') {
        await window.initTransferStatsView?.();
    }
};
