// js/drug_master_setup.js
let selectedEditDrug = null;

window.initDrugMasterModule = function() {
    bindAddDrugMaster();
    bindEditDrugMaster();
};

function bindAddDrugMaster() {
    const btn = document.getElementById('addDrugMasterBtn');
    if (!btn || btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';

    btn.addEventListener('click', async () => {
        const priceCode = (document.getElementById('newPriceCode')?.value || '').trim().toUpperCase();
        const drugName = (document.getElementById('newDrugName')?.value || '').trim();

        if (!priceCode || !drugName) {
            Swal.fire('提醒', '請輸入批價代碼與藥品名稱', 'warning');
            return;
        }

        // 前端先比對既有清單是否已有相同批價代碼
        const dupLocal = (window.realDrugDB || []).find(
            d => (d.price_code || '').trim().toUpperCase() === priceCode
        );
        if (dupLocal) {
            Swal.fire({
                icon: 'warning',
                title: '批價代碼重複，無須建檔',
                html: `批價代碼 <strong>${API.escapeHtml(priceCode)}</strong> 已存在於藥品主檔：<br><span class="text-muted">${API.escapeHtml(dupLocal.inv_code)} - ${API.escapeHtml(dupLocal.drug_name)}</span>`
            });
            return;
        }

        // 預覽自動生成的藥品代碼並跳出再次確認視窗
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

        try {
            const res = await API.post("addDrugMaster", {
                price_code: priceCode,
                drug_name: drugName
            });
            window.realDrugDB.unshift(res);
            document.getElementById('newPriceCode').value = '';
            document.getElementById('newDrugName').value = '';
            Swal.fire({
                icon: 'success',
                title: '新增成功',
                html: `批價代碼：<strong>${API.escapeHtml(res.price_code)}</strong><br>自動生成藥品代碼：<strong>${API.escapeHtml(res.inv_code)}</strong><br>藥檔狀態：0`
            });
        } catch (err) {
            if (err.message.includes('已存在') || err.message.includes('409')) {
                Swal.fire({
                    icon: 'warning',
                    title: '批價代碼重複，無須建檔',
                    text: `批價代碼 ${priceCode} 已存在於藥品主檔。`
                });
            } else {
                Swal.fire('新增失敗', err.message, 'error');
            }
        }
    });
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
                item.innerHTML = `<strong>${API.escapeHtml(drug.price_code)}</strong> / <span class="text-primary fw-bold">${API.escapeHtml(drug.inv_code)}</span> - ${API.escapeHtml(drug.drug_name)}`;
                item.addEventListener('click', () => {
                    selectedEditDrug = drug;
                    listDiv.innerHTML = '';
                    searchInput.value = '';
                    document.getElementById('editDrugPriceCode').value = drug.price_code || '';
                    document.getElementById('editDrugInvCode').value = drug.inv_code || '';
                    document.getElementById('editDrugNameInput').value = drug.drug_name || '';
                    formDiv?.classList.remove('hidden');
                    document.getElementById('editDrugNameInput')?.focus();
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

    if (cancelBtn && cancelBtn.dataset.bound !== '1') {
        cancelBtn.dataset.bound = '1';
        cancelBtn.addEventListener('click', () => {
            selectedEditDrug = null;
            formDiv?.classList.add('hidden');
            document.getElementById('editDrugNameInput').value = '';
        });
    }

    if (saveBtn && saveBtn.dataset.bound !== '1') {
        saveBtn.dataset.bound = '1';
        saveBtn.addEventListener('click', async () => {
            if (!selectedEditDrug) return;
            const newName = (document.getElementById('editDrugNameInput')?.value || '').trim();
            if (!newName) {
                Swal.fire('提醒', '藥品名稱不可為空', 'warning');
                return;
            }

            try {
                const res = await API.post("updateDrugMasterName", {
                    price_code: selectedEditDrug.price_code,
                    drug_name: newName
                });

                // 同步更新前端主檔快取；已存檔的歷史紀錄不會被回溯改寫
                const target = (window.realDrugDB || []).find(d => d.price_code === selectedEditDrug.price_code);
                if (target) target.drug_name = res.drug_name;

                // 同步管制藥清單顯示名稱（若該藥品也在管制藥清單中）
                (window.allCtrlDrugsDB || []).forEach(c => {
                    if (c.price_code === selectedEditDrug.price_code) c.drug_name = res.drug_name;
                });
                (window.ctrlDrugDB || []).forEach(c => {
                    if (c.price_code === selectedEditDrug.price_code) c.drug_name = res.drug_name;
                });

                formDiv?.classList.add('hidden');
                selectedEditDrug = null;
                Swal.fire({
                    icon: 'success',
                    title: '已更新藥品名稱',
                    text: '主檔名稱已更新，歷史調劑/調撥紀錄仍保留當時名稱。'
                });
            } catch (err) {
                Swal.fire('更新失敗', err.message, 'error');
            }
        });
    }
}
