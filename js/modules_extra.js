// js/modules_extra.js
let allTransferUnitsCache = [];
let draggedUnitRow = null;

window.initExtraModules = function() {
    bindDrugMasterEvents();
    bindCtrlListSetupEvents();
    bindUnitSetupEvents();
    bindExportEvents();
    renderCtrlListSetupTable();
    renderUnitSetupTable();
};

// 1. 藥品主檔臨時維護
function bindDrugMasterEvents() {
    document.getElementById('addDrugMasterBtn')?.addEventListener('click', async () => {
        const priceCode = (document.getElementById('newPriceCode')?.value || '').trim().toUpperCase();
        const drugName = (document.getElementById('newDrugName')?.value || '').trim();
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

// 2. 管制藥清單建置 + 點藥列印
function bindCtrlListSetupEvents() {
    const searchInput = document.getElementById('ctrlSetupSearch');
    const listDiv = document.getElementById('ctrl-setup-autocomplete');
    if (searchInput && listDiv) {
        searchInput.addEventListener('input', (e) => {
            const val = e.target.value.toUpperCase().trim();
            listDiv.innerHTML = '';
            if (!val) return;
            window.realDrugDB.filter(d =>
                (d.price_code || '').toUpperCase().includes(val) ||
                (d.inv_code || '').toUpperCase().includes(val) ||
                (d.drug_name || '').toUpperCase().includes(val)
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
        const active = [...(window.ctrlDrugDB || [])].sort((a, b) => a.inv_code.localeCompare(b.inv_code));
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

// 3. 調撥單位維護（上下雙段落：上方停用、下方啟用 + 拖拉排序存檔 + 編輯/停用）
function bindUnitSetupEvents() {
    document.getElementById('unitFilterCategory')?.addEventListener('change', (e) => {
        const selectedCat = e.target.value;
        const newCatSelect = document.getElementById('newUnitCategory');
        if (newCatSelect && selectedCat !== '全部') {
            newCatSelect.value = selectedCat;
        }
        renderUnitSetupTables();
    });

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

    if (document.getElementById('inactiveUnitCount')) document.getElementById('inactiveUnitCount').innerText = `${inactiveList.length} 筆`;
    if (document.getElementById('activeUnitCount')) document.getElementById('activeUnitCount').innerText = `${activeList.length} 筆`;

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

// 4. 調劑/調撥紀錄匯出 (CSV) 與 單日 inv_code 統計總量
function bindExportEvents() {
    const today = new Date().toISOString().split('T')[0];
    if (document.getElementById('expStartDate')) document.getElementById('expStartDate').value = today;
    if (document.getElementById('expEndDate')) document.getElementById('expEndDate').value = today;

    document.getElementById('expSearchBtn')?.addEventListener('click', async () => {
        const startDate = document.getElementById('expStartDate').value;
        const endDate = document.getElementById('expEndDate').value;
        const category = document.getElementById('expCategory').value;
        const isCtrl = document.getElementById('expIsCtrl').value;

        const [rows, dailySummary] = await Promise.all([
            API.get("getTransactions", { startDate, endDate, category, isCtrl }),
            API.get("getDailySummary", { date: startDate, category })
        ]);
        window.lastExportRows = rows;

        document.getElementById('expDetailBody').innerHTML = rows.map(r => `
            <tr>
                <td>${API.escapeHtml(r.created_at)}</td>
                <td>${API.escapeHtml(r.record_category)}</td>
                <td>${r.is_ctrl ? '<span class="badge bg-danger">管制藥</span>' : '<span class="badge bg-secondary">非管制</span>'}</td>
                <td class="fw-bold">${API.escapeHtml(r.inv_code)}</td>
                <td>${API.escapeHtml(r.price_code)}</td>
                <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
                <td class="fw-bold">${r.quantity}</td>
                <td>${API.escapeHtml(r.operator_name)}</td>
                <td>${API.escapeHtml(r.record_status)}</td>
            </tr>`).join('') || '<tr><td colspan="9" class="text-muted">查無資料</td></tr>';

        document.getElementById('expSummaryBody').innerHTML = dailySummary.map(s => `
            <tr>
                <td class="fw-bold">${API.escapeHtml(s.inv_code)}</td>
                <td>${API.escapeHtml(s.price_code)}</td>
                <td class="text-start">${API.escapeHtml(s.drug_name)}</td>
                <td>${API.escapeHtml(s.record_category)}</td>
                <td>${s.tx_count}</td>
                <td class="fw-bold text-primary">${s.total_qty}</td>
            </tr>`).join('') || '<tr><td colspan="6" class="text-muted">當日無統計資料</td></tr>';
    });

    document.getElementById('expDownloadCsvBtn')?.addEventListener('click', () => {
        const rows = window.lastExportRows || [];
        if (!rows.length) { alert("請先查詢資料"); return; }
        API.downloadCSV(
            `藥品調劑調撥紀錄_${new Date().toISOString().slice(0, 10)}.csv`,
            ["時間", "類別", "管制藥", "單位", "作業項目", "藥品代碼", "批價代碼", "藥品名稱", "數量", "操作藥師", "狀態", "備註"],
            rows.map(r => [r.created_at, r.record_category, r.is_ctrl ? "是" : "否", r.station, r.action_type, r.inv_code, r.price_code, r.drug_name, r.quantity, r.operator_name, r.record_status, r.remark])
        );
    });
}
