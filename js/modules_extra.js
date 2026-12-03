// js/modules_extra.js
window.initExtraModules = function() {
    bindDrugMasterEvents();
    bindCtrlListSetupEvents();
    bindUnitSetupEvents();
    bindExportEvents();
    renderCtrlListSetupTable();
    renderUnitSetupTable();
};

function bindDrugMasterEvents() {
    document.getElementById('addDrugMasterBtn')?.addEventListener('click', async () => {
        const priceCode = document.getElementById('newPriceCode').value.trim().toUpperCase();
        const drugName = document.getElementById('newDrugName').value.trim();
        if (!priceCode || !drugName) { alert("請輸入批價代碼與藥品名稱"); return; }
        try {
            const res = await API.post("addDrugMaster", { price_code: priceCode, drug_name: drugName });
            window.realDrugDB.unshift(res);
            alert(`✅ 新增成功！\n批價代碼：${res.price_code}\n自動生成藥品代碼：${res.inv_code}`);
            document.getElementById('newPriceCode').value = '';
            document.getElementById('newDrugName').value = '';
        } catch (err) {
            alert("❌ 新增失敗：" + err.message);
        }
    });
}

function bindCtrlListSetupEvents() {
    const searchInput = document.getElementById('ctrlSetupSearch');
    const listDiv = document.getElementById('ctrl-setup-autocomplete');
    if (searchInput && listDiv) {
        searchInput.addEventListener('input', (e) => {
            const val = e.target.value.toUpperCase().trim();
            listDiv.innerHTML = '';
            if (!val) return;
            window.realDrugDB.filter(d =>
                d.price_code.toUpperCase().includes(val) ||
                d.inv_code.toUpperCase().includes(val) ||
                d.drug_name.toUpperCase().includes(val)
            ).slice(0, 15).forEach(d => {
                const item = document.createElement('div');
                item.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
                item.addEventListener('click', async () => {
                    listDiv.innerHTML = '';
                    searchInput.value = '';
                    await API.post("saveCtrlDrug", {
                        price_code: d.price_code, inv_code: d.inv_code, drug_name: d.drug_name, sort_order: 999, status: "啟用"
                    });
                    window.allCtrlDrugsDB = await API.get("getCtrlDrugs");
                    window.ctrlDrugDB = window.allCtrlDrugsDB.filter(x => x.status === '啟用');
                    renderCtrlListSetupTable();
                });
                listDiv.appendChild(item);
            });
        });
    }

    document.getElementById('printCtrlChecklistBtn')?.addEventListener('click', () => {
        const active = [...window.ctrlDrugDB].sort((a, b) => a.inv_code.localeCompare(b.inv_code));
        const rowsHtml = active.map((d, i) => `
            <tr>
                <td>${i + 1}</td>
                <td>${API.escapeHtml(d.inv_code)}</td>
                <td>${API.escapeHtml(d.price_code)}</td>
                <td style="text-align:left">${API.escapeHtml(d.drug_name)}</td>
                <td></td><td></td>
            </tr>`).join('');
        const win = window.open('', '_blank');
        win.document.write(`
            <html><head><title>管制藥點藥對帳單</title>
            <style>body{font-family:"Microsoft JhengHei",sans-serif;padding:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #333;padding:6px;text-align:center;font-size:13px}</style>
            </head><body>
            <h3>${API.escapeHtml(window.currentUser.station)} - 管制藥點藥對帳單 (${new Date().toLocaleDateString()})</h3>
            <table><thead><tr><th>序</th><th>藥品代碼</th><th>批價代碼</th><th>藥品名稱</th><th>系統結存</th><th>實體盤點</th></tr></thead>
            <tbody>${rowsHtml}</tbody></table></body></html>
        `);
        win.document.close();
        win.print();
    });
}

window.renderCtrlListSetupTable = function() {
    const tbody = document.getElementById('ctrlSetupTableBody');
    if (!tbody) return;
    tbody.innerHTML = (window.allCtrlDrugsDB || []).map(d => `
        <tr>
            <td class="fw-bold">${API.escapeHtml(d.inv_code)}</td>
            <td>${API.escapeHtml(d.price_code)}</td>
            <td class="text-start">${API.escapeHtml(d.drug_name)}</td>
            <td><input type="number" class="form-control form-control-sm text-center" style="width:80px;margin:auto" value="${d.sort_order}" onchange="updateCtrlDrugMeta('${API.escapeHtml(d.inv_code)}', this.value, '${API.escapeHtml(d.status)}')"></td>
            <td>
                <select class="form-select form-select-sm" onchange="updateCtrlDrugMeta('${API.escapeHtml(d.inv_code)}', ${d.sort_order}, this.value)">
                    <option value="啟用" ${d.status === '啟用' ? 'selected' : ''}>啟用</option>
                    <option value="停用" ${d.status === '停用' ? 'selected' : ''}>停用</option>
                </select>
            </td>
        </tr>`).join('') || '<tr><td colspan="5" class="text-muted">尚無資料</td></tr>';
};

