// js/ctrl_work_items.js
(function () {
    let maintenanceItemsCache = [];
    let isWorkItemBusy = false;

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function isPublicKioskMode() {
        const sw = document.getElementById('workModeSwitch');
        if (sw) return Boolean(sw.checked);
        return window.workMode === 'public';
    }

    function getLoginStation() {
        return (
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            '門診藥局'
        ).trim();
    }

    function getMaintStation() {
        return (
            document.getElementById('workItemStationSelect')?.value ||
            getLoginStation()
        ).trim();
    }

    function syncMaintStationDefault() {
        const stSel = document.getElementById('workItemStationSelect');
        if (!stSel || !window.currentUser?.station) return;
        if (stSel.dataset.initStation !== '1') {
            stSel.dataset.initStation = '1';
            const matched = Array.from(stSel.options).some(o => o.value === window.currentUser.station);
            if (matched) stSel.value = window.currentUser.station;
        }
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

    // 依登入單位與分頁類別載入工作項目，預設選取第一個選項
    async function populateWorkItemSelect(selectId, tabType) {
        const sel = document.getElementById(selectId);
        if (!sel) return;
        const station = getLoginStation();
        const items = await loadWorkItemsForTab(station, tabType);

        sel.innerHTML = items
            .map(name => `<option value="${API.escapeHtml(name)}">${API.escapeHtml(name)}</option>`)
            .join('');

        if (items.length > 0) {
            sel.value = items[0];
            sel.selectedIndex = 0;
        }

        // 重設為預設值後，觸發 change 事件讓調劑/退藥頁面同步清除或更新警示文字
        if (selectId === 'ctrlActionType' || selectId === 'ctrlRetActionType') {
            sel.dispatchEvent(new Event('change'));
        }
    }

    function focusTargetInput(el) {
        if (!el || el.disabled) return;
        setTimeout(() => {
            el.focus();
            if (typeof el.select === 'function' && el.type === 'text') {
                el.select();
            }
        }, 90);
    }

    const SECTION_CONFIGS = [
        {
            mode: 'transfer',
            tabName: 'transfer',
            contentId: 'content-transfer',
            opInputId: 'operatorSearchInput',
            opDisplayId: 'operatorNameDisplay',
            barcodeRadioId: 'modeBarcode',
            manualRadioId: 'modeManual',
            barcodeInputId: 'barcodeInput',
            drugSearchId: 'drugSearchInput',
            qtySectionId: 'manualQtySection',
            qtyInputId: 'manualQtyInput'
        },
        {
            mode: 'dispense',
            tabName: 'ctrl-drug',
            contentId: 'content-ctrl-drug',
            opInputId: 'ctrlOperatorSearchInput',
            opDisplayId: 'ctrlOperatorDisplay',
            barcodeRadioId: 'ctrlModeBarcode',
            manualRadioId: 'ctrlModeManual',
            barcodeInputId: 'ctrlBarcodeInput',
            drugSearchId: 'ctrlDrugSearchInput',
            qtySectionId: 'ctrlManualQtySection',
            qtyInputId: 'ctrlManualQtyInput'
        },
        {
            mode: 'return',
            tabName: 'ctrl-return',
            contentId: 'content-ctrl-return',
            opInputId: 'ctrlRetOperatorSearchInput',
            opDisplayId: 'ctrlRetOperatorDisplay',
            barcodeRadioId: 'ctrlRetModeBarcode',
            manualRadioId: 'ctrlRetModeManual',
            barcodeInputId: 'ctrlRetBarcodeInput',
            drugSearchId: 'ctrlRetDrugSearchInput',
            qtySectionId: 'ctrlRetManualQtySection',
            qtyInputId: 'ctrlRetManualQtyInput'
        }
    ];

    function getSectionConfig(modeOrTab) {
        return SECTION_CONFIGS.find(c => c.mode === modeOrTab || c.tabName === modeOrTab) || SECTION_CONFIGS[1];
    }

    function resolveActiveQtyInput(cfg) {
        if (cfg.mode === 'return') {
            const barConfirm = document.getElementById('ctrlRetBarcodeConfirmSection');
            if (barConfirm && !barConfirm.classList.contains('hidden')) {
                return document.getElementById('ctrlRetBarcodeQty');
            }
        }
        return document.getElementById(cfg.qtyInputId);
    }

    function focusAfterOperator(cfg) {
        const isManual = Boolean(document.getElementById(cfg.manualRadioId)?.checked);
        const qtySec = document.getElementById(cfg.qtySectionId);
        const qtyEl = resolveActiveQtyInput(cfg);
        if (isManual && qtySec && !qtySec.classList.contains('hidden') && qtyEl) {
            focusTargetInput(qtyEl);
        } else if (isManual) {
            focusTargetInput(document.getElementById(cfg.drugSearchId));
        } else {
            focusTargetInput(document.getElementById(cfg.barcodeInputId));
        }
    }

    function applyCursorFlowForSection(mode) {
        const cfg = getSectionConfig(mode);
        const isManual = Boolean(document.getElementById(cfg.manualRadioId)?.checked);
        const opInput = document.getElementById(cfg.opInputId);
        const barcodeInput = document.getElementById(cfg.barcodeInputId);
        const drugSearch = document.getElementById(cfg.drugSearchId);
        const qtyInput = resolveActiveQtyInput(cfg);

        if (isPublicKioskMode() && opInput && !opInput.disabled) {
            focusTargetInput(opInput);
            return;
        }

        if (isManual) {
            const qtySection = document.getElementById(cfg.qtySectionId);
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
        SECTION_CONFIGS.forEach(cfg => {
            const barRadio = document.getElementById(cfg.barcodeRadioId);
            const manRadio = document.getElementById(cfg.manualRadioId);
            const drugEl = document.getElementById(cfg.drugSearchId);
            const manualQtyEl = document.getElementById(cfg.qtyInputId);
            const retBarQtyEl = cfg.mode === 'return' ? document.getElementById('ctrlRetBarcodeQty') : null;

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
                            const qtyTarget = resolveActiveQtyInput(cfg);
                            if (qtySec && !qtySec.classList.contains('hidden') && qtyTarget) {
                                focusTargetInput(qtyTarget);
                            }
                        }, 120);
                    }
                });
            }

            [manualQtyEl, retBarQtyEl].filter(Boolean).forEach(qEl => {
                if (qEl.dataset.cursorBound !== '1') {
                    qEl.dataset.cursorBound = '1';
                    qEl.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter') {
                            setTimeout(() => {
                                applyCursorFlowForSection(cfg.mode);
                            }, 220);
                        }
                    });
                }
            });
        });

        const modeSwitch = document.getElementById('workModeSwitch');
        if (modeSwitch && modeSwitch.dataset.cursorBound !== '1') {
            modeSwitch.dataset.cursorBound = '1';
            modeSwitch.addEventListener('change', () => {
                const activeCfg = SECTION_CONFIGS.find(c => {
                    const el = document.getElementById(c.contentId);
                    return el && !el.classList.contains('hidden');
                });
                if (activeCfg) {
                    applyCursorFlowForSection(activeCfg.mode);
                }
            });
        }
    }

    async function loadMaintenanceWorkItems(station, tabType) {
        try {
            if (typeof API !== 'undefined' && typeof API.get === 'function') {
                const rows = await API.get('getCtrlWorkItems', {
                    station,
                    tabType,
                    includeInactive: '1'
                });
                return Array.isArray(rows) ? rows : [];
            }
        } catch (_) {}
        return [];
    }

    function renderMaintenanceRowsHtml(rows) {
        return rows.map((r, idx) => {
            const isActive = Number(r.is_active) === 1;
            const prevId = idx > 0 ? rows[idx - 1].id : 0;
            const nextId = idx < rows.length - 1 ? rows[idx + 1].id : 0;
            const safeIdJs = escapeJsSingleQuote(r.id);
            const safePrevJs = escapeJsSingleQuote(prevId);
            const safeNextJs = escapeJsSingleQuote(nextId);
            const nextActive = isActive ? 0 : 1;
            return `
                <tr class="${isActive ? '' : 'table-light text-muted'}">
                    <td class="fw-bold">
                        <span class="me-1">${API.escapeHtml(String(r.sort_order ?? idx + 1))}</span>
                        <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" ${!prevId ? 'disabled' : ''} onclick="moveCtrlWorkItemOrder('${safeIdJs}', '${safePrevJs}')">↑</button>
                        <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" ${!nextId ? 'disabled' : ''} onclick="moveCtrlWorkItemOrder('${safeIdJs}', '${safeNextJs}')">↓</button>
                    </td>
                    <td>${API.escapeHtml(r.station || '')}</td>
                    <td><span class="badge ${r.tab_type === '調劑' ? 'bg-danger' : 'bg-warning text-dark'}">${API.escapeHtml(r.tab_type || '')}</span></td>
                    <td class="text-start fw-bold">${API.escapeHtml(r.item_name || '')}</td>
                    <td><span class="badge ${isActive ? 'bg-success' : 'bg-secondary'}">${isActive ? '啟用中' : '已停用'}</span></td>
                    <td>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 me-1" onclick="editCtrlWorkItemModal('${safeIdJs}')">編輯</button>
                        <button type="button" class="btn btn-sm ${isActive ? 'btn-outline-danger' : 'btn-outline-success'} py-0 px-2" onclick="toggleCtrlWorkItemStatus('${safeIdJs}', ${nextActive})">${isActive ? '停用' : '啟用'}</button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    async function renderWorkItemsMaintenanceTable() {
        const tbody = document.getElementById('ctrlWorkItemsTableBody');
        const badge = document.getElementById('ctrlWorkItemCountBadge');
        if (!tbody) return;

        syncMaintStationDefault();
        const station = getMaintStation();
        const tabType = document.getElementById('workItemTabSelect')?.value || '全部';
        const items = await loadMaintenanceWorkItems(station, tabType);
        maintenanceItemsCache = items;

        if (badge) badge.innerText = `${items.length} 項`;
        if (!items.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="text-muted py-3">尚無工作項目</td></tr>';
            return;
        }

        if (station === '全部') {
            const grouped = {};
            items.forEach(item => {
                const st = item.station || '未分類';
                if (!grouped[st]) grouped[st] = [];
                grouped[st].push(item);
            });
            tbody.innerHTML = Object.keys(grouped).map(st => `
                <tr class="table-secondary">
                    <td colspan="6" class="text-start fw-bold">📍 ${API.escapeHtml(st)}（${grouped[st].length} 項）</td>
                </tr>
                ${renderMaintenanceRowsHtml(grouped[st])}
            `).join('');
        } else {
            tbody.innerHTML = renderMaintenanceRowsHtml(items);
        }
    }

    window.moveCtrlWorkItemOrder = async function (idA, idB) {
        if (!idA || !idB || isWorkItemBusy) return;
        const itemA = maintenanceItemsCache.find(x => String(x.id) === String(idA));
        const itemB = maintenanceItemsCache.find(x => String(x.id) === String(idB));
        if (!itemA || !itemB) return;

        isWorkItemBusy = true;
        try {
            await API.post('reorderCtrlWorkItems', {
                items: [
                    { id: itemA.id, sort_order: Number(itemB.sort_order) },
                    { id: itemB.id, sort_order: Number(itemA.sort_order) }
                ],
                operator_name: window.currentUser?.name || ''
            });
            await window.refreshCtrlWorkItems();
        } catch (err) {
            await Swal.fire('調整排序失敗', err.message || '無法更新排序', 'error');
        } finally {
            isWorkItemBusy = false;
        }
    };

    window.toggleCtrlWorkItemStatus = async function (id, nextActive) {
        if (!id || isWorkItemBusy) return;
        isWorkItemBusy = true;
        try {
            await API.post('saveCtrlWorkItem', {
                id,
                is_active: nextActive,
                operator_name: window.currentUser?.name || ''
            });
            await window.refreshCtrlWorkItems();
        } catch (err) {
            await Swal.fire('狀態更新失敗', err.message || '無法更新工作項目狀態', 'error');
        } finally {
            isWorkItemBusy = false;
        }
    };

    window.editCtrlWorkItemModal = async function (id) {
        if (isWorkItemBusy) return;
        const item = maintenanceItemsCache.find(x => String(x.id) === String(id));
        if (!item) return;

        const res = await Swal.fire({
            title: '編輯工作項目',
            html: `
                <div class="text-start small">
                    <div class="mb-2"><strong>單位：</strong>${API.escapeHtml(item.station)}｜<strong>類別：</strong>${API.escapeHtml(item.tab_type)}</div>
                    <div class="mb-2">
                        <label class="form-label fw-bold mb-1">項目名稱</label>
                        <input type="text" id="swalEditWorkItemName" class="form-control form-control-sm" value="${API.escapeHtml(item.item_name)}">
                    </div>
                    <div class="mb-2">
                        <label class="form-label fw-bold mb-1">排序</label>
                        <input type="number" id="swalEditWorkItemSort" class="form-control form-control-sm" value="${Number(item.sort_order || 1)}" min="1">
                    </div>
                    <div>
                        <label class="form-label fw-bold mb-1">狀態</label>
                        <select id="swalEditWorkItemActive" class="form-select form-select-sm">
                            <option value="1" ${Number(item.is_active) === 1 ? 'selected' : ''}>啟用中</option>
                            <option value="0" ${Number(item.is_active) !== 1 ? 'selected' : ''}>已停用</option>
                        </select>
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '儲存',
            cancelButtonText: '取消',
            preConfirm: () => {
                const itemName = (document.getElementById('swalEditWorkItemName')?.value || '').trim();
                const sortOrder = parseInt(document.getElementById('swalEditWorkItemSort')?.value, 10);
                const isActive = parseInt(document.getElementById('swalEditWorkItemActive')?.value, 10);
                if (!itemName) {
                    Swal.showValidationMessage('項目名稱不可為空');
                    return false;
                }
                return { itemName, sortOrder: isNaN(sortOrder) ? 1 : sortOrder, isActive };
            }
        });

        if (!res.isConfirmed) return;
        isWorkItemBusy = true;
        try {
            await API.post('saveCtrlWorkItem', {
                id: item.id,
                item_name: res.value.itemName,
                sort_order: res.value.sortOrder,
                is_active: res.value.isActive,
                operator_name: window.currentUser?.name || ''
            });
            await window.refreshCtrlWorkItems();
            await Swal.fire({ icon: 'success', title: '已更新工作項目', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新工作項目', 'error');
        } finally {
            isWorkItemBusy = false;
        }
    };

    function bindMaintenanceEvents() {
        const stSel = document.getElementById('workItemStationSelect');
        const tabSel = document.getElementById('workItemTabSelect');
        const addBtn = document.getElementById('addCtrlWorkItemBtn');
        const nameInput = document.getElementById('newCtrlWorkItemInput');

        syncMaintStationDefault();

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
                if (isWorkItemBusy || addBtn.disabled) return;
                const station = (stSel?.value || getLoginStation()).trim();
                if (station === '全部') {
                    await Swal.fire('請選擇單一單位', '新增工作項目時請先選擇具體的作業單位（不可為全部）', 'warning');
                    return;
                }
                const tabType = (tabSel?.value || '調劑').trim();
                if (tabType === '全部') {
                    await Swal.fire('請選擇分頁類別', '新增工作項目時請先選擇「調劑」或「退藥」（不可為全部）', 'warning');
                    tabSel?.focus();
                    return;
                }
                const itemName = (nameInput?.value || '').trim();
                if (!itemName) {
                    await Swal.fire('請輸入名稱', '請先輸入工作項目名稱', 'warning');
                    nameInput?.focus();
                    return;
                }

                isWorkItemBusy = true;
                addBtn.disabled = true;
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
                    await window.refreshCtrlWorkItems();
                    await Swal.fire({
                        icon: 'success',
                        title: '已新增工作項目',
                        timer: 1200,
                        showConfirmButton: false
                    });
                } catch (err) {
                    await Swal.fire('新增失敗', err.message || '寫入工作項目失敗', 'error');
                } finally {
                    isWorkItemBusy = false;
                    addBtn.disabled = false;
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
                if (tab === 'transfer') {
                    applyCursorFlowForSection('transfer');
                } else if (tab === 'ctrl-drug') {
                    populateWorkItemSelect('ctrlActionType', '調劑').then(() => applyCursorFlowForSection('dispense'));
                } else if (tab === 'ctrl-return') {
                    populateWorkItemSelect('ctrlRetActionType', '退藥').then(() => applyCursorFlowForSection('return'));
                } else if (tab === 'work-item-setup') {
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
    window.notifyCtrlOperatorSelected = function (mode) {
        focusAfterOperator(getSectionConfig(mode));
    };
    window.notifyCtrlTxCompleted = function (mode) {
        applyCursorFlowForSection(mode);
    };
})();
```[cite: 15]

---

### 測試驗證方式
1. **新增與防連點**：於 `#content-work-item-setup` 選擇單一單位與「調劑」或「退藥」後輸入項目名稱並連按新增，確認不會重複寫入且成功後清空輸入框並同步更新調劑／退藥下拉選單[cite: 15]。
2. **上下移排序、編輯與啟用／停用**：測試 `↑` / `↓` 調整順序、編輯項目名稱／排序／狀態與啟用／停用切換，確認 6 欄表格顯示正確且異常時會跳出提示並還原操作狀態[cite: 15]。

工作項目維護分頁已完成，您希望接著排查哪一個分頁或模組？
