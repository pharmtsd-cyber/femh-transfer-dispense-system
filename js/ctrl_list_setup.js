// js/ctrl_list_setup.js
let draggedCtrlRow = null;
let isAddingCtrlDrug = false;
let isUpdatingCtrlMeta = false;
let setupSearchActiveIdx = -1;

function escapeJsSingleQuote(val) {
    return String(val ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'");
}

function highlightSetupSearchItems(listDiv, activeIdx) {
    const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
    items.forEach((el, idx) => {
        const active = idx === activeIdx;
        el.classList.toggle('active', active);
        el.style.backgroundColor = active ? '#e7f1ff' : '';
        if (active) el.scrollIntoView({ block: 'nearest' });
    });
}

window.initCtrlListSetupModule = function() {
    removeExtraNewCtrlDrugBtn();
    ensureSaveCtrlOrderButton();
    bindCtrlListSetupToolbar();
    window.renderCtrlListSetupTable();
};

function removeExtraNewCtrlDrugBtn() {
    document.getElementById('openNewCtrlDrugModalBtn')?.remove();
}

function ensureSaveCtrlOrderButton() {
    const container = document.getElementById('content-ctrl-list-setup');
    if (!container || document.getElementById('saveCtrlDrugOrderBtn')) return;
    const headerRow = container.querySelector('.d-flex.justify-content-between, .d-flex');
    if (headerRow) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'saveCtrlDrugOrderBtn';
        btn.className = 'btn btn-sm btn-success fw-bold ms-auto';
        btn.innerHTML = '💾 儲存排序';
        headerRow.appendChild(btn);
    }
}

function bindCtrlListSetupToolbar() {
    const saveOrderBtn = document.getElementById('saveCtrlDrugOrderBtn');
    if (saveOrderBtn && saveOrderBtn.dataset.bound !== '1') {
        saveOrderBtn.dataset.bound = '1';
        saveOrderBtn.addEventListener('click', async () => {
            if (saveOrderBtn.disabled) return;
            const rows = Array.from(document.querySelectorAll('#ctrlSetupTableBody tr[data-inv-code]'));
            const items = rows.map((tr, idx) => ({
                inv_code: tr.dataset.invCode,
                sort_order: idx + 1
            }));
            if (!items.length) {
                await Swal.fire('提醒', '目前沒有可儲存排序的管制藥資料', 'info');
                return;
            }
            saveOrderBtn.disabled = true;
            try {
                await API.post("reorderCtrlDrugs", {
                    items,
                    operator_id: window.currentUser?.empId || "",
                    operator_name: window.currentUser?.name || ""
                });
                await reloadCtrlDrugsAll();
                await Swal.fire({ icon: 'success', title: '管制藥排序已儲存', timer: 1200, showConfirmButton: false });
            } catch (err) {
                await Swal.fire('儲存排序失敗', err.message || '無法儲存排序', 'error');
            } finally {
                saveOrderBtn.disabled = false;
            }
        });
    }

    const searchInput = document.getElementById('ctrlSetupSearch');
    const listDiv = document.getElementById('ctrl-setup-autocomplete');
    if (searchInput && listDiv && searchInput.dataset.bound !== '1') {
        searchInput.dataset.bound = '1';

        searchInput.addEventListener('input', (e) => {
            const val = e.target.value.toUpperCase().trim();
            listDiv.innerHTML = '';
            setupSearchActiveIdx = -1;
            if (!val) return;

            const matches = (window.realDrugDB || []).filter(d =>
                (d.price_code || '').toUpperCase().includes(val) ||
                (d.inv_code || '').toUpperCase().includes(val) ||
                (d.drug_name || '').toUpperCase().includes(val)
            ).slice(0, 15);

            if (!matches.length) {
                listDiv.innerHTML = '<div class="text-muted small p-2">查無符合的藥品主檔</div>';
                return;
            }

            matches.forEach((d, idx) => {
                const item = document.createElement('div');
                item.className = 'autocomplete-item p-2 border-bottom';
                item.style.cursor = 'pointer';
                item.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
                item.addEventListener('click', async () => {
                    listDiv.innerHTML = '';
                    setupSearchActiveIdx = -1;
                    searchInput.value = '';
                    await tryAddCtrlDrugWithCheck({
                        price_code: d.price_code,
                        inv_code: d.inv_code,
                        drug_name: d.drug_name,
                        sort_order: 999
                    });
                });
                item.addEventListener('mouseenter', () => {
                    setupSearchActiveIdx = idx;
                    highlightSetupSearchItems(listDiv, setupSearchActiveIdx);
                });
                listDiv.appendChild(item);
            });

            setupSearchActiveIdx = 0;
            highlightSetupSearchItems(listDiv, 0);
        });

        searchInput.addEventListener('keydown', (e) => {
            const items = Array.from(listDiv.querySelectorAll('.autocomplete-item'));
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setupSearchActiveIdx = setupSearchActiveIdx < 0 ? 0 : (setupSearchActiveIdx + 1) % items.length;
                highlightSetupSearchItems(listDiv, setupSearchActiveIdx);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setupSearchActiveIdx = setupSearchActiveIdx <= 0 ? items.length - 1 : setupSearchActiveIdx - 1;
                highlightSetupSearchItems(listDiv, setupSearchActiveIdx);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                items[setupSearchActiveIdx >= 0 ? setupSearchActiveIdx : 0]?.click();
            }
        });

        document.addEventListener('click', (e) => {
            if (e.target !== searchInput && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
                setupSearchActiveIdx = -1;
            }
        });
    }
}