window.updateCtrlDrugMeta = async function(invCode, sortOrder, status) {
    const target = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!target) return;
    await API.post("saveCtrlDrug", { ...target, sort_order: parseInt(sortOrder, 10) || 999, status });
    window.allCtrlDrugsDB = await API.get("getCtrlDrugs");
    window.ctrlDrugDB = window.allCtrlDrugsDB.filter(x => x.status === '啟用');
    renderCtrlListSetupTable();
};

function bindUnitSetupEvents() {
    document.getElementById('addUnitBtn')?.addEventListener('click', async () => {
        const unit_name = document.getElementById('newUnitName').value.trim();
        const unit_category = document.getElementById('newUnitCategory').value;
        const sort_order = parseInt(document.getElementById('newUnitSort').value || '999', 10);
        if (!unit_name) { alert("請輸入單位名稱"); return; }
        try {
            await API.post("saveTransferUnit", { unit_name, unit_category, sort_order, status: "啟用" });
            document.getElementById('newUnitName').value = '';
            window.transferUnitsDB = await API.get("getTransferUnits");
            window.populateStationAndTransferSelects();
            renderUnitSetupTable();
        } catch (err) {
            alert("❌ 儲存失敗：" + err.message);
        }
    });
}

window.renderUnitSetupTable = async function() {
    const tbody = document.getElementById('unitSetupTableBody');
    if (!tbody) return;
    const allUnits = await API.get("getTransferUnits", { includeInactive: "1" });
    tbody.innerHTML = allUnits.map(u => `
        <tr>
            <td><span class="badge bg-secondary">${API.escapeHtml(u.unit_category)}</span></td>
            <td class="fw-bold">${API.escapeHtml(u.unit_name)}</td>
            <td>${u.sort_order}</td>
            <td>${API.escapeHtml(u.status)}</td>
        </tr>`).join('');
};

let allTransferUnitsCache = [];
let draggedUnitRow = null;

function bindUnitSetupEvents() {
    // 最上方單位類別篩選器
    document.getElementById('unitFilterCategory')?.addEventListener('change', (e) => {
        const selectedCat = e.target.value;
        const newCatSelect = document.getElementById('newUnitCategory');
        if (newCatSelect && selectedCat !== '全部') {
            newCatSelect.value = selectedCat;
        }
        renderUnitSetupTables();
    });

    // 新增單位（自動排在啟用清單最後面）
    document.getElementById('addUnitBtn')?.addEventListener('click', async () => {
        const unit_name = (document.getElementById('newUnitName')?.value || '').trim();
        const unit_category = document.getElementById('newUnitCategory')?.value || '藥學部';
        if (!unit_name) { alert("請輸入單位名稱"); return; }

        const maxSort = allTransferUnitsCache.reduce((max, u) => Math.max(max, parseInt(u.sort_order || 0, 10)), 0);
        try {
            await API.post("saveTransferUnit", {
                unit_name,
                unit_category,
                sort_order: maxSort + 1,
                status: "啟用"
            });
            document.getElementById('newUnitName').value = '';
            await refreshTransferUnitsAll();
        } catch (err) {
            alert("❌ 新增失敗：" + err.message);
        }
    });

    // 儲存拖拉排序
    document.getElementById('saveUnitOrderBtn')?.addEventListener('click', async () => {
        const tbody = document.getElementById('unitActiveTableBody');
        if (!tbody) return;
        const rows = Array.from(tbody.querySelectorAll('tr[data-unit-id]'));
        const items = rows.map((tr, idx) => ({
            id: parseInt(tr.dataset.unitId, 10),
            sort_order: idx + 1
        }));

        try {
            await API.post("reorderTransferUnits", { items });
            alert("✅ 單位排序已儲存！");
            await refreshTransferUnitsAll();
        } catch (err) {
            alert("❌ 儲存排序失敗：" + err.message);
        }
    });
}

