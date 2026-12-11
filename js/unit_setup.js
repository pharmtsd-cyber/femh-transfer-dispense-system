// js/unit_setup.js
let allTransferUnitsCache = [];
let allCategoriesCache = [];
let draggedUnitRow = null;
let isAddingCategory = false;
let isAddingUnit = false;
let isSavingUnitOrder = false;
let isLoadingUnitSetup = false;

function escapeJsSingleQuote(val) {
    return String(val ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'");
}

window.initUnitSetupModule = function() {
    bindUnitSetupEvents();
    window.renderUnitSetupTable();
};

function getCategoryBadgeStyle(categoryName) {
    const fixedColors = {
        "藥學部": "background-color: #0d6efd; color: #fff;",
        "護理部": "background-color: #0f766e; color: #fff;",
        "其他單位": "background-color: #6f42c1; color: #fff;"
    };
    if (fixedColors[categoryName]) return fixedColors[categoryName];

    const palette = [
        "background-color: #d97706; color: #fff;",
        "background-color: #be123c; color: #fff;",
        "background-color: #0369a1; color: #fff;",
        "background-color: #4d7c0f; color: #fff;"
    ];
    let hash = 0;
    for (let i = 0; i < (categoryName || "").length; i++) {
        hash = (hash + categoryName.charCodeAt(i) * 17) % palette.length;
    }
    return palette[hash];
}

function bindUnitSetupEvents() {
    const filterEl = document.getElementById('unitFilterCategory');
    if (filterEl && filterEl.dataset.bound !== '1') {
        filterEl.dataset.bound = '1';
        filterEl.addEventListener('change', (e) => {
            const selectedCat = e.target.value;
            const newCatSelect = document.getElementById('newUnitCategory');
            if (newCatSelect && selectedCat !== '全部') {
                newCatSelect.value = selectedCat;
            }
            renderUnitSetupTables();
        });
    }

    const addCatBtn = document.getElementById('addCategoryBtn');
    if (addCatBtn && addCatBtn.dataset.bound !== '1') {
        addCatBtn.dataset.bound = '1';
        addCatBtn.addEventListener('click', async () => {
            if (isAddingCategory) return;
            const catInput = document.getElementById('newCategoryName');
            const catName = (catInput?.value || '').trim();
            if (!catName) {
                await Swal.fire('提醒', '請輸入類別名稱', 'warning');
                return;
            }
            const maxSort = allCategoriesCache.reduce((m, c) => Math.max(m, parseInt(c.sort_order || 0, 10)), 0);
            isAddingCategory = true;
            addCatBtn.disabled = true;
            try {
                await API.post("saveUnitCategory", {
                    category_name: catName,
                    sort_order: maxSort + 1,
                    status: "啟用"
                });
                if (catInput) catInput.value = '';
                await refreshCategoriesAndSelects();
                renderUnitSetupTables();
                await Swal.fire({ icon: 'success', title: '已新增類別', timer: 1200, showConfirmButton: false });
            } catch (err) {
                await Swal.fire('新增類別失敗', err.message || '無法新增類別', 'error');
            } finally {
                isAddingCategory = false;
                addCatBtn.disabled = false;
            }
        });
    }

    const addUnitBtn = document.getElementById('addUnitBtn');
    if (addUnitBtn && addUnitBtn.dataset.bound !== '1') {
        addUnitBtn.dataset.bound = '1';
        addUnitBtn.addEventListener('click', async () => {
            if (isAddingUnit) return;
            const nameInput = document.getElementById('newUnitName');
            const unit_name = (nameInput?.value || '').trim();
            const unit_category = document.getElementById('newUnitCategory')?.value || '藥學部';
            if (!unit_name) {
                await Swal.fire('提醒', '請輸入單位名稱', 'warning');
                return;
            }
            const maxSort = allTransferUnitsCache.reduce((max, u) => Math.max(max, parseInt(u.sort_order || 0, 10)), 0);
            isAddingUnit = true;
            addUnitBtn.disabled = true;
            try {
                await API.post("saveTransferUnit", {
                    unit_name,
                    unit_category,
                    sort_order: maxSort + 1,
                    status: "啟用"
                });
                if (nameInput) nameInput.value = '';
                await refreshTransferUnitsAll();
                await Swal.fire({ icon: 'success', title: '已新增單位', timer: 1200, showConfirmButton: false });
            } catch (err) {
                await Swal.fire('新增單位失敗', err.message || '無法新增單位', 'error');
            } finally {
                isAddingUnit = false;
                addUnitBtn.disabled = false;
            }
        });
    }

    const saveOrderBtn = document.getElementById('saveUnitOrderBtn');
    if (saveOrderBtn && saveOrderBtn.dataset.bound !== '1') {
        saveOrderBtn.dataset.bound = '1';
        saveOrderBtn.addEventListener('click', async () => {
            if (isSavingUnitOrder) return;
            const rows = Array.from(document.querySelectorAll('#unitActiveGroupsContainer tr[data-unit-id]'));
            const items = rows.map((tr, idx) => ({
                id: parseInt(tr.dataset.unitId, 10),
                sort_order: idx + 1
            }));
            if (!items.length) {
                await Swal.fire('提醒', '目前沒有可儲存排序的啟用單位', 'info');
                return;
            }
            isSavingUnitOrder = true;
            saveOrderBtn.disabled = true;
            try {
                await API.post("reorderTransferUnits", { items });
                await refreshTransferUnitsAll();
                await Swal.fire({ icon: 'success', title: '單位排序已儲存', timer: 1200, showConfirmButton: false });
            } catch (err) {
                await Swal.fire('儲存排序失敗', err.message || '無法儲存排序', 'error');
            } finally {
                isSavingUnitOrder = false;
                saveOrderBtn.disabled = false;
            }
        });
    }
}

async function refreshCategoriesAndSelects() {
    try {
        allCategoriesCache = await API.get("getUnitCategories", { includeInactive: "1" });
    } catch (_) {
        allCategoriesCache = [
            { id: 1, category_name: '藥學部', sort_order: 1, status: '啟用' },
            { id: 2, category_name: '護理部', sort_order: 2, status: '啟用' },
            { id: 3, category_name: '其他單位', sort_order: 3, status: '啟用' }
        ];
    }
    window.unitCategoriesDB = allCategoriesCache.filter(c => c.status === '啟用');
    const activeNames = window.unitCategoriesDB.map(c => c.category_name);

    const filterSelect = document.getElementById('unitFilterCategory');
    if (filterSelect) {
        const prev = filterSelect.value || '全部';
        filterSelect.innerHTML = '<option value="全部">全部類別</option>' +
            activeNames.map(name => `<option value="${API.escapeHtml(name)}">${API.escapeHtml(name)}</option>`).join('');
        filterSelect.value = Array.from(filterSelect.options).some(o => o.value === prev) ? prev : '全部';
    }

    const newUnitCat = document.getElementById('newUnitCategory');
    if (newUnitCat) {
        const prevNew = newUnitCat.value;
        newUnitCat.innerHTML = activeNames.map(name => `<option value="${API.escapeHtml(name)}">${API.escapeHtml(name)}</option>`).join('');
        if (prevNew && Array.from(newUnitCat.options).some(o => o.value === prevNew)) {
            newUnitCat.value = prevNew;
        }
    }

    window.populateStationAndTransferSelects?.();
    renderCategoryManageTable();
}

function renderCategoryManageTable() {
    const tbody = document.getElementById('categoryManageTableBody');
    if (!tbody) return;
    tbody.innerHTML = allCategoriesCache.map(cat => {
        const safeIdJs = escapeJsSingleQuote(cat.id);
        const nextSt = cat.status === '啟用' ? '停用' : '啟用';
        return `
            <tr class="${cat.status !== '啟用' ? 'table-light text-muted' : ''}">
                <td>${API.escapeHtml(String(cat.sort_order ?? ''))}</td>
                <td><span class="badge px-3 py-1" style="${getCategoryBadgeStyle(cat.category_name)}">${API.escapeHtml(cat.category_name)}</span></td>
                <td><span class="badge ${cat.status === '啟用' ? 'bg-success' : 'bg-secondary'}">${API.escapeHtml(cat.status)}</span></td>
                <td>
                    <button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="editUnitCategory('${safeIdJs}')">✏️ 修改名稱</button>
                    <button type="button" class="btn btn-sm ${cat.status === '啟用' ? 'btn-outline-warning text-dark' : 'btn-outline-success'}" onclick="toggleUnitCategoryStatus('${safeIdJs}', '${escapeJsSingleQuote(nextSt)}')">
                        ${API.escapeHtml(nextSt)}
                    </button>
                </td>
            </tr>
        `;
    }).join('') || '<tr><td colspan="4" class="text-muted py-2">尚無單位類別</td></tr>';
}

window.editUnitCategory = async function(id) {
    const cat = allCategoriesCache.find(c => String(c.id) === String(id));
    if (!cat) return;
    const { value: newName } = await Swal.fire({
        title: '✏️ 修改單位類別名稱',
        input: 'text',
        inputValue: cat.category_name,
        inputLabel: '輸入新類別名稱（所屬單位分類將自動同步）',
        showCancelButton: true,
        confirmButtonText: '儲存',
        cancelButtonText: '取消',
        inputValidator: (val) => (!val || !val.trim()) ? '類別名稱不可為空' : null
    });
    if (!newName || newName.trim() === cat.category_name) return;
    try {
        await API.post("saveUnitCategory", {
            id: cat.id,
            category_name: newName.trim(),
            sort_order: cat.sort_order,
            status: cat.status
        });
        await refreshCategoriesAndSelects();
        await refreshTransferUnitsAll();
        await Swal.fire({ icon: 'success', title: '已更新類別名稱', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('修改類別失敗', err.message || '無法修改類別名稱', 'error');
    }
};

window.toggleUnitCategoryStatus = async function(id, nextStatus) {
    const cat = allCategoriesCache.find(c => String(c.id) === String(id));
    if (!cat) return;
    try {
        await API.post("saveUnitCategory", {
            id: cat.id,
            category_name: cat.category_name,
            sort_order: cat.sort_order,
            status: nextStatus
        });
        await refreshCategoriesAndSelects();
        renderUnitSetupTables();
    } catch (err) {
        await Swal.fire('狀態更新失敗', err.message || '無法更新類別狀態', 'error');
    }
};

async function refreshTransferUnitsAll() {
    allTransferUnitsCache = await API.get("getTransferUnits", { includeInactive: "1" });
    window.transferUnitsDB = allTransferUnitsCache.filter(u => u.status === '啟用');
    window.populateStationAndTransferSelects?.();
    renderUnitSetupTables();
}

window.renderUnitSetupTable = async function() {
    if (isLoadingUnitSetup) return;
    isLoadingUnitSetup = true;
    try {
        await refreshCategoriesAndSelects();
        allTransferUnitsCache = await API.get("getTransferUnits", { includeInactive: "1" });
        window.transferUnitsDB = (Array.isArray(allTransferUnitsCache) ? allTransferUnitsCache : []).filter(u => u.status === '啟用');
        renderUnitSetupTables();
    } catch (err) {
        console.warn('載入調撥單位設定失敗:', err);
    } finally {
        isLoadingUnitSetup = false;
    }
};

function renderUnitSetupTables() {
    const inactiveContainer = document.getElementById('unitInactiveGroupsContainer');
    const activeContainer = document.getElementById('unitActiveGroupsContainer');
    if (!inactiveContainer || !activeContainer) return;

    const filterCat = document.getElementById('unitFilterCategory')?.value || '全部';
    const categoriesToShow = filterCat === '全部'
        ? Array.from(new Set([
            ...allCategoriesCache.map(c => c.category_name),
            ...allTransferUnitsCache.map(u => u.unit_category)
        ]))
        : [filterCat];

    const sortFn = (a, b) => (parseInt(a.sort_order || 999, 10) - parseInt(b.sort_order || 999, 10)) || (Number(a.id || 0) - Number(b.id || 0));

    const allFiltered = allTransferUnitsCache.filter(u => filterCat === '全部' || u.unit_category === filterCat);
    const inactiveAll = allFiltered.filter(u => u.status !== '啟用');
    const activeAll = allFiltered.filter(u => u.status === '啟用');

    if (document.getElementById('inactiveUnitCount')) document.getElementById('inactiveUnitCount').innerText = `${inactiveAll.length} 筆`;
    if (document.getElementById('activeUnitCount')) document.getElementById('activeUnitCount').innerText = `${activeAll.length} 筆`;

    let inactiveHtml = '';
    categoriesToShow.forEach(catName => {
        const list = inactiveAll.filter(u => u.unit_category === catName).sort(sortFn);
        if (!list.length) return;
        inactiveHtml += `
            <div class="mb-2 border rounded bg-white">
                <div class="px-3 py-1 bg-light border-bottom d-flex align-items-center gap-2">
                    <span class="badge" style="${getCategoryBadgeStyle(catName)}">${API.escapeHtml(catName)}</span>
                    <small class="text-muted">停用 ${list.length} 項</small>
                </div>
                <table class="table table-bordered table-sm text-center align-middle mb-0">
                    <tbody>
                        ${list.map(u => {
                            const safeIdJs = escapeJsSingleQuote(u.id);
                            return `
                                <tr class="table-light text-muted">
                                    <td>${API.escapeHtml(u.unit_name)}</td>
                                    <td style="width: 14%;"><span class="badge bg-secondary">停用</span></td>
                                    <td style="width: 22%;">
                                        <button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="editTransferUnit('${safeIdJs}')">✏️ 編輯</button>
                                        <button type="button" class="btn btn-sm btn-outline-success" onclick="toggleTransferUnitStatus('${safeIdJs}', '啟用')">啟用</button>
                                    </td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        `;
    });
    inactiveContainer.innerHTML = inactiveHtml || '<div class="text-center text-muted py-3 border rounded bg-light">目前無停用單位</div>';

    let activeHtml = '';
    categoriesToShow.forEach(catName => {
        const list = activeAll.filter(u => u.unit_category === catName).sort(sortFn);
        if (!list.length) return;
        activeHtml += `
            <div class="mb-3 border rounded bg-white shadow-sm">
                <div class="px-3 py-2 border-bottom d-flex justify-content-between align-items-center bg-light">
                    <span class="badge px-3 py-1" style="${getCategoryBadgeStyle(catName)}">${API.escapeHtml(catName)}</span>
                    <span class="badge bg-light text-dark border">${list.length} 個單位</span>
                </div>
                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                    <thead>
                        <tr>
                            <th style="width: 8%;">拖拉</th>
                            <th class="text-start">單位名稱</th>
                            <th style="width: 14%;">狀態</th>
                            <th style="width: 22%;">操作</th>
                        </tr>
                    </thead>
                    <tbody class="unit-sortable-tbody">
                        ${list.map(u => {
                            const safeIdJs = escapeJsSingleQuote(u.id);
                            return `
                                <tr draggable="true" data-unit-id="${API.escapeHtml(String(u.id))}" style="cursor: grab;">
                                    <td class="text-secondary fw-bold" title="拖拉調整順序">☰</td>
                                    <td class="fw-bold text-start">${API.escapeHtml(u.unit_name)}</td>
                                    <td><span class="badge bg-success">啟用</span></td>
                                    <td>
                                        <button type="button" class="btn btn-sm btn-outline-primary me-1" onclick="editTransferUnit('${safeIdJs}')">✏️ 編輯</button>
                                        <button type="button" class="btn btn-sm btn-outline-warning text-dark" onclick="toggleTransferUnitStatus('${safeIdJs}', '停用')">停用</button>
                                    </td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </div>
        `;
    });
    activeContainer.innerHTML = activeHtml || '<div class="text-center text-muted py-3 border rounded bg-light">目前無啟用單位</div>';

    activeContainer.querySelectorAll('tbody.unit-sortable-tbody').forEach(tbody => bindDragAndDropRows(tbody));
}

function bindDragAndDropRows(tbody) {
    const rows = tbody.querySelectorAll('tr[draggable="true"]');
    rows.forEach(row => {
        row.addEventListener('dragstart', () => {
            draggedUnitRow = row;
            row.classList.add('table-active');
        });
        row.addEventListener('dragend', () => {
            row.classList.remove('table-active');
            draggedUnitRow = null;
        });
        row.addEventListener('dragover', (e) => {
            e.preventDefault();
            if (!draggedUnitRow || draggedUnitRow === row) return;
            const targetTbody = row.parentElement;
            if (!targetTbody) return;
            const rect = row.getBoundingClientRect();
            const next = (e.clientY - rect.top) / (rect.bottom - rect.top) > 0.5;
            targetTbody.insertBefore(draggedUnitRow, next ? row.nextSibling : row);
        });
    });
}

window.editTransferUnit = async function(id) {
    const unit = allTransferUnitsCache.find(u => String(u.id) === String(id));
    if (!unit) return;
    const catOptions = (window.unitCategoriesDB || []).map(c => c.category_name);
    if (!catOptions.includes(unit.unit_category)) catOptions.unshift(unit.unit_category);

    const { value: formValues } = await Swal.fire({
        title: '✏️ 編輯調撥單位',
        html: `
            <div class="text-start mb-2">
                <label class="form-label small fw-bold">單位類別</label>
                <select id="swalUnitCat" class="form-select form-select-sm">
                    ${catOptions.map(c => `<option value="${API.escapeHtml(c)}" ${unit.unit_category === c ? 'selected' : ''}>${API.escapeHtml(c)}</option>`).join('')}
                </select>
            </div>
            <div class="text-start">
                <label class="form-label small fw-bold">單位名稱</label>
                <input id="swalUnitName" class="form-control form-control-sm" value="${API.escapeHtml(unit.unit_name)}">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '儲存',
        cancelButtonText: '取消',
        preConfirm: () => {
            const name = document.getElementById('swalUnitName').value.trim();
            const cat = document.getElementById('swalUnitCat').value;
            if (!name) {
                Swal.showValidationMessage('單位名稱不可為空');
                return false;
            }
            return { unit_name: name, unit_category: cat };
        }
    });

    if (!formValues) return;
    try {
        await API.post("saveTransferUnit", {
            id: unit.id,
            unit_name: formValues.unit_name,
            unit_category: formValues.unit_category,
            theme_color: unit.theme_color || 'secondary',
            sort_order: unit.sort_order,
            status: unit.status
        });
        await refreshTransferUnitsAll();
        await Swal.fire({ icon: 'success', title: '已更新單位', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('更新失敗', err.message || '無法更新單位', 'error');
    }
};

window.toggleTransferUnitStatus = async function(id, nextStatus) {
    const unit = allTransferUnitsCache.find(u => String(u.id) === String(id));
    if (!unit) return;
    try {
        await API.post("saveTransferUnit", {
            id: unit.id,
            unit_name: unit.unit_name,
            unit_category: unit.unit_category,
            theme_color: unit.theme_color || 'secondary',
            sort_order: unit.sort_order,
            status: nextStatus
        });
        await refreshTransferUnitsAll();
    } catch (err) {
        await Swal.fire('狀態更新失敗', err.message || '無法更新單位狀態', 'error');
    }
};