async function tryAddCtrlDrugWithCheck({ price_code, inv_code, drug_name, sort_order }) {
    if (isAddingCtrlDrug) return;
    const cleanInv = (inv_code || ("P" + (price_code || "").replace(/\*/g, "8").replace(/\+/g, "9"))).trim().toUpperCase();
    const cleanPrice = (price_code || "").trim().toUpperCase();
    const cleanName = (drug_name || "").trim();

    const dupLocal = (window.allCtrlDrugsDB || []).find(
        x => (x.inv_code || '').trim().toUpperCase() === cleanInv
    );
    if (dupLocal) {
        await Swal.fire({
            icon: 'warning',
            title: '已建檔過',
            html: `藥品代碼 <strong>${API.escapeHtml(cleanInv)}</strong> 已建檔過（${API.escapeHtml(dupLocal.drug_name)}），無須重複建立。`
        });
        return;
    }

    const confirmRes = await Swal.fire({
        icon: 'question',
        title: '是否要新增這個管制藥品項？',
        html: `
            <div class="text-start p-3 bg-light border rounded" style="font-size: 0.95rem; line-height: 1.7;">
                <div><strong>藥品代碼：</strong><span class="font-monospace fw-bold">${API.escapeHtml(cleanInv)}</span></div>
                <div><strong>批價代碼：</strong><span class="font-monospace">${API.escapeHtml(cleanPrice || '-')}</span></div>
                <div><strong>藥品名稱：</strong>${API.escapeHtml(cleanName)}</div>
                <div><strong>預設狀態：</strong><span class="badge bg-success">可用</span>（自動寫入啟用時間）</div>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '確認新增',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545'
    });

    if (!confirmRes.isConfirmed) return;

    isAddingCtrlDrug = true;
    try {
        await API.post("createCtrlDrug", {
            price_code: cleanPrice,
            inv_code: cleanInv,
            drug_name: cleanName,
            sort_order: parseInt(sort_order ?? 999, 10),
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
        await Swal.fire({ icon: 'success', title: '建檔成功', timer: 1200, showConfirmButton: false });
    } catch (err) {
        if ((err.message || '').includes('已建檔過') || (err.message || '').includes('409')) {
            await Swal.fire({ icon: 'warning', title: '已建檔過', text: err.message });
        } else {
            await Swal.fire('建檔失敗', err.message || '無法新增管制藥', 'error');
        }
    } finally {
        isAddingCtrlDrug = false;
    }
}

async function reloadCtrlDrugsAll() {
    const data = await API.get("getCtrlDrugs");
    const payload = Array.isArray(data) ? { drugs: data, allBarcodes: [] } : (data || {});
    window.allCtrlDrugsDB = payload.drugs || [];
    window.allCtrlBarcodesDB = payload.allBarcodes || [];
    window.ctrlDrugDB = window.allCtrlDrugsDB.filter(d => d.status === '可用' || d.status === '啟用');
    window.renderCtrlListSetupTable();
}

window.applyCustomCtrlSortOrder = function(invCode, rawOrder) {
    const tbody = document.getElementById('ctrlSetupTableBody');
    if (!tbody) return;
    const rows = Array.from(tbody.querySelectorAll('tr[data-inv-code]'));
    const targetRow = rows.find(r => r.dataset.invCode === invCode);
    if (!targetRow) return;

    const others = rows.filter(r => r !== targetRow);
    let desiredPos = parseInt(rawOrder, 10);
    if (isNaN(desiredPos) || desiredPos < 1) desiredPos = 1;
    if (desiredPos > rows.length) desiredPos = rows.length;

    const insertIdx = desiredPos - 1;
    if (insertIdx >= others.length) {
        tbody.appendChild(targetRow);
    } else {
        tbody.insertBefore(targetRow, others[insertIdx]);
    }
    refreshCtrlRowOrderInputs(tbody);
};

function refreshCtrlRowOrderInputs(tbody) {
    Array.from(tbody.querySelectorAll('tr[data-inv-code]')).forEach((tr, i) => {
        const input = tr.querySelector('.ctrl-order-input');
        if (input) input.value = i + 1;
    });
}

window.renderCtrlListSetupTable = function() {
    removeExtraNewCtrlDrugBtn();
    ensureSaveCtrlOrderButton();
    const tbody = document.getElementById('ctrlSetupTableBody');
    if (!tbody) return;
    const list = window.allCtrlDrugsDB || [];

    tbody.innerHTML = list.map((d, idx) => {
        const statusVal = (d.status === '關檔' || d.status === '停用') ? '關檔' : '可用';
        const verCount = Array.isArray(d.versions) ? d.versions.length : 0;
        const imgCount = Array.isArray(d.images) ? d.images.length : (d.image_url ? 1 : 0);
        const barcodes = Array.isArray(d.barcodes) ? d.barcodes : [];
        const updater = d.updated_by_name ? `${d.updated_by_name} (${d.updated_by_id || ''})` : '-';

        const barcodeBadgesHtml = barcodes.length
            ? barcodes.map(b => `<span class="badge bg-light text-dark border font-monospace me-1 mb-1">${API.escapeHtml(b.barcode)}</span>`).join('')
            : '<span class="text-muted small">無條碼</span>';

        const safeInvJs = escapeJsSingleQuote(d.inv_code);
        const safeSortOrder = Number(d.sort_order ?? (idx + 1)) || (idx + 1);

        return `
            <tr draggable="true" data-inv-code="${API.escapeHtml(d.inv_code)}" class="${statusVal === '關檔' ? 'table-secondary text-muted' : ''}">
                <td class="fw-bold font-monospace">${API.escapeHtml(d.inv_code)}</td>
                <td class="font-monospace">${API.escapeHtml(d.price_code || '-')}</td>
                <td class="text-start fw-bold">
                    ${d.image_url ? `<img src="${API.escapeHtml(d.image_url)}" alt="圖" style="width:28px;height:28px;object-fit:cover;border-radius:4px;" class="me-1 border">` : ''}
                    ${API.escapeHtml(d.drug_name)}
                </td>
                <td>
                    <div class="d-flex align-items-center justify-content-center gap-1">
                        <span class="text-secondary fw-bold" style="cursor:grab;" title="拖拉調整順序">☰</span>
                        <input type="number" min="1" class="form-control form-control-sm text-center ctrl-order-input"
                            style="width:58px;"
                            value="${safeSortOrder}"
                            onchange="applyCustomCtrlSortOrder('${safeInvJs}', this.value)">
                    </div>
                </td>
                <td>
                    <select class="form-select form-select-sm"
                        onchange="updateCtrlMetaRow('${safeInvJs}', ${safeSortOrder}, this.value)">
                        <option value="可用" ${statusVal === '可用' ? 'selected' : ''}>可用</option>
                        <option value="關檔" ${statusVal === '關檔' ? 'selected' : ''}>關檔</option>
                    </select>
                </td>
                <td class="small text-start font-monospace">
                    <div>啟用：${API.escapeHtml(d.enabled_at || '-')}</div>
                    <div>關檔：${API.escapeHtml(d.disabled_at || '-')}</div>
                </td>
                <td class="small text-start">
                    <div class="font-monospace">${API.escapeHtml(d.updated_at || '-')}</div>
                    <div>${API.escapeHtml(updater)}</div>
                </td>
                <td class="text-start">${barcodeBadgesHtml}</td>
                <td>
                    <div class="d-flex flex-wrap gap-1 justify-content-center">
                        <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" style="font-size:0.75rem;"
                            onclick="openCtrlDrugNameVersionModal('${safeInvJs}')">
                            📝 藥名版本 (${verCount})
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" style="font-size:0.75rem;"
                            onclick="openCtrlDrugImageVersionModal('${safeInvJs}')">
                            🖼️ 圖片版本 (${imgCount})
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" style="font-size:0.75rem;"
                            onclick="openCtrlDrugBarcodesModal('${safeInvJs}')">
                            🏷️ 多組條碼 (${barcodes.length})
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('') || '<tr><td colspan="9" class="text-muted py-4">尚無管制藥清單資料</td></tr>';

    bindCtrlDragAndDrop(tbody);
};

function bindCtrlDragAndDrop(tbody) {
    const rows = tbody.querySelectorAll('tr[draggable="true"]');
    rows.forEach((row) => {
        row.addEventListener('dragstart', () => {
            draggedCtrlRow = row;
            row.classList.add('table-active');
        });
        row.addEventListener('dragend', () => {
            row.classList.remove('table-active');
            draggedCtrlRow = null;
            refreshCtrlRowOrderInputs(tbody);
        });
        row.addEventListener('dragover', (e) => {
            e.preventDefault();
            if (!draggedCtrlRow || draggedCtrlRow === row) return;
            const rect = row.getBoundingClientRect();
            const next = (e.clientY - rect.top) / (rect.bottom - rect.top) > 0.5;
            tbody.insertBefore(draggedCtrlRow, next ? row.nextSibling : row);
            refreshCtrlRowOrderInputs(tbody);
        });
    });
}

window.updateCtrlMetaRow = async function(invCode, sortOrder, status) {
    if (isUpdatingCtrlMeta) return;
    const target = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!target) return;
    isUpdatingCtrlMeta = true;
    try {
        await API.post("updateCtrlDrugMeta", {
            inv_code: target.inv_code,
            sort_order: parseInt(sortOrder, 10) || 999,
            status,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
    } catch (err) {
        await Swal.fire('更新失敗', err.message || '無法更新管制藥狀態', 'error');
    } finally {
        isUpdatingCtrlMeta = false;
    }
};

window.openCtrlDrugNameVersionModal = async function(invCode) {
    const item = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!item) return;

    const masterDrug = (window.realDrugDB || []).find(
        m => m.inv_code === item.inv_code || (item.price_code && m.price_code === item.price_code)
    );
    const masterName = masterDrug?.drug_name || item.drug_name;

    const vers = Array.isArray(item.versions) ? item.versions : [];
    const verEntries = vers.length
        ? vers.map(v => ({ id: v.id || 0, drug_name: v.drug_name }))
        : Array.from(new Set([item.drug_name].filter(Boolean))).map((n, i) => ({ id: -(i + 1), drug_name: n }));

    if (item.drug_name && !verEntries.some(e => e.drug_name === item.drug_name)) {
        verEntries.unshift({ id: 0, drug_name: item.drug_name });
    }

    const verRowsHtml = verEntries.length
        ? verEntries.map((v, idx) => {
            const isCurrent = v.drug_name === item.drug_name;
            return `
                <div class="d-flex align-items-center justify-content-between p-2 mb-1 border rounded ${isCurrent ? 'bg-danger bg-opacity-10 border-danger' : 'bg-white'} gap-2">
                    <div class="form-check mb-0 text-start flex-grow-1">
                        <input class="form-check-input" type="radio" name="verNameChoice" id="verNameOpt_${idx}" value="${API.escapeHtml(v.drug_name)}" ${isCurrent ? 'checked' : ''}>
                        <label class="form-check-label small fw-bold" for="verNameOpt_${idx}" style="cursor:pointer;">
                            ${API.escapeHtml(v.drug_name)} ${isCurrent ? '<span class="badge bg-danger ms-1">目前顯示</span>' : ''}
                        </label>
                    </div>
                    <div class="btn-group btn-group-sm">
                        <button type="button" class="btn btn-outline-primary edit-ver-btn" data-ver-id="${API.escapeHtml(String(v.id))}" data-ver-name="${API.escapeHtml(v.drug_name)}">編輯</button>
                        <button type="button" class="btn btn-outline-danger del-ver-btn" data-ver-id="${API.escapeHtml(String(v.id))}" data-ver-name="${API.escapeHtml(v.drug_name)}">刪除</button>
                    </div>
                </div>
            `;
        }).join('')
        : '<div class="text-muted small py-2">尚無藥名版本</div>';

    const res = await Swal.fire({
        title: `📝 藥名版本管理（${API.escapeHtml(item.inv_code)}）`,
        html: `
            <div class="text-start">
                <div class="p-2 mb-3 bg-light border rounded small">
                    <div class="mb-1"><strong>藥品主檔名稱：</strong><span class="text-primary">${API.escapeHtml(masterName)}</span></div>
                    <label class="form-label small fw-bold mb-1">新增／更新藥名版本：</label>
                    <div class="input-group input-group-sm">
                        <input type="text" id="newVerDrugNameInput" class="form-control" value="${API.escapeHtml(masterName)}">
                        <button type="button" class="btn btn-primary fw-bold" id="saveNewVerBtn">存成新版本並顯示</button>
                    </div>
                    <div class="text-muted mt-1" style="font-size:0.75rem;">※ 若名稱不同會存成新版本並設為目前顯示；歷史紀錄仍保留當時藥名。</div>
                </div>
                <div class="small fw-bold mb-1">選擇顯示版本／編輯／刪除：</div>
                <div style="max-height:220px;overflow-y:auto;">${verRowsHtml}</div>
            </div>
        `,
        width: '620px',
        showCancelButton: true,
        confirmButtonText: '套用選定顯示版本',
        cancelButtonText: '關閉',
        didOpen: () => {
            document.getElementById('saveNewVerBtn')?.addEventListener('click', async () => {
                const candidate = (document.getElementById('newVerDrugNameInput')?.value || '').trim();
                if (!candidate) {
                    await Swal.fire('提醒', '藥品名稱不可為空', 'warning');
                    return;
                }
                try {
                    await API.post("saveCtrlDrugNameVersion", {
                        inv_code: item.inv_code,
                        drug_name: candidate,
                        save_as_new_version: true,
                        operator_id: window.currentUser?.empId || "",
                        operator_name: window.currentUser?.name || ""
                    });
                    await reloadCtrlDrugsAll();
                    Swal.close();
                    await window.openCtrlDrugNameVersionModal(item.inv_code);
                } catch (err) {
                    await Swal.fire('操作失敗', err.message || '無法儲存藥名版本', 'error');
                }
            });

            document.querySelectorAll('.edit-ver-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const verId = btn.getAttribute('data-ver-id');
                    const oldName = btn.getAttribute('data-ver-name') || '';
                    const editAsk = await Swal.fire({
                        title: '✏️ 編輯藥名版本',
                        input: 'text',
                        inputValue: oldName,
                        showCancelButton: true,
                        confirmButtonText: '儲存',
                        cancelButtonText: '取消',
                        inputValidator: (v) => (!v || !v.trim()) ? '藥品名稱不可為空' : null
                    });
                    if (!editAsk.isConfirmed || !editAsk.value) return;

                    try {
                        await API.post("manageCtrlDrugNameVersion", {
                            sub_mode: "edit",
                            inv_code: item.inv_code,
                            version_id: verId,
                            drug_name: editAsk.value.trim(),
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugNameVersionModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('編輯失敗', err.message || '無法編輯藥名版本', 'error');
                    }
                });
            });

            document.querySelectorAll('.del-ver-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const verId = btn.getAttribute('data-ver-id');
                    const verName = btn.getAttribute('data-ver-name') || '';
                    const delAsk = await Swal.fire({
                        icon: 'warning',
                        title: '確認刪除此藥名版本？',
                        text: verName,
                        showCancelButton: true,
                        confirmButtonText: '確認刪除',
                        cancelButtonText: '取消',
                        confirmButtonColor: '#dc3545'
                    });
                    if (!delAsk.isConfirmed) return;

                    try {
                        await API.post("manageCtrlDrugNameVersion", {
                            sub_mode: "delete",
                            inv_code: item.inv_code,
                            version_id: verId,
                            drug_name: verName,
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugNameVersionModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('刪除失敗', err.message || '無法刪除藥名版本', 'error');
                    }
                });
            });
        },
        preConfirm: () => {
            const checked = document.querySelector('input[name="verNameChoice"]:checked');
            return checked ? checked.value : null;
        }
    });

    if (!res.isConfirmed || !res.value) return;
    try {
        await API.post("manageCtrlDrugNameVersion", {
            sub_mode: "select",
            inv_code: item.inv_code,
            drug_name: res.value,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
        await Swal.fire({ icon: 'success', title: '已切換顯示藥名版本', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('切換失敗', err.message || '無法切換顯示藥名版本', 'error');
    }
};

window.openCtrlDrugImageVersionModal = async function(invCode) {
    const item = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!item) return;

    let selectedBase64 = "";
    let selectedMime = "image/jpeg";
    const imgs = Array.isArray(item.images) ? item.images : [];

    const imgListHtml = imgs.length
        ? imgs.map((im, idx) => {
            const isCurrent = im.image_url === item.image_url;
            return `
                <div class="d-flex align-items-center justify-content-between p-2 mb-2 border rounded ${isCurrent ? 'border-primary bg-primary bg-opacity-10' : 'bg-white'} gap-2">
                    <div class="d-flex align-items-center gap-2 text-start">
                        <img src="${API.escapeHtml(im.image_url)}" style="width:44px;height:44px;object-fit:cover;border-radius:4px;" class="border">
                        <div class="small">
                            <div class="fw-bold">${API.escapeHtml(im.version_note || `圖片版本 #${idx + 1}`)} ${isCurrent ? '<span class="badge bg-primary">目前顯示</span>' : ''}</div>
                            <div class="text-muted font-monospace" style="font-size:0.72rem;">${API.escapeHtml(im.created_at || '')} ${im.created_by_name ? '· ' + API.escapeHtml(im.created_by_name) : ''}</div>
                        </div>
                    </div>
                    <div class="btn-group btn-group-sm">
                        <button type="button" class="btn btn-outline-primary select-img-ver-btn" data-img-url="${API.escapeHtml(im.image_url)}">顯示此版</button>
                        ${im.id ? `<button type="button" class="btn btn-outline-secondary edit-img-ver-btn" data-img-id="${API.escapeHtml(String(im.id))}" data-note="${API.escapeHtml(im.version_note || '')}">編輯</button>` : ''}
                        ${im.id ? `<button type="button" class="btn btn-outline-danger del-img-ver-btn" data-img-id="${API.escapeHtml(String(im.id))}" data-img-url="${API.escapeHtml(im.image_url)}" data-key="${API.escapeHtml(im.object_key || '')}">刪除</button>` : ''}
                    </div>
                </div>
            `;
        }).join('')
        : '<div class="text-muted small py-2">尚無圖片版本</div>';

    await Swal.fire({
        title: `🖼️ 圖片版本管理（${API.escapeHtml(item.inv_code)}）`,
        html: `
            <div class="text-start">
                <div class="p-2 mb-3 bg-light border rounded small">
                    <label class="form-label small fw-bold mb-1">上傳新圖片至 R2（建立新版本）</label>
                    <input type="file" id="modalImgFileInput" accept="image/*" class="form-control form-control-sm mb-2">
                    <input type="text" id="modalImgNoteInput" class="form-control form-control-sm mb-2" placeholder="圖片版本備註（選填，如：新包裝、盒裝）">
                    <button type="button" class="btn btn-sm btn-success fw-bold w-100" id="modalUploadImgBtn">⬆️ 上傳並設為目前圖片</button>
                </div>
                <div class="small fw-bold mb-1">既有圖片版本（選擇顯示／編輯／刪除）：</div>
                <div style="max-height:230px;overflow-y:auto;">${imgListHtml}</div>
            </div>
        `,
        width: '620px',
        showConfirmButton: false,
        showCancelButton: true,
        cancelButtonText: '關閉',
        didOpen: () => {
            document.getElementById('modalImgFileInput')?.addEventListener('change', async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 5 * 1024 * 1024) {
                    await Swal.fire('提醒', '圖片檔案不可超過 5MB', 'warning');
                    e.target.value = '';
                    selectedBase64 = '';
                    return;
                }
                selectedMime = file.type || "image/jpeg";
                const reader = new FileReader();
                reader.onload = () => {
                    const str = String(reader.result || "");
                    const parts = str.split(",");
                    selectedBase64 = parts.length > 1 ? parts[1] : str;
                };
                reader.readAsDataURL(file);
            });

            document.getElementById('modalUploadImgBtn')?.addEventListener('click', async () => {
                if (!selectedBase64) {
                    await Swal.fire('提醒', '請先選擇圖片檔案', 'warning');
                    return;
                }
                const note = (document.getElementById('modalImgNoteInput')?.value || '').trim();
                try {
                    await API.post("updateCtrlDrugImage", {
                        inv_code: item.inv_code,
                        image_base64: selectedBase64,
                        mime_type: selectedMime,
                        version_note: note,
                        operator_id: window.currentUser?.empId || "",
                        operator_name: window.currentUser?.name || ""
                    });
                    await reloadCtrlDrugsAll();
                    Swal.close();
                    await window.openCtrlDrugImageVersionModal(item.inv_code);
                } catch (err) {
                    await Swal.fire('上傳失敗', err.message || '無法上傳圖片', 'error');
                }
            });

            document.querySelectorAll('.select-img-ver-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const url = btn.getAttribute('data-img-url');
                    if (!url) return;
                    try {
                        await API.post("manageCtrlDrugImageVersion", {
                            sub_mode: "select",
                            inv_code: item.inv_code,
                            image_url: url,
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugImageVersionModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('切換失敗', err.message || '無法切換圖片版本', 'error');
                    }
                });
            });

            document.querySelectorAll('.edit-img-ver-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const imgId = btn.getAttribute('data-img-id');
                    const oldNote = btn.getAttribute('data-note') || '';
                    const editAsk = await Swal.fire({
                        title: '✏️ 編輯圖片版本備註',
                        input: 'text',
                        inputValue: oldNote,
                        showCancelButton: true,
                        confirmButtonText: '儲存',
                        cancelButtonText: '取消'
                    });
                    if (!editAsk.isConfirmed) return;

                    try {
                        await API.post("manageCtrlDrugImageVersion", {
                            sub_mode: "edit",
                            inv_code: item.inv_code,
                            image_id: imgId,
                            version_note: (editAsk.value || '').trim(),
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugImageVersionModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('編輯失敗', err.message || '無法更新備註', 'error');
                    }
                });
            });

            document.querySelectorAll('.del-img-ver-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const imgId = btn.getAttribute('data-img-id');
                    const imgUrl = btn.getAttribute('data-img-url') || '';
                    const objKey = btn.getAttribute('data-key') || '';
                    const delAsk = await Swal.fire({
                        icon: 'warning',
                        title: '確認刪除此圖片版本？',
                        showCancelButton: true,
                        confirmButtonText: '確認刪除',
                        cancelButtonText: '取消',
                        confirmButtonColor: '#dc3545'
                    });
                    if (!delAsk.isConfirmed) return;

                    try {
                        await API.post("manageCtrlDrugImageVersion", {
                            sub_mode: "delete",
                            inv_code: item.inv_code,
                            image_id: imgId,
                            image_url: imgUrl,
                            object_key: objKey,
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugImageVersionModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('刪除失敗', err.message || '無法刪除圖片版本', 'error');
                    }
                });
            });
        }
    });
};

window.openCtrlDrugBarcodesModal = async function(invCode) {
    const item = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!item) return;

    async function checkGlobalBarcodeDuplicate(bcValue, ignoreBarcodeId = null) {
        const clean = (bcValue || '').trim();
        const dupList = (window.allCtrlBarcodesDB || []).filter(
            b => (b.barcode || '').trim() === clean && Number(b.id) !== Number(ignoreBarcodeId || -1)
        );
        if (!dupList.length) return true;

        const usedBy = dupList.map(x => `${x.inv_code} (${x.barcode_note || '無備註'})`).join('、');
        const ask = await Swal.fire({
            icon: 'warning',
            title: '全資料庫已有相同條碼提醒',
            html: `條碼 <strong class="font-monospace">${API.escapeHtml(clean)}</strong> 已存在於資料庫：<br><span class="text-danger small">${API.escapeHtml(usedBy)}</span><br><br>是否仍要儲存此條碼？`,
            showCancelButton: true,
            confirmButtonText: '仍要儲存',
            cancelButtonText: '取消'
        });
        return Boolean(ask.isConfirmed);
    }

    const barcodes = Array.isArray(item.barcodes) ? item.barcodes : [];
    const listHtml = barcodes.length
        ? `<div class="list-group mb-3 text-start" style="max-height:220px;overflow-y:auto;">
            ${barcodes.map(b => `
                <div class="list-group-item d-flex justify-content-between align-items-center gap-2">
                    <div class="small">
                        <div class="fw-bold font-monospace">${API.escapeHtml(b.barcode)}</div>
                        <div class="text-muted">${API.escapeHtml(b.barcode_note || '無說明')}</div>
                    </div>
                    <div class="btn-group btn-group-sm">
                        <button type="button" class="btn btn-outline-primary edit-bc-btn" data-bc-id="${API.escapeHtml(String(b.id))}" data-bc="${API.escapeHtml(b.barcode)}" data-note="${API.escapeHtml(b.barcode_note || '')}">編輯</button>
                        <button type="button" class="btn btn-outline-danger del-bc-btn" data-bc-id="${API.escapeHtml(String(b.id))}" data-bc="${API.escapeHtml(b.barcode)}">刪除</button>
                    </div>
                </div>
            `).join('')}
           </div>`
        : '<div class="text-muted small mb-3">目前尚無條碼</div>';

    await Swal.fire({
        title: `🏷️ 多組藥品條碼（${API.escapeHtml(item.inv_code)}）`,
        html: `
            <div class="text-start">
                <div class="small text-muted mb-2">${API.escapeHtml(item.drug_name)}</div>
                ${listHtml}
                <div class="p-2 bg-light border rounded">
                    <label class="form-label small fw-bold mb-1">新增條碼</label>
                    <input type="text" id="addBcValueInput" class="form-control form-control-sm mb-2" placeholder="輸入或刷入新條碼">
                    <input type="text" id="addBcNoteInput" class="form-control form-control-sm mb-2" placeholder="條碼說明（選填）">
                    <button type="button" class="btn btn-sm btn-primary fw-bold w-100" id="addBcConfirmBtn">➕ 新增條碼</button>
                </div>
            </div>
        `,
        width: '580px',
        showConfirmButton: false,
        showCancelButton: true,
        cancelButtonText: '關閉',
        didOpen: () => {
            document.getElementById('addBcConfirmBtn')?.addEventListener('click', async () => {
                const bcVal = (document.getElementById('addBcValueInput')?.value || '').trim();
                const noteVal = (document.getElementById('addBcNoteInput')?.value || '').trim();
                if (!bcVal) {
                    await Swal.fire('提醒', '請輸入條碼', 'warning');
                    return;
                }
                const ok = await checkGlobalBarcodeDuplicate(bcVal, null);
                if (!ok) return;

                try {
                    await API.post("manageCtrlDrugBarcode", {
                        sub_mode: "add",
                        inv_code: item.inv_code,
                        barcode: bcVal,
                        barcode_note: noteVal,
                        operator_id: window.currentUser?.empId || "",
                        operator_name: window.currentUser?.name || ""
                    });
                    await reloadCtrlDrugsAll();
                    Swal.close();
                    await window.openCtrlDrugBarcodesModal(item.inv_code);
                } catch (err) {
                    await Swal.fire('新增失敗', err.message || '無法新增條碼', 'error');
                }
            });

            document.querySelectorAll('.edit-bc-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const bcId = btn.getAttribute('data-bc-id');
                    const oldBc = btn.getAttribute('data-bc') || '';
                    const oldNote = btn.getAttribute('data-note') || '';

                    const editRes = await Swal.fire({
                        title: '✏️ 編輯條碼',
                        html: `
                            <div class="text-start">
                                <label class="form-label small fw-bold">條碼內容</label>
                                <input type="text" id="editBcInput" class="form-control form-control-sm mb-2" value="${API.escapeHtml(oldBc)}">
                                <label class="form-label small fw-bold">條碼說明</label>
                                <input type="text" id="editBcNoteInput" class="form-control form-control-sm" value="${API.escapeHtml(oldNote)}">
                            </div>
                        `,
                        showCancelButton: true,
                        confirmButtonText: '儲存修改',
                        cancelButtonText: '取消',
                        preConfirm: () => {
                            const v = (document.getElementById('editBcInput')?.value || '').trim();
                            const n = (document.getElementById('editBcNoteInput')?.value || '').trim();
                            if (!v) {
                                Swal.showValidationMessage('條碼不可為空');
                                return false;
                            }
                            return { barcode: v, barcode_note: n };
                        }
                    });
                    if (!editRes.isConfirmed || !editRes.value) return;

                    const ok = await checkGlobalBarcodeDuplicate(editRes.value.barcode, bcId);
                    if (!ok) return;

                    try {
                        await API.post("manageCtrlDrugBarcode", {
                            sub_mode: "edit",
                            inv_code: item.inv_code,
                            barcode_id: bcId,
                            barcode: editRes.value.barcode,
                            barcode_note: editRes.value.barcode_note,
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugBarcodesModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('更新失敗', err.message || '無法更新條碼', 'error');
                    }
                });
            });

            document.querySelectorAll('.del-bc-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const bcId = btn.getAttribute('data-bc-id');
                    const bcVal = btn.getAttribute('data-bc') || '';
                    const delAsk = await Swal.fire({
                        icon: 'warning',
                        title: '確認刪除此條碼？',
                        html: `條碼：<strong class="font-monospace">${API.escapeHtml(bcVal)}</strong>`,
                        showCancelButton: true,
                        confirmButtonText: '確認刪除',
                        cancelButtonText: '取消',
                        confirmButtonColor: '#dc3545'
                    });
                    if (!delAsk.isConfirmed) return;

                    try {
                        await API.post("manageCtrlDrugBarcode", {
                            sub_mode: "delete",
                            inv_code: item.inv_code,
                            barcode_id: bcId,
                            operator_id: window.currentUser?.empId || "",
                            operator_name: window.currentUser?.name || ""
                        });
                        await reloadCtrlDrugsAll();
                        Swal.close();
                        await window.openCtrlDrugBarcodesModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('刪除失敗', err.message || '無法刪除條碼', 'error');
                    }
                });
            });
        }
    });
};