async function refreshTransferUnitsAll() {
    allTransferUnitsCache = await API.get("getTransferUnits", { includeInactive: "1" });
    window.transferUnitsDB = allTransferUnitsCache.filter(u => u.status === '啟用');
    window.populateStationAndTransferSelects?.();
    renderUnitSetupTables();
}

window.renderUnitSetupTable = async function() {
    allTransferUnitsCache = await API.get("getTransferUnits", { includeInactive: "1" });
    renderUnitSetupTables();
};

function renderUnitSetupTables() {
    const inactiveBody = document.getElementById('unitInactiveTableBody');
    const activeBody = document.getElementById('unitActiveTableBody');
    if (!inactiveBody || !activeBody) return;

    const filterCat = document.getElementById('unitFilterCategory')?.value || '全部';
    const filtered = allTransferUnitsCache
        .filter(u => filterCat === '全部' || u.unit_category === filterCat)
        .sort((a, b) => (parseInt(a.sort_order || 999, 10) - parseInt(b.sort_order || 999, 10)) || (a.id - b.id));

    const inactiveList = filtered.filter(u => u.status !== '啟用');
    const activeList = filtered.filter(u => u.status === '啟用');

    document.getElementById('inactiveUnitCount').innerText = `${inactiveList.length} 筆`;
    document.getElementById('activeUnitCount').innerText = `${activeList.length} 筆`;

    // 上方段落：停用清單（可編輯、可重新啟用，不可刪除）
    inactiveBody.innerHTML = inactiveList.map(u => `
        <tr class="table-light text-muted">
            <td><span class="badge bg-secondary">${API.escapeHtml(u.unit_category)}</span></td>
            <td>${API.escapeHtml(u.unit_name)}</td>
            <td><span class="badge bg-secondary">停用</span></td>
            <td>
                <button class="btn btn-sm btn-outline-primary me-1" onclick="editTransferUnit(${u.id})">✏️ 編輯</button>
                <button class="btn btn-sm btn-outline-success" onclick="toggleTransferUnitStatus(${u.id}, '啟用')">啟用</button>
            </td>
        </tr>
    `).join('') || '<tr><td colspan="4" class="text-muted py-3">目前無停用單位</td></tr>';

    // 下方段落：啟用清單（支援拖拉排序 + 編輯 + 停用，不可刪除）
    activeBody.innerHTML = activeList.map(u => `
        <tr draggable="true" data-unit-id="${u.id}" style="cursor: grab;">
            <td class="text-secondary fw-bold" title="拖拉調整順序">☰</td>
            <td><span class="badge bg-primary">${API.escapeHtml(u.unit_category)}</span></td>
            <td class="fw-bold text-start">${API.escapeHtml(u.unit_name)}</td>
            <td><span class="badge bg-success">啟用</span></td>
            <td>
                <button class="btn btn-sm btn-outline-primary me-1" onclick="editTransferUnit(${u.id})">✏️ 編輯</button>
                <button class="btn btn-sm btn-outline-warning text-dark" onclick="toggleTransferUnitStatus(${u.id}, '停用')">停用</button>
            </td>
        </tr>
    `).join('') || '<tr><td colspan="5" class="text-muted py-3">目前無啟用單位</td></tr>';

    bindDragAndDropRows(activeBody);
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
            const rect = row.getBoundingClientRect();
            const next = (e.clientY - rect.top) / (rect.bottom - rect.top) > 0.5;
            tbody.insertBefore(draggedUnitRow, next ? row.nextSibling : row);
        });
    });
}

window.editTransferUnit = async function(id) {
    const unit = allTransferUnitsCache.find(u => u.id === id);
    if (!unit) return;

    const { value: formValues } = await Swal.fire({
        title: '✏️ 編輯調撥單位',
        html: `
            <div class="text-start mb-2">
                <label class="form-label small fw-bold">單位類別</label>
                <select id="swalUnitCat" class="form-select form-select-sm">
                    <option value="藥學部" ${unit.unit_category === '藥學部' ? 'selected' : ''}>藥學部</option>
                    <option value="護理部" ${unit.unit_category === '護理部' ? 'selected' : ''}>護理部</option>
                    <option value="其他單位" ${unit.unit_category === '其他單位' ? 'selected' : ''}>其他單位</option>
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
    } catch (err) {
        alert("❌ 更新失敗：" + err.message);
    }
};

window.toggleTransferUnitStatus = async function(id, nextStatus) {
    const unit = allTransferUnitsCache.find(u => u.id === id);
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
        alert("❌ 狀態更新失敗：" + err.message);
    }
};
