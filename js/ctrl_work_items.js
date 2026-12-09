// js/ctrl_work_items.js
(function () {
    const STORAGE_PREFIX = 'femh_ctrl_selected_work_item_v1';

    function isPublicKioskMode() {
        const sw = document.getElementById('workModeSwitch');
        if (sw) return !sw.checked;
        return window.workMode !== 'personal';
    }

    function getStation() {
        return (
            document.getElementById('workItemStationSelect')?.value ||
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            '門診藥局'
        ).trim();
    }

    function getSelectionKey(station, tabType) {
        return `${STORAGE_PREFIX}:${station}:${tabType}`;
    }

    function getSavedWorkItem(station, tabType) {
        try {
            return (localStorage.getItem(getSelectionKey(station, tabType)) || '').trim();
        } catch (_) {
            return '';
        }
    }

    function saveSelectedWorkItem(station, tabType, itemName) {
        try {
            if (itemName) {
                localStorage.setItem(getSelectionKey(station, tabType), itemName);
            }
        } catch (_) {}
    }

    function getFallbackItems(tabType) {
        return tabType === '退藥' ? ['線上退藥'] : ['線上調劑'];
    }

    async function loadWorkItemsForTab(station, tabType) {
        const fallback = getFallbackItems(tabType);
        try {
            if (typeof API !== 'undefined' && typeof API.get === 'function') {
                const rows = await API.get('getCtrlWorkItems', { station, tabType });
                if (Array.isArray(rows) && rows.length) {
                    const activeNames = rows
                        .filter(r => r && (r.is_active === undefined || Number(r.is_active) === 1))
                        .map(r => String(r.item_name || '').trim())
                        .filter(Boolean);
                    if (activeNames.length) return activeNames;
                }
            }
        } catch (_) {}
        return fallback;
    }

    async function populateWorkItemSelect(selectId, tabType) {
        const sel = document.getElementById(selectId);
        if (!sel) return;
        const station = getStation();
        const items = await loadWorkItemsForTab(station, tabType);
        const saved = getSavedWorkItem(station, tabType);

        sel.innerHTML = items
            .map(name => `<option value="${API.escapeHtml(name)}">${API.escapeHtml(name)}</option>`)
            .join('');

        if (saved && items.includes(saved)) {
            sel.value = saved;
        } else {
            sel.value = items[0] || '';
            if (sel.value) saveSelectedWorkItem(station, tabType, sel.value);
        }

        if (sel.dataset.workItemBound !== '1') {
            sel.dataset.workItemBound = '1';
            sel.addEventListener('change', () => {
                saveSelectedWorkItem(getStation(), tabType, sel.value);
            });
        }
    }

    function focusTargetInput(el) {
        if (!el) return;
        setTimeout(() => {
            el.focus();
            if (typeof el.select === 'function' && el.type === 'text') {
                el.select();
            }
        }, 60);
    }

    function applyCursorFlowForSection(mode) {
        // mode: 'dispense' | 'return'
        const isDispense = mode === 'dispense';
        const opInputId = isDispense ? 'ctrlOperatorSearchInput' : 'ctrlRetOperatorSearchInput';
        const barcodeInputId = isDispense ? 'ctrlBarcodeInput' : 'ctrlRetBarcodeInput';
        const manualRadioId = isDispense ? 'ctrlModeManual' : 'ctrlRetModeManual';
        const drugSearchId = isDispense ? 'ctrlDrugSearchInput' : 'ctrlRetDrugSearchInput';
        const qtyInputId = isDispense ? 'ctrlManualQtyInput' : (document.getElementById('ctrlRetBarcodeConfirmSection')?.classList.contains('hidden') ? 'ctrlRetManualQtyInput' : 'ctrlRetBarcodeQty');

        const isManual = Boolean(document.getElementById(manualRadioId)?.checked);
        const opInput = document.getElementById(opInputId);
        const barcodeInput = document.getElementById(barcodeInputId);
        const drugSearch = document.getElementById(drugSearchId);
        const qtyInput = document.getElementById(qtyInputId);

        if (isPublicKioskMode()) {
            const hasOp = Boolean((opInput?.value || '').trim());
            if (!hasOp && opInput) {
                focusTargetInput(opInput);
                return;
            }
        }

        if (isManual) {
            const qtySection = document.getElementById(isDispense ? 'ctrlManualQtySection' : 'ctrlRetManualQtySection');
            if (qtySection && !qtySection.classList.contains('hidden') && qtyInput) {
                focusTargetInput(qtyInput);
            } else {
                focusTargetInput(drugSearch);
            }
        } else {
            focusTargetInput(barcodeInput);
        }
    }

    function bindCursorFlowListeners() {
        const configs = [
            {
                mode: 'dispense',
                opInputId: 'ctrlOperatorSearchInput',
                barcodeRadioId: 'ctrlModeBarcode',
                manualRadioId: 'ctrlModeManual',
                barcodeInputId: 'ctrlBarcodeInput',
                drugSearchId: 'ctrlDrugSearchInput',
                qtySectionId: 'ctrlManualQtySection',
                qtyInputId: 'ctrlManualQtyInput'
            },
            {
                mode: 'return',
                opInputId: 'ctrlRetOperatorSearchInput',
                barcodeRadioId: 'ctrlRetModeBarcode',
                manualRadioId: 'ctrlRetModeManual',
                barcodeInputId: 'ctrlRetBarcodeInput',
                drugSearchId: 'ctrlRetDrugSearchInput',
                qtySectionId: 'ctrlRetManualQtySection',
                qtyInputId: 'ctrlRetManualQtyInput'
            }
        ];

        configs.forEach(cfg => {
            const opEl = document.getElementById(cfg.opInputId);
            const barRadio = document.getElementById(cfg.barcodeRadioId);
            const manRadio = document.getElementById(cfg.manualRadioId);
            const drugEl = document.getElementById(cfg.drugSearchId);
            const qtyEl = document.getElementById(cfg.qtyInputId);

            if (opEl && opEl.dataset.cursorBound !== '1') {
                opEl.dataset.cursorBound = '1';
                // 選定藥師後（點擊下拉或按 Enter 選取後），若為公用機台模式則跳至刷條碼／搜尋框
                opEl.addEventListener('change', () => {
                    if ((opEl.value || '').trim()) {
                        const isMan = Boolean(manRadio?.checked);
                        focusTargetInput(isMan ? drugEl : document.getElementById(cfg.barcodeInputId));
                    }
                });
            }

            if (barRadio && barRadio.dataset.cursorBound !== '1') {
                barRadio.dataset.cursorBound = '1';
                barRadio.addEventListener('change', () => {
                    if (barRadio.checked) {
                        focusTargetInput(document.getElementById(cfg.barcodeInputId));
                    }
                });
            }

            if (manRadio && manRadio.dataset.cursorBound !== '1') {
                manRadio.dataset.cursorBound = '1';
                manRadio.addEventListener('change', () => {
                    if (manRadio.checked) {
                        focusTargetInput(drugEl);
                    }
                });
            }

            if (drugEl && drugEl.dataset.cursorBound !== '1') {
                drugEl.dataset.cursorBound = '1';
                drugEl.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        setTimeout(() => {
                            const qtySec = document.getElementById(cfg.qtySectionId);
                            if (qtySec && !qtySec.classList.contains('hidden')) {
                                focusTargetInput(document.getElementById(cfg.qtyInputId));
                            }
                        }, 120);
                    }
                });
            }

            if (qtyEl && qtyEl.dataset.cursorBound !== '1') {
                qtyEl.dataset.cursorBound = '1';
                qtyEl.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        setTimeout(() => {
                            applyCursorFlowForSection(cfg.mode);
                        }, 180);
                    }
                });
            }
        });

        const modeSwitch = document.getElementById('workModeSwitch');
        if (modeSwitch && modeSwitch.dataset.cursorBound !== '1') {
            modeSwitch.dataset.cursorBound = '1';
            modeSwitch.addEventListener('change', () => {
                if (!document.getElementById('content-ctrl-drug')?.classList.contains('hidden')) {
                    applyCursorFlowForSection('dispense');
                } else if (!document.getElementById('content-ctrl-return')?.classList.contains('hidden')) {
                    applyCursorFlowForSection('return');
                }
            });
        }
    }

    async function renderWorkItemsMaintenanceTable() {
        const tbody = document.getElementById('ctrlWorkItemsTableBody');
        const badge = document.getElementById('ctrlWorkItemCountBadge');
        if (!tbody) return;

        const station = document.getElementById('workItemStationSelect')?.value || getStation();
        const tabType = document.getElementById('workItemTabSelect')?.value || '調劑';
        const items = await loadWorkItemsForTab(station, tabType);

        if (badge) badge.innerText = `${items.length} 項`;
        if (!items.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-muted py-3">尚無工作項目</td></tr>';
            return;
        }

        tbody.innerHTML = items
            .map((name, idx) => `
                <tr>
                    <td class="fw-bold">${idx + 1}</td>
                    <td>${API.escapeHtml(station)}</td>
                    <td><span class="badge ${tabType === '調劑' ? 'bg-danger' : 'bg-warning text-dark'}">${API.escapeHtml(tabType)}</span></td>
                    <td class="text-start fw-bold">${API.escapeHtml(name)}</td>
                    <td><span class="badge bg-success">啟用中</span></td>
                    <td><span class="text-muted small">預設／資料庫選項</span></td>
                </tr>
            `)
            .join('');
    }

    function bindMaintenanceEvents() {
        const stSel = document.getElementById('workItemStationSelect');
        const tabSel = document.getElementById('workItemTabSelect');
        const addBtn = document.getElementById('addCtrlWorkItemBtn');
        const nameInput = document.getElementById('newCtrlWorkItemInput');

        if (stSel && window.currentUser?.station && stSel.dataset.initStation !== '1') {
            stSel.dataset.initStation = '1';
            const matched = Array.from(stSel.options).some(o => o.value === window.currentUser.station);
            if (matched) stSel.value = window.currentUser.station;
        }

        if (stSel && stSel.dataset.bound !== '1') {
            stSel.dataset.bound = '1';
            stSel.addEventListener('change', renderWorkItemsMaintenanceTable);
        }
        if (tabSel && tabSel.dataset.bound !== '1') {
            tabSel.dataset.bound = '1';
            tabSel.addEventListener('change', renderWorkItemsMaintenanceTable);
        }
        if (addBtn && addBtn.dataset.bound !== '1') {
            addBtn.dataset.bound = '1';
            addBtn.addEventListener('click', async () => {
                const station = (stSel?.value || getStation()).trim();
                const tabType = (tabSel?.value || '調劑').trim();
                const itemName = (nameInput?.value || '').trim();
                if (!itemName) {
                    await Swal.fire('請輸入名稱', '請先輸入工作項目名稱', 'warning');
                    nameInput?.focus();
                    return;
                }
                try {
                    if (typeof API !== 'undefined' && typeof API.post === 'function') {
                        await API.post('saveCtrlWorkItem', {
                            station,
                            tab_type: tabType,
                            item_name: itemName,
                            operator_name: window.currentUser?.name || ''
                        });
                    }
                    if (nameInput) nameInput.value = '';
                    await renderWorkItemsMaintenanceTable();
                    await populateWorkItemSelect('ctrlActionType', '調劑');
                    await populateWorkItemSelect('ctrlRetActionType', '退藥');
                    await Swal.fire({
                        icon: 'success',
                        title: '已新增工作項目',
                        timer: 1200,
                        showConfirmButton: false
                    });
                } catch (err) {
                    await Swal.fire('新增失敗', err.message || '寫入工作項目失敗', 'error');
                }
            });
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindCursorFlowListeners();
        bindMaintenanceEvents();
        populateWorkItemSelect('ctrlActionType', '調劑');
        populateWorkItemSelect('ctrlRetActionType', '退藥');
        renderWorkItemsMaintenanceTable();

        document.querySelectorAll('#mainTabs .nav-link').forEach(link => {
            link.addEventListener('click', () => {
                const tab = link.getAttribute('data-tab');
                if (tab === 'ctrl-drug') {
                    populateWorkItemSelect('ctrlActionType', '調劑').then(() => applyCursorFlowForSection('dispense'));
                } else if (tab === 'ctrl-return') {
                    populateWorkItemSelect('ctrlRetActionType', '退藥').then(() => applyCursorFlowForSection('return'));
                } else if (tab === 'ctrl-list-setup') {
                    bindMaintenanceEvents();
                    renderWorkItemsMaintenanceTable();
                }
            });
        });
    });

    window.refreshCtrlWorkItems = async function () {
        await populateWorkItemSelect('ctrlActionType', '調劑');
        await populateWorkItemSelect('ctrlRetActionType', '退藥');
        await renderWorkItemsMaintenanceTable();
    };
    window.applyCtrlCursorFlow = applyCursorFlowForSection;
})();
