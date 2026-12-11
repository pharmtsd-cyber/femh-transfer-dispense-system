// js/drug_master_setup.js
let selectedEditDrug = null;
let drugEditFocusIdx = -1;
let isAddingDrugMaster = false;

window.initDrugMasterModule = function() {
    bindAddDrugMaster();
    bindEditDrugMaster();
};

function bindAddDrugMaster() {
    const oldBtn = document.getElementById('addDrugMasterBtn');
    if (!oldBtn) return;

    const btn = oldBtn.cloneNode(true);
    oldBtn.parentNode.replaceChild(btn, oldBtn);

    btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (isAddingDrugMaster) return;

        const priceInput = document.getElementById('newPriceCode');
        const nameInput = document.getElementById('newDrugName');
        const priceCode = (priceInput?.value || '').trim().toUpperCase();
        const drugName = (nameInput?.value || '').trim();

        if (!priceCode || !drugName) {
            await Swal.fire('提醒', '請輸入批價代碼與藥品名稱', 'warning');
            return;
        }

        if (priceCode.length !== 6) {
            await Swal.fire('格式錯誤', `批價代碼必須為 6 位數（目前輸入 ${priceCode.length} 碼）`, 'warning');
            return;
        }

        const dupLocal = (window.realDrugDB || []).find(
            d => (d.price_code || '').trim().toUpperCase() === priceCode
        );
        if (dupLocal) {
            await Swal.fire({
                icon: 'warning',
                title: '批價代碼重複，無須建檔',
                html: `批價代碼 <strong>${API.escapeHtml(priceCode)}</strong> 已存在於藥品主檔：<br><span class="text-muted">${API.escapeHtml(dupLocal.inv_code)} - ${API.escapeHtml(dupLocal.drug_name)}</span>`
            });
            return;
        }

        const previewInvCode = "P" + priceCode.replace(/\*/g, "8").replace(/\+/g, "9");
        const confirmRes = await Swal.fire({
            icon: 'question',
            title: '請再次確認新增藥品資料',
            html: `
                <div class="text-start p-3 bg-light border rounded" style="font-size: 0.95rem; line-height: 1.7;">
                    <div><strong>批價代碼：</strong><span class="font-monospace">${API.escapeHtml(priceCode)}</span></div>
                    <div><strong>自動生成藥品代碼：</strong><span class="font-monospace text-primary fw-bold">${API.escapeHtml(previewInvCode)}</span></div>
                    <div><strong>藥品名稱：</strong>${API.escapeHtml(drugName)}</div>
                    <div><strong>預設藥檔狀態：</strong>0</div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認新增',
            cancelButtonText: '返回修改',
            confirmButtonColor: '#0d6efd'
        });

        if (!confirmRes.isConfirmed) return;

        isAddingDrugMaster = true;
        btn.disabled = true;
        try {
            const res = await API.post("addDrugMaster", {
                price_code: priceCode,
                drug_name: drugName
            });
            const createdRecord = {
                ...(res || {}),
                price_code: (res?.price_code || priceCode).trim().toUpperCase(),
                inv_code: (res?.inv_code || previewInvCode).trim().toUpperCase(),
                drug_name: (res?.drug_name || drugName).trim(),
                drug_status: res?.drug_status ?? '0'
            };
            window.realDrugDB = window.realDrugDB || [];
            window.realDrugDB.unshift(createdRecord);
            if (priceInput) priceInput.value = '';
            if (nameInput) nameInput.value = '';
            await Swal.fire({
                icon: 'success',
                title: '新增成功',
                html: `批價代碼：<strong>${API.escapeHtml(createdRecord.price_code)}</strong><br>自動生成藥品代碼：<strong>${API.escapeHtml(createdRecord.inv_code)}</strong><br>藥檔狀態：${API.escapeHtml(String(createdRecord.drug_status))}`
            });
        } catch (err) {
            const errMsg = String(err?.message || '');
            if (errMsg.includes('已存在') || errMsg.includes('409')) {
                await Swal.fire({
                    icon: 'warning',
                    title: '批價代碼重複，無須建檔',
                    text: `批價代碼 ${priceCode} 已存在於藥品主檔。`
                });
            } else {
                await Swal.fire('新增失敗', errMsg || '無法新增藥品主檔', 'error');
            }
        } finally {
            isAddingDrugMaster = false;
            btn.disabled = false;
        }
    });
}

function selectDrugForEdit(drug, searchInput, listDiv, formDiv) {
    selectedEditDrug = drug;
    drugEditFocusIdx = -1;
    if (listDiv) listDiv.innerHTML = '';
    if (searchInput) searchInput.value = '';
    const priceEl = document.getElementById('editDrugPriceCode');
    const invEl = document.getElementById('editDrugInvCode');
    const nameEl = document.getElementById('editDrugNameInput');
    if (priceEl) priceEl.value = drug.price_code || '';
    if (invEl) invEl.value = drug.inv_code || '';
    if (nameEl) nameEl.value = drug.drug_name || '';
    formDiv?.classList.remove('hidden');
    nameEl?.focus();
}

function updateDrugEditActive(items) {
    if (!items || !items.length) return;
    items.forEach(el => el.classList.remove('autocomplete-active'));
    if (drugEditFocusIdx >= items.length) drugEditFocusIdx = 0;
    if (drugEditFocusIdx < 0) drugEditFocusIdx = items.length - 1;
    items[drugEditFocusIdx].classList.add('autocomplete-active');
    items[drugEditFocusIdx].scrollIntoView({ block: 'nearest' });
}

function bindEditDrugMaster() {
    const searchInput = document.getElementById('editDrugMasterSearch');
    const listDiv = document.getElementById('edit-drug-master-autocomplete');
    const formDiv = document.getElementById('editDrugMasterForm');
    const saveBtn = document.getElementById('saveEditDrugMasterBtn');
    const cancelBtn = document.getElementById('cancelEditDrugMasterBtn');

    if (searchInput && listDiv && searchInput.dataset.bound !== '1') {
        searchInput.dataset.bound = '1';

        searchInput.addEventListener('input', (e) => {
            const val = e.target.value.toUpperCase().trim();
            listDiv.innerHTML = '';
            drugEditFocusIdx = -1;
            if (!val) return;

            const matches = (window.realDrugDB || []).filter(d =>
                (d.price_code || '').toUpperCase().includes(val) ||
                (d.inv_code || '').toUpperCase().includes(val) ||
                (d.drug_name || '').toUpperCase().includes(val)
            ).slice(0, 20);

            if (!matches.length) {
                listDiv.innerHTML = '<div class="text-muted small">查無符合的藥品主檔</div>';
                return;
            }

            matches.forEach(drug => {
                const item = document.createElement('div');
                item.className = 'drug-edit-option';
                item.innerHTML = `<strong>${API.escapeHtml(drug.price_code)}</strong> / <span class="text-primary fw-bold">${API.escapeHtml(drug.inv_code)}</span> - ${API.escapeHtml(drug.drug_name)}`;
                item.addEventListener('click', () => selectDrugForEdit(drug, searchInput, listDiv, formDiv));
                listDiv.appendChild(item);
            });
        });

        searchInput.addEventListener('keydown', (e) => {
            const items = Array.from(listDiv.querySelectorAll('.drug-edit-option'));
            if (!items.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                drugEditFocusIdx++;
                updateDrugEditActive(items);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                drugEditFocusIdx--;
                updateDrugEditActive(items);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                const targetIdx = drugEditFocusIdx >= 0 ? drugEditFocusIdx : 0;
                items[targetIdx]?.click();
            }
        });

        document.addEventListener('click', (e) => {
            if (e.target !== searchInput && !listDiv.contains(e.target)) {
                listDiv.innerHTML = '';
                drugEditFocusIdx = -1;
            }
        });
    }

    if (cancelBtn && cancelBtn.dataset.bound !== '1') {
        cancelBtn.dataset.bound = '1';
        cancelBtn.addEventListener('click', () => {
            selectedEditDrug = null;
            formDiv?.classList.add('hidden');
            const nameEl = document.getElementById('editDrugNameInput');
            if (nameEl) nameEl.value = '';
        });
    }

    if (saveBtn && saveBtn.dataset.bound !== '1') {
        saveBtn.dataset.bound = '1';
        saveBtn.addEventListener('click', async () => {
            if (!selectedEditDrug || saveBtn.disabled) return;
            const nameEl = document.getElementById('editDrugNameInput');
            const newName = (nameEl?.value || '').trim();
            if (!newName) {
                await Swal.fire('提醒', '藥品名稱不可為空', 'warning');
                return;
            }

            const targetCode = String(selectedEditDrug.price_code || '').trim().toUpperCase();
            saveBtn.disabled = true;
            try {
                const res = await API.post("updateDrugMasterName", {
                    price_code: targetCode,
                    drug_name: newName
                });
                const updatedName = (res?.drug_name || newName).trim();

                (window.realDrugDB || []).forEach(d => {
                    if (String(d.price_code || '').trim().toUpperCase() === targetCode) {
                        d.drug_name = updatedName;
                    }
                });

                (window.allCtrlDrugsDB || []).forEach(c => {
                    if (String(c.price_code || '').trim().toUpperCase() === targetCode) {
                        c.drug_name = updatedName;
                    }
                });
                (window.ctrlDrugDB || []).forEach(c => {
                    if (String(c.price_code || '').trim().toUpperCase() === targetCode) {
                        c.drug_name = updatedName;
                    }
                });

                formDiv?.classList.add('hidden');
                selectedEditDrug = null;
                if (nameEl) nameEl.value = '';
                await Swal.fire({
                    icon: 'success',
                    title: '已更新藥品名稱',
                    text: '主檔名稱已更新，歷史調劑/調撥紀錄仍保留當時名稱。'
                });
            } catch (err) {
                await Swal.fire('更新失敗', err.message, 'error');
            } finally {
                saveBtn.disabled = false;
            }
        });
    }
}
