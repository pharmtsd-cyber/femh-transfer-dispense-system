// js/ctrl_list_setup.js
let draggedCtrlRow = null;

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

            matches.forEach(d => {
                const item = document.createElement('div');
                item.className = 'autocomplete-item p-2 border-bottom';
                item.style.cursor = 'pointer';
                item.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
                item.addEventListener('click', async () => {
                    listDiv.innerHTML = '';
                    searchInput.value = '';
                    await tryAddCtrlDrugWithCheck({
                        price_code: d.price_code,
                        inv_code: d.inv_code,
                        drug_name: d.drug_name,
                        sort_order: 999
                    });
                });
                listDiv.appendChild(item);
            });
        });

        document.addEventListener('click', (e) => {
            if (e.target !== searchInput && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
            }
        });
    }
}

async function tryAddCtrlDrugWithCheck({ price_code, inv_code, drug_name, sort_order }) {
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
                            value="${d.sort_order ?? (idx + 1)}"
                            onchange="applyCustomCtrlSortOrder('${API.escapeHtml(d.inv_code)}', this.value)">
                    </div>
                </td>
                <td>
                    <select class="form-select form-select-sm"
                        onchange="updateCtrlMetaRow('${API.escapeHtml(d.inv_code)}', ${d.sort_order ?? (idx + 1)}, this.value)">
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
                            onclick="openCtrlDrugNameVersionModal('${API.escapeHtml(d.inv_code)}')">
                            📝 藥名版本 (${verCount})
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" style="font-size:0.75rem;"
                            onclick="openCtrlDrugImageVersionModal('${API.escapeHtml(d.inv_code)}')">
                            🖼️ 圖片版本 (${imgCount})
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" style="font-size:0.75rem;"
                            onclick="openCtrlDrugBarcodesModal('${API.escapeHtml(d.inv_code)}')">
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
    const target = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!target) return;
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
                        <button type="button" class="btn btn-outline-primary edit-ver-btn" data-ver-id="${v.id}" data-ver-name="${API.escapeHtml(v.drug_name)}">編輯</button>
                        <button type="button" class="btn btn-outline-danger del-ver-btn" data-ver-id="${v.id}" data-ver-name="${API.escapeHtml(v.drug_name)}">刪除</button>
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
                        ${im.id ? `<button type="button" class="btn btn-outline-secondary edit-img-ver-btn" data-img-id="${im.id}" data-note="${API.escapeHtml(im.version_note || '')}">編輯</button>` : ''}
                        ${im.id ? `<button type="button" class="btn btn-outline-danger del-img-ver-btn" data-img-id="${im.id}" data-img-url="${API.escapeHtml(im.image_url)}" data-key="${API.escapeHtml(im.object_key || '')}">刪除</button>` : ''}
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
                        <button type="button" class="btn btn-outline-primary edit-bc-btn" data-bc-id="${b.id}" data-bc="${API.escapeHtml(b.barcode)}" data-note="${API.escapeHtml(b.barcode_note || '')}">編輯</button>
                        <button type="button" class="btn btn-outline-danger del-bc-btn" data-bc-id="${b.id}" data-bc="${API.escapeHtml(b.barcode)}">刪除</button>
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
                        await window.openCtrlDrugBarcodesModal(item.inv_code);
                    } catch (err) {
                        await Swal.fire('刪除失敗', err.message || '無法刪除條碼', 'error');
                    }
                });
            });
        }
    });
};
```[cite: 3]

---

### 2. 完整 `js/unit_setup.js`

```javascript
// js/unit_setup.js
let allTransferUnitsCache = [];
let allCategoriesCache = [];
let draggedUnitRow = null;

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
            const catInput = document.getElementById('newCategoryName');
            const catName = (catInput?.value || '').trim();
            if (!catName) {
                await Swal.fire('提醒', '請輸入類別名稱', 'warning');
                return;
            }
            const maxSort = allCategoriesCache.reduce((m, c) => Math.max(m, parseInt(c.sort_order || 0, 10)), 0);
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
            }
        });
    }

    const addUnitBtn = document.getElementById('addUnitBtn');
    if (addUnitBtn && addUnitBtn.dataset.bound !== '1') {
        addUnitBtn.dataset.bound = '1';
        addUnitBtn.addEventListener('click', async () => {
            const nameInput = document.getElementById('newUnitName');
            const unit_name = (nameInput?.value || '').trim();
            const unit_category = document.getElementById('newUnitCategory')?.value || '藥學部';
            if (!unit_name) {
                await Swal.fire('提醒', '請輸入單位名稱', 'warning');
                return;
            }
            const maxSort = allTransferUnitsCache.reduce((max, u) => Math.max(max, parseInt(u.sort_order || 0, 10)), 0);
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
            }
        });
    }

    const saveOrderBtn = document.getElementById('saveUnitOrderBtn');
    if (saveOrderBtn && saveOrderBtn.dataset.bound !== '1') {
        saveOrderBtn.dataset.bound = '1';
        saveOrderBtn.addEventListener('click', async () => {
            const rows = Array.from(document.querySelectorAll('#unitActiveGroupsContainer tr[data-unit-id]'));
            const items = rows.map((tr, idx) => ({
                id: parseInt(tr.dataset.unitId, 10),
                sort_order: idx + 1
            }));
            if (!items.length) {
                await Swal.fire('提醒', '目前沒有可儲存排序的啟用單位', 'info');
                return;
            }
            try {
                await API.post("reorderTransferUnits", { items });
                await refreshTransferUnitsAll();
                await Swal.fire({ icon: 'success', title: '單位排序已儲存', timer: 1200, showConfirmButton: false });
            } catch (err) {
                await Swal.fire('儲存排序失敗', err.message || '無法儲存排序', 'error');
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
    tbody.innerHTML = allCategoriesCache.map(cat => `
        <tr class="${cat.status !== '啟用' ? 'table-light text-muted' : ''}">
            <td>${cat.sort_order}</td>
            <td><span class="badge px-3 py-1" style="${getCategoryBadgeStyle(cat.category_name)}">${API.escapeHtml(cat.category_name)}</span></td>
            <td><span class="badge ${cat.status === '啟用' ? 'bg-success' : 'bg-secondary'}">${API.escapeHtml(cat.status)}</span></td>
            <td>
                <button class="btn btn-sm btn-outline-primary me-1" onclick="editUnitCategory(${cat.id})">✏️ 修改名稱</button>
                <button class="btn btn-sm ${cat.status === '啟用' ? 'btn-outline-warning text-dark' : 'btn-outline-success'}" onclick="toggleUnitCategoryStatus(${cat.id}, '${cat.status === '啟用' ? '停用' : '啟用'}')">
                    ${cat.status === '啟用' ? '停用' : '啟用'}
                </button>
            </td>
        </tr>
    `).join('') || '<tr><td colspan="4" class="text-muted py-2">尚無單位類別</td></tr>';
}

window.editUnitCategory = async function(id) {
    const cat = allCategoriesCache.find(c => c.id === id);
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
    const cat = allCategoriesCache.find(c => c.id === id);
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
    await refreshCategoriesAndSelects();
    allTransferUnitsCache = await API.get("getTransferUnits", { includeInactive: "1" });
    renderUnitSetupTables();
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

    const sortFn = (a, b) => (parseInt(a.sort_order || 999, 10) - parseInt(b.sort_order || 999, 10)) || (a.id - b.id);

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
                        ${list.map(u => `
                            <tr class="table-light text-muted">
                                <td>${API.escapeHtml(u.unit_name)}</td>
                                <td style="width: 14%;"><span class="badge bg-secondary">停用</span></td>
                                <td style="width: 22%;">
                                    <button class="btn btn-sm btn-outline-primary me-1" onclick="editTransferUnit(${u.id})">✏️ 編輯</button>
                                    <button class="btn btn-sm btn-outline-success" onclick="toggleTransferUnitStatus(${u.id}, '啟用')">啟用</button>
                                </td>
                            </tr>
                        `).join('')}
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
                        ${list.map(u => `
                            <tr draggable="true" data-unit-id="${u.id}" style="cursor: grab;">
                                <td class="text-secondary fw-bold" title="拖拉調整順序">☰</td>
                                <td class="fw-bold text-start">${API.escapeHtml(u.unit_name)}</td>
                                <td><span class="badge bg-success">啟用</span></td>
                                <td>
                                    <button class="btn btn-sm btn-outline-primary me-1" onclick="editTransferUnit(${u.id})">✏️ 編輯</button>
                                    <button class="btn btn-sm btn-outline-warning text-dark" onclick="toggleTransferUnitStatus(${u.id}, '停用')">停用</button>
                                </td>
                            </tr>
                        `).join('')}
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
    const unit = allTransferUnitsCache.find(u => u.id === id);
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
        await Swal.fire('狀態更新失敗', err.message || '無法更新單位狀態', 'error');
    }
};
```[cite: 4]

### 3. `js/ctrl_key_handover.js` 核對說明

`js/ctrl_key_handover.js` 與 `index.html` 的 `#keyHandoverOpdBody`、`#keyHandoverIpdBody`（各 9 欄）、日期查詢元件與急診鑰匙交接／鎖定狀態評估已全部吻合，可直接沿用[cite: 2]。

*Verification:* 覆蓋 `js/ctrl_list_setup.js` 與 `js/unit_setup.js` 並按 `Ctrl + F5` 重新整理後，管制藥清單建置與調撥單位維護的彈窗驗證與錯誤提示皆會正常跳出。

<FollowUp label="需要我幫你把剩下未貼出的 js/modules_extra.js、js/void_tx_modal.js 或 js/transfer_history.js 也一起核對嗎？" query="我把剩下的 JS 檔案貼上來，請幫我一起檢查 ID 與欄位數。"/>
