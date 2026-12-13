// js/storage_lookup.js
(function () {
    let catalogCache = [];
    let selectedDrugKey = '';
    let isCheckingNoStorage = false;

    function esc(v) {
        if (window.API && typeof window.API.escapeHtml === 'function') {
            return window.API.escapeHtml(v);
        }
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function normalizeCode(v) {
        return String(v || '').trim().toUpperCase();
    }

    function fuzzyMatch(text, rawQuery) {
        const q = String(rawQuery || '').trim().toLowerCase();
        if (!q) return true;
        const tokens = q.split(/\s+/).filter(Boolean);
        const target = String(text || '').toLowerCase();
        return tokens.every(tok => target.includes(tok));
    }

    function updateLastCheckedBadge(ts) {
        const el = document.getElementById('storageLastCheckLabel');
        if (el) {
            el.textContent = ts ? `上次手動檢查：${ts}` : '尚未執行手動檢查';
        }
    }

    async function ensureCatalogLoaded(force = false) {
        if (!force && catalogCache.length > 0) return catalogCache;
        const res = await API.get('getDrugStorageTables');
        const list = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
        catalogCache = list.map(item => ({
            inv_code: String(item.inv_code || '').trim(),
            price_code: String(item.price_code || '').trim(),
            drug_name: String(item.drug_name || '').trim(),
            drug_status: String(item.drug_status || '0').trim(),
            table_count: Number(item.table_count ?? (item.tables || []).length ?? 0),
            tables: Array.isArray(item.tables) ? item.tables : []
        }));
        return catalogCache;
    }

    window.runManualNoStorageCheck = async function () {
        if (isCheckingNoStorage) return;
        isCheckingNoStorage = true;
        const btn = document.getElementById('btnManualNoStorageCheck');
        if (btn) btn.disabled = true;

        try {
            const res = await API.post('runManualNoStorageCheck', {});
            await ensureCatalogLoaded(true);
            renderCatalogTable();
            updateLastCheckedBadge(res?.checkedAt || '');

            if (typeof Swal !== 'undefined') {
                await Swal.fire({
                    icon: 'success',
                    title: '已完成無儲位累計手動檢查',
                    html: `
                        <div class="text-start small">
                            <div>• 檢查時間：<strong>${esc(res?.checkedAt || '-')}</strong></div>
                            <div>• 已有盤點表並清除舊累計：<strong>${Number(res?.resetCount || 0)}</strong> 筆</div>
                            <div>• 目前無儲位累計追蹤中：<strong>${Number(res?.activeNoStorageCount || 0)}</strong> 筆</div>
                        </div>
                    `
                });
            }
        } catch (err) {
            if (typeof Swal !== 'undefined') {
                await Swal.fire('檢查失敗', err.message || '無法完成無儲位累計檢查', 'error');
            }
        } finally {
            isCheckingNoStorage = false;
            if (btn) btn.disabled = false;
        }
    };

    window.validateTransferWithStorage = async function (payload) {
        const res = await API.post('validateTransferWithStorage', payload || {});
        if (!res || res.allowed === false) {
            const msg = res?.blockReason || '出庫單位沒有該藥品所屬的盤點表／儲位，當下無法完成調撥。';
            if (typeof Swal !== 'undefined') {
                await Swal.fire({
                    icon: 'warning',
                    title: '無法完成調撥',
                    text: msg
                });
            } else {
                alert(msg);
            }
            return false;
        }

        if (res.needConfirm) {
            const drugName = String(payload?.drug_name || payload?.inv_code || '').trim();
            const inDept = String(res.inDept || payload?.in_dept || '').trim();
            const cumulativeQty = Number(res.cumulativeQty || 0);
            const qty = Number(res.qty || payload?.quantity || 0);

            if (typeof Swal !== 'undefined') {
                const ask = await Swal.fire({
                    icon: 'question',
                    title: '返還／退回數量大於無儲位撥入累計',
                    html: `
                        <div class="text-start small">
                            <div>• 藥品：<strong>${esc(drugName)}</strong></div>
                            <div>• 撥入單位：<strong>${esc(inDept)}</strong>（目前無對應盤點表）</div>
                            <div>• 無儲位時期撥入累計：<strong>${cumulativeQty}</strong></div>
                            <div>• 本次調撥數量：<strong class="text-danger">${qty}</strong></div>
                            <div class="mt-2">本次數量已大於過去無儲位撥入累計數量，是否仍要完成建檔？</div>
                        </div>
                    `,
                    showCancelButton: true,
                    confirmButtonText: '確認完成建檔',
                    cancelButtonText: '取消'
                });
                return !!ask.isConfirmed;
            }
            return confirm(`「${drugName}」本次數量 (${qty}) 大於無儲位時期撥入累計 (${cumulativeQty})，確定仍要完成建檔嗎？`);
        }

        return true;
    };

    function hideDropdown() {
        const dd = document.getElementById('storageLookupDropdown');
        if (dd) dd.style.display = 'none';
    }

    window.onStorageLookupSearchInput = function () {
        const input = document.getElementById('storageLookupSearch');
        const dd = document.getElementById('storageLookupDropdown');
        const kw = String(input?.value || '').trim().toLowerCase();

        if (selectedDrugKey) selectedDrugKey = '';
        renderCatalogTable();

        if (!dd) return;
        if (!kw) {
            dd.style.display = 'none';
            return;
        }

        const matches = catalogCache
            .filter(item => fuzzyMatch(`${item.inv_code} ${item.price_code} ${item.drug_name}`, kw))
            .slice(0, 25);

        if (!matches.length) {
            dd.innerHTML = '<div class="p-2 small text-muted">查無相符藥品</div>';
            dd.style.display = 'block';
            return;
        }

        window.__storageLookupItems = matches;
        dd.innerHTML = matches.map((item, idx) => `
            <div class="search-dropdown-item p-2 border-bottom" style="cursor:pointer;" onclick="selectStorageLookupItem(${idx})">
                <div class="fw-bold text-primary small">${esc(item.drug_name)}</div>
                <div class="small text-muted">
                    加P：<strong>${esc(item.inv_code || '-')}</strong>｜批價：${esc(item.price_code || '-')}｜
                    <span class="badge ${item.table_count > 0 ? 'bg-success' : 'bg-secondary'}">盤點表 ${item.table_count}</span>
                </div>
            </div>
        `).join('');
        dd.style.display = 'block';
    };

    window.selectStorageLookupItem = function (idx) {
        const item = (window.__storageLookupItems || [])[idx];
        if (!item) return;
        const key = normalizeCode(item.inv_code || item.price_code);
        selectedDrugKey = key;
        const input = document.getElementById('storageLookupSearch');
        if (input) input.value = `${item.drug_name} (${key})`;
        hideDropdown();
        renderCatalogTable();
    };

    window.clearStorageLookupSearch = function () {
        selectedDrugKey = '';
        const input = document.getElementById('storageLookupSearch');
        const filterSel = document.getElementById('storageLookupFilter');
        if (input) input.value = '';
        if (filterSel) filterSel.value = 'ALL';
        hideDropdown();
        renderCatalogTable();
    };

    function showStorageModalFallback(modalEl) {
        modalEl.classList.add('show');
        modalEl.style.display = 'block';
        modalEl.removeAttribute('aria-hidden');
        modalEl.setAttribute('aria-modal', 'true');
        if (!document.getElementById('storageLookupBackdrop')) {
            const backdrop = document.createElement('div');
            backdrop.id = 'storageLookupBackdrop';
            backdrop.className = 'modal-backdrop fade show';
            backdrop.style.zIndex = '1050';
            backdrop.addEventListener('click', window.closeStorageTablesModal);
            document.body.appendChild(backdrop);
        }
        modalEl.style.zIndex = '1060';
    }

    window.closeStorageTablesModal = function () {
        const modalEl = document.getElementById('storageTablesModal');
        if (!modalEl) return;
        try {
            if (window.bootstrap?.Modal) {
                const inst = window.bootstrap.Modal.getInstance(modalEl);
                if (inst) inst.hide();
            }
        } catch (_) {}
        modalEl.classList.remove('show');
        modalEl.style.display = 'none';
        modalEl.setAttribute('aria-hidden', 'true');
        modalEl.removeAttribute('aria-modal');
        document.getElementById('storageLookupBackdrop')?.remove();
    };

    window.openStorageTablesModal = function (idx) {
        const item = catalogCache[idx];
        if (!item) return;

        const titleEl = document.getElementById('storageTablesModalTitle');
        const subEl = document.getElementById('storageTablesModalSubtitle');
        const bodyEl = document.getElementById('storageTablesModalBody');
        const modalEl = document.getElementById('storageTablesModal');
        if (!bodyEl || !modalEl) return;

        if (titleEl) titleEl.textContent = item.drug_name || '藥品所屬盤點表明細';
        if (subEl) subEl.textContent = `加P代碼：${item.inv_code || '-'}｜批價代碼：${item.price_code || '-'}｜盤點表總數：${item.table_count}`;

        if (!item.tables.length) {
            bodyEl.innerHTML = '<div class="alert alert-secondary text-center mb-0">此藥品目前在各調劑單位皆尚無設定盤點表</div>';
        } else {
            const grouped = new Map();
            item.tables.forEach(t => {
                if (!grouped.has(t.deptName)) grouped.set(t.deptName, []);
                grouped.get(t.deptName).push(t);
            });

            bodyEl.innerHTML = Array.from(grouped.entries()).map(([deptName, list]) => `
                <div class="card border mb-3">
                    <div class="card-header bg-dark text-white py-2 px-3 d-flex justify-content-between align-items-center">
                        <span class="fw-bold">${esc(deptName)}</span>
                        <span class="badge bg-light text-dark">${list.length} 個盤點表</span>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-sm table-hover align-middle mb-0">
                            <thead class="table-light">
                                <tr>
                                    <th>盤點表名稱</th>
                                    <th class="text-center" style="width:120px;">位置數</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${list.map(t => `
                                    <tr>
                                        <td class="fw-bold text-primary">${esc(t.tableName)}</td>
                                        <td class="text-center">${esc(String(t.slotCount))}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `).join('');
        }

        try {
            if (window.bootstrap?.Modal) {
                window.bootstrap.Modal.getOrCreateInstance(modalEl).show();
                setTimeout(() => {
                    if (!modalEl.classList.contains('show') || getComputedStyle(modalEl).display === 'none') {
                        showStorageModalFallback(modalEl);
                    }
                }, 80);
                return;
            }
        } catch (_) {}

        showStorageModalFallback(modalEl);
    };

    window.renderCatalogTable = function () {
        const tbody = document.getElementById('storageLookupTbody');
        const countEl = document.getElementById('storageLookupCount');
        const totalEl = document.getElementById('storageLookupTotal');
        if (!tbody) return;

        const kw = document.getElementById('storageLookupSearch')?.value || '';
        const filterVal = document.getElementById('storageLookupFilter')?.value || 'ALL';

        const filtered = catalogCache.filter((item, origIdx) => {
            item.__origIdx = origIdx;
            if (filterVal === 'HAS_TABLE' && item.table_count === 0) return false;
            if (filterVal === 'NO_TABLE' && item.table_count > 0) return false;

            if (selectedDrugKey) {
                return normalizeCode(item.inv_code) === selectedDrugKey || normalizeCode(item.price_code) === selectedDrugKey;
            }
            return fuzzyMatch(`${item.inv_code} ${item.price_code} ${item.drug_name}`, kw);
        });

        if (countEl) countEl.textContent = String(filtered.length);
        if (totalEl) totalEl.textContent = String(catalogCache.length);

        if (!filtered.length) {
            tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">查無符合條件的藥品資料</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map(item => `
            <tr>
                <td class="text-center fw-bold text-nowrap">${esc(item.inv_code || '-')}</td>
                <td class="text-center text-nowrap">${esc(item.price_code || '-')}</td>
                <td class="fw-bold">${esc(item.drug_name || '-')}</td>
                <td class="text-center text-nowrap">
                    <button type="button" class="btn btn-sm ${item.table_count > 0 ? 'btn-success' : 'btn-outline-secondary'} fw-bold px-3 rounded-pill" onclick="openStorageTablesModal(${item.__origIdx})">
                        ${item.table_count}
                    </button>
                </td>
            </tr>
        `).join('');
    };

    window.initStorageLookupView = async function () {
        const tbody = document.getElementById('storageLookupTbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4 text-muted">載入藥品與盤點表資料中...</td></tr>';

        try {
            await ensureCatalogLoaded(false);
            renderCatalogTable();
        } catch (err) {
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4 text-danger fw-bold">載入失敗：${esc(err.message)}</td></tr>`;
            }
        }
    };

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#storageLookupSearch') && !e.target.closest('#storageLookupDropdown')) {
            hideDropdown();
        }
    });
})();
