// js/ctrl_list_setup.js
window.initCtrlListSetupModule = function() {
    bindCtrlListSetupSearch();
    window.renderCtrlListSetupTable();
};

function bindCtrlListSetupSearch() {
    const searchInput = document.getElementById('ctrlSetupSearch');
    const listDiv = document.getElementById('ctrl-setup-autocomplete');
    if (!searchInput || !listDiv || searchInput.dataset.bound === '1') return;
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
            listDiv.innerHTML = '<div class="text-muted small">查無符合的藥品主檔</div>';
            return;
        }

        matches.forEach(d => {
            const item = document.createElement('div');
            item.innerHTML = `<strong>${API.escapeHtml(d.inv_code)}</strong> (${API.escapeHtml(d.price_code)}) - ${API.escapeHtml(d.drug_name)}`;
            item.addEventListener('click', async () => {
                listDiv.innerHTML = '';
                searchInput.value = '';

                const exists = (window.allCtrlDrugsDB || []).find(x => x.inv_code === d.inv_code);
                if (exists) {
                    await Swal.fire('提醒', `藥品代碼 ${d.inv_code} 已在管制藥清單中`, 'info');
                    return;
                }

                const confirmRes = await Swal.fire({
                    icon: 'question',
                    title: '確認加入管制藥清單？',
                    html: `
                        <div class="text-start p-3 bg-light border rounded" style="font-size: 0.95rem; line-height: 1.7;">
                            <div><strong>藥品代碼：</strong><span class="font-monospace fw-bold">${API.escapeHtml(d.inv_code)}</span></div>
                            <div><strong>批價代碼：</strong><span class="font-monospace">${API.escapeHtml(d.price_code)}</span></div>
                            <div><strong>藥品名稱：</strong>${API.escapeHtml(d.drug_name)}</div>
                            <div><strong>預設藥檔狀態：</strong><span class="badge bg-success">可用</span>（自動寫入啟用時間）</div>
                        </div>
                    `,
                    showCancelButton: true,
                    confirmButtonText: '確認加入',
                    cancelButtonText: '取消',
                    confirmButtonColor: '#dc3545'
                });
                if (!confirmRes.isConfirmed) return;

                try {
                    await API.post("saveCtrlDrug", {
                        price_code: d.price_code,
                        inv_code: d.inv_code,
                        drug_name: d.drug_name,
                        sort_order: 999,
                        status: "可用",
                        operator_id: window.currentUser?.empId || "",
                        operator_name: window.currentUser?.name || ""
                    });
                    await reloadCtrlDrugsAll();
                    await Swal.fire({ icon: 'success', title: '已加入管制藥清單（狀態：可用）', timer: 1200, showConfirmButton: false });
                } catch (err) {
                    await Swal.fire('加入失敗', err.message, 'error');
                }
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

async function reloadCtrlDrugsAll() {
    window.allCtrlDrugsDB = await API.get("getCtrlDrugs");
    window.ctrlDrugDB = (window.allCtrlDrugsDB || []).filter(x => x.status === '可用');
    window.renderCtrlListSetupTable();
}

window.renderCtrlListSetupTable = function() {
    const tbody = document.getElementById('ctrlSetupTableBody');
    if (!tbody) return;
    const list = window.allCtrlDrugsDB || [];

    tbody.innerHTML = list.map(d => {
        const statusVal = d.status === '關檔' ? '關檔' : '可用';
        const bcCount = Array.isArray(d.barcodes) ? d.barcodes.length : 0;
        const updater = d.updated_by_name ? `${d.updated_by_name} (${d.updated_by_id || ''})` : '-';

        return `
            <tr class="${statusVal === '關檔' ? 'table-secondary text-muted' : ''}">
                <td class="fw-bold font-monospace">${API.escapeHtml(d.inv_code)}</td>
                <td class="font-monospace">${API.escapeHtml(d.price_code)}</td>
                <td class="text-start fw-bold">${API.escapeHtml(d.drug_name)}</td>
                <td>
                    <input type="number" class="form-control form-control-sm text-center" style="width:65px;margin:auto"
                        value="${d.sort_order}"
                        onchange="updateCtrlDrugMeta('${API.escapeHtml(d.inv_code)}', this.value, '${statusVal}')">
                </td>
                <td>
                    <select class="form-select form-select-sm"
                        onchange="updateCtrlDrugMeta('${API.escapeHtml(d.inv_code)}', ${d.sort_order}, this.value)">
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
                <td>
                    ${d.image_url ? `<img src="${API.escapeHtml(d.image_url)}" alt="藥品圖" style="width:36px;height:36px;object-fit:cover;border-radius:4px;cursor:pointer;" class="border mb-1 d-block mx-auto" onclick="openCtrlDrugImageModal('${API.escapeHtml(d.inv_code)}')">` : ''}
                    <button class="btn btn-sm btn-outline-secondary py-0 px-2" style="font-size:0.75rem;" onclick="openCtrlDrugImageModal('${API.escapeHtml(d.inv_code)}')">
                        ${d.image_url ? '更換圖' : '上傳圖'}
                    </button>
                </td>
                <td>
                    <div class="d-flex flex-column gap-1">
                        <button class="btn btn-sm btn-outline-primary py-0" style="font-size:0.75rem;" onclick="openCtrlDrugBarcodesModal('${API.escapeHtml(d.inv_code)}')">
                            🏷️ 多條碼 (${bcCount})
                        </button>
                        <button class="btn btn-sm btn-outline-danger py-0" style="font-size:0.75rem;" onclick="openCtrlDrugVersionModal('${API.escapeHtml(d.inv_code)}')">
                            🔀 藥名版本
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('') || '<tr><td colspan="9" class="text-muted py-4">尚無管制藥清單資料</td></tr>';
};

window.updateCtrlDrugMeta = async function(invCode, sortOrder, status) {
    const target = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!target) return;
    try {
        await API.post("saveCtrlDrug", {
            price_code: target.price_code,
            inv_code: target.inv_code,
            drug_name: target.drug_name,
            sort_order: parseInt(sortOrder, 10) || 999,
            status,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
    } catch (err) {
        await Swal.fire('更新失敗', err.message, 'error');
    }
};

window.openCtrlDrugImageModal = async function(invCode) {
    const item = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!item) return;

    let selectedBase64 = "";
    let selectedMime = "image/jpeg";
    const currentImgUrl = item.image_url || "";

    const res = await Swal.fire({
        title: `🖼️ 上傳藥品圖片至 R2（${API.escapeHtml(item.inv_code)}）`,
        html: `
            <div class="text-start">
                <div class="mb-2 small text-muted">${API.escapeHtml(item.drug_name)}</div>
                <input type="file" id="ctrlDrugImgFile" accept="image/*" class="form-control form-control-sm mb-2">
                <div class="text-center border rounded p-2 bg-light">
                    <img id="ctrlDrugImgPreview" src="${currentImgUrl ? API.escapeHtml(currentImgUrl) : ''}" style="max-height:200px;max-width:100%;${currentImgUrl ? '' : 'display:none;'}">
                    <div id="ctrlDrugImgEmpty" class="text-muted small py-3" style="${currentImgUrl ? 'display:none;' : ''}">尚未上傳圖片</div>
                </div>
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '上傳至 R2',
        cancelButtonText: '取消',
        didOpen: () => {
            const fileInput = document.getElementById('ctrlDrugImgFile');
            fileInput?.addEventListener('change', (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 5 * 1024 * 1024) {
                    Swal.showValidationMessage('圖片檔案不可超過 5MB');
                    return;
                }
                selectedMime = file.type || "image/jpeg";
                const reader = new FileReader();
                reader.onload = () => {
                    const resultStr = String(reader.result || "");
                    const parts = resultStr.split(",");
                    selectedBase64 = parts.length > 1 ? parts[1] : resultStr;

                    const img = document.getElementById('ctrlDrugImgPreview');
                    const empty = document.getElementById('ctrlDrugImgEmpty');
                    if (img) { img.src = resultStr; img.style.display = 'inline-block'; }
                    if (empty) empty.style.display = 'none';
                };
                reader.readAsDataURL(file);
            });
        },
        preConfirm: () => {
            if (!selectedBase64) {
                Swal.showValidationMessage('請先選擇要上傳的圖片檔案');
                return false;
            }
            return { image_base64: selectedBase64, mime_type: selectedMime };
        }
    });

    if (!res.isConfirmed || !res.value) return;

    try {
        await API.post("updateCtrlDrugImage", {
            inv_code: item.inv_code,
            image_base64: res.value.image_base64,
            mime_type: res.value.mime_type,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
        await Swal.fire({ icon: 'success', title: '已上傳至 R2', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('上傳失敗', err.message, 'error');
    }
};

window.openCtrlDrugBarcodesModal = async function(invCode) {
    const item = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!item) return;
    const barcodes = Array.isArray(item.barcodes) ? item.barcodes : [];

    const listHtml = barcodes.length
        ? `<ul class="list-group mb-3 text-start">${barcodes.map(b => `<li class="list-group-item small font-monospace">${API.escapeHtml(b.barcode)} ${b.barcode_note ? `<span class="text-muted">(${API.escapeHtml(b.barcode_note)})</span>` : ''}</li>`).join('')}</ul>`
        : '<div class="text-muted small mb-3">目前尚無額外建置條碼</div>';

    const { value: formData } = await Swal.fire({
        title: `🏷️ 多組藥品條碼（${API.escapeHtml(item.inv_code)}）`,
        html: `
            <div class="text-start">
                <div class="small text-muted mb-2">${API.escapeHtml(item.drug_name)}</div>
                ${listHtml}
                <label class="form-label small fw-bold">新增條碼</label>
                <input type="text" id="newCtrlBarcodeInput" class="form-control form-control-sm mb-2" placeholder="輸入或刷入條碼字串">
                <label class="form-label small fw-bold">條碼說明（選填）</label>
                <input type="text" id="newCtrlBarcodeNote" class="form-control form-control-sm" placeholder="例如：盒裝條碼、單支條碼">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '新增條碼',
        cancelButtonText: '關閉',
        preConfirm: () => {
            const bc = document.getElementById('newCtrlBarcodeInput').value.trim();
            const note = document.getElementById('newCtrlBarcodeNote').value.trim();
            if (!bc) {
                Swal.showValidationMessage('請輸入條碼');
                return false;
            }
            return { barcode: bc, barcode_note: note };
        }
    });

    if (!formData) return;
    try {
        await API.post("addCtrlDrugBarcode", {
            inv_code: item.inv_code,
            price_code: item.price_code,
            barcode: formData.barcode,
            barcode_note: formData.barcode_note,
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
        await Swal.fire({ icon: 'success', title: '已新增藥品條碼', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('新增條碼失敗', err.message, 'error');
    }
};

window.openCtrlDrugVersionModal = async function(invCode) {
    const item = (window.allCtrlDrugsDB || []).find(d => d.inv_code === invCode);
    if (!item) return;

    const masterDrug = (window.realDrugDB || []).find(
        m => m.inv_code === item.inv_code || (item.price_code && m.price_code === item.price_code)
    );
    const masterCurrentName = masterDrug ? masterDrug.drug_name : item.drug_name;

    const rawVersions = Array.isArray(item.versions) ? item.versions : [];
    const uniqueNames = Array.from(new Set([
        ...rawVersions.map(v => v.drug_name).filter(Boolean),
        item.drug_name
    ].filter(Boolean)));

    const optionsHtml = uniqueNames.map((name, idx) => `
        <div class="form-check mb-2 p-2 border rounded ${name === item.drug_name ? 'bg-danger bg-opacity-10 border-danger' : 'bg-white'}">
            <input class="form-check-input" type="radio" name="ctrlVerRadio" id="ctrlVer_${idx}" value="${API.escapeHtml(name)}" ${name === item.drug_name ? 'checked' : ''}>
            <label class="form-check-label small fw-bold w-100" for="ctrlVer_${idx}" style="cursor:pointer;">
                ${API.escapeHtml(name)} ${name === item.drug_name ? '<span class="badge bg-danger ms-1">目前使用中</span>' : ''}
            </label>
        </div>
    `).join('');

    const result = await Swal.fire({
        title: `🔀 藥名版本管理（${API.escapeHtml(item.inv_code)}）`,
        html: `
            <div class="text-start">
                <div class="p-2 mb-3 bg-light border rounded small">
                    <div><strong>主檔目前名稱：</strong><span class="text-primary fw-bold">${API.escapeHtml(masterCurrentName)}</span></div>
                    <div class="mt-1">
                        <button type="button" class="btn btn-sm btn-primary fw-bold mt-1" id="btnCreateNewCtrlVersion">
                            ➕ 建立新版本（帶入主檔目前名稱）
                        </button>
                    </div>
                </div>
                <div class="small fw-bold mb-1">選擇要切換的藥名版本：</div>
                <div style="max-height: 240px; overflow-y: auto;">${optionsHtml}</div>
            </div>
        `,
        width: '560px',
        showCancelButton: true,
        confirmButtonText: '切換至選定版本',
        cancelButtonText: '關閉',
        didOpen: () => {
            const createBtn = document.getElementById('btnCreateNewCtrlVersion');
            createBtn?.addEventListener('click', async () => {
                const alreadyExists = uniqueNames.some(n => n.trim() === masterCurrentName.trim());
                if (alreadyExists) {
                    Swal.showValidationMessage('已有相同藥名版本，無須建立新版本');
                    return;
                }
                try {
                    await API.post("saveCtrlDrug", {
                        inv_code: item.inv_code,
                        price_code: item.price_code,
                        drug_name: masterCurrentName,
                        sort_order: item.sort_order,
                        status: item.status === '關檔' ? '關檔' : '可用',
                        operator_id: window.currentUser?.empId || "",
                        operator_name: window.currentUser?.name || ""
                    });
                    Swal.close();
                    await reloadCtrlDrugsAll();
                    await Swal.fire({ icon: 'success', title: '已建立並切換至新版本', timer: 1300, showConfirmButton: false });
                } catch (err) {
                    Swal.showValidationMessage(err.message);
                }
            });
        },
        preConfirm: () => {
            const checked = document.querySelector('input[name="ctrlVerRadio"]:checked');
            return checked ? checked.value : null;
        }
    });

    if (!result.isConfirmed || !result.value || result.value === item.drug_name) return;

    try {
        await API.post("saveCtrlDrug", {
            inv_code: item.inv_code,
            price_code: item.price_code,
            drug_name: result.value,
            sort_order: item.sort_order,
            status: item.status === '關檔' ? '關檔' : '可用',
            operator_id: window.currentUser?.empId || "",
            operator_name: window.currentUser?.name || ""
        });
        await reloadCtrlDrugsAll();
        await Swal.fire({ icon: 'success', title: '已切換藥名版本', timer: 1200, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('切換失敗', err.message, 'error');
    }
};
